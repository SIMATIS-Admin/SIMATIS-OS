import { and, asc, eq, exists, inArray, isNotNull, notInArray, or, sql } from 'drizzle-orm';
import { entreprises, opportunites } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { enTexte } from '../mail/en-texte.js';
import {
  mailConversations,
  mailDossiers,
  mailLibelles,
  mailSections,
  mailMessageLibelles,
  mailMessages,
  mailPieces,
  mailRedactions,
  type Boite,
} from './schema.js';
import type { Adresse, Emplacement, EtatLu, LibelleLu, MessageLu } from './types.js';

// Clé d'un libellé créé dans l'OS, tant qu'aucun dossier ne lui correspond chez le fournisseur.
export const SANS_DOSSIER = 'os:';
const MAX_CORPS = 1_000_000;
const MAX_RECHERCHE = 200_000;
// Un index refuse les valeurs trop longues : 800 caractères tiennent même accentués.
const MAX_EN_TETE = 800;

// PostgreSQL refuse le caractère nul, que certains mails contiennent.
// Il refuse aussi la moitié d'un emoji, que la coupe peut laisser.
const propre = (s: string, max: number) => s.replaceAll('\u0000', '').slice(0, max).toWellFormed();
const enTete = (s: string | null) => (s === null ? null : propre(s, MAX_EN_TETE));
const adresse = (a: Adresse): Adresse => ({
  nom: enTete(a.nom),
  adresse: propre(a.adresse, MAX_EN_TETE),
});

// Mots nus, sans accents ni ponctuation : la même règle pour ce qui est rangé et ce qui est cherché.
export const normaliser = (texte: string): string =>
  texte
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

function texteDeRecherche(m: MessageLu): string {
  const personnes = [m.de, ...m.a, ...m.cc].flatMap((p) => (p ? [p.nom ?? '', p.adresse] : []));
  const corps = m.texte ?? (m.html === null ? '' : enTexte(m.html.slice(0, MAX_CORPS)));
  return normaliser(
    propre(
      [m.objet ?? '', ...personnes, ...m.pieces.map((p) => p.nom), corps].join(' '),
      MAX_RECHERCHE,
    ),
  )
    .slice(0, MAX_RECHERCHE)
    .toWellFormed();
}

const duMail = (boite: Boite) =>
  and(eq(mailMessages.instanceId, currentInstance), eq(mailMessages.boiteId, boite.id));

async function idsDesLibelles(tx: Tx, boite: Boite): Promise<Map<string, string>> {
  const lignes = await tx
    .select({ id: mailLibelles.id, cle: mailLibelles.cle })
    .from(mailLibelles)
    .where(and(eq(mailLibelles.instanceId, currentInstance), eq(mailLibelles.boiteId, boite.id)));
  return new Map(lignes.map((l) => [l.cle, l.id]));
}

async function poserLibelles(
  tx: Tx,
  ids: Map<string, string>,
  messageId: string,
  { libelles, libellesQuittes }: Pick<MessageLu, 'libelles' | 'libellesQuittes'>,
): Promise<void> {
  const connus = (cles: string[]) => [...new Set(cles)].flatMap((cle) => ids.get(cle) ?? []);
  const quittes = libellesQuittes && connus(libellesQuittes);
  if (quittes?.length !== 0)
    await tx
      .delete(mailMessageLibelles)
      .where(
        and(
          eq(mailMessageLibelles.messageId, messageId),
          ...(quittes ? [inArray(mailMessageLibelles.libelleId, quittes)] : []),
        ),
      );
  const poses = connus(libelles);
  if (poses.length > 0)
    await tx
      .insert(mailMessageLibelles)
      .values(poses.map((libelleId) => ({ instanceId: currentInstance, messageId, libelleId })))
      .onConflictDoNothing();
}

// Une réponse a relié deux conversations : la première garde tout, choix du pilote compris.
async function fusionner(tx: Tx, vers: string, depuis: string[]): Promise<void> {
  const choix = await tx
    .select()
    .from(mailConversations)
    .where(inArray(mailConversations.id, [vers, ...depuis]));
  const [garde, ...autres] = choix.sort((a, b) => Number(b.id === vers) - Number(a.id === vers));
  if (!garde) return;
  const premier = <
    K extends
      | 'sansReponseAt'
      | 'attenteAt'
      | 'attenteJusqua'
      | 'reponsePrepareeAt'
      | 'signaleeAt'
      | 'contactId',
  >(
    k: K,
  ) => [garde, ...autres].find((c) => c[k] !== null)?.[k] ?? null;
  await tx
    .update(mailConversations)
    .set({
      sansReponseAt: premier('sansReponseAt'),
      attenteAt: premier('attenteAt'),
      attenteJusqua: premier('attenteJusqua'),
      reponsePrepareeAt: premier('reponsePrepareeAt'),
      signaleeAt: premier('signaleeAt'),
      contactId: premier('contactId'),
    })
    .where(eq(mailConversations.id, vers));
  await tx
    .update(mailMessages)
    .set({ conversationId: vers })
    .where(inArray(mailMessages.conversationId, depuis));
  await tx
    .update(mailRedactions)
    .set({ conversationId: vers })
    .where(inArray(mailRedactions.conversationId, depuis));
}

// Un fournisseur sans conversations : celle du mail cité, à défaut celle d'un mail qui cite le même,
// à défaut celle des réponses arrivées avant lui. Rend null si rien ne le relie.
async function conversationRetrouvee(
  tx: Tx,
  boite: Boite,
  m: MessageLu,
): Promise<{ id: string; absorbees: string[] } | null> {
  const cites = [m.enReponseA, ...m.references.toReversed()].flatMap((r) => enTete(r) ?? []);
  const lui = enTete(m.messageId);
  const ids = [...cites, ...(lui ? [lui] : [])];
  const voisins = await tx
    .select({
      cle: mailMessages.cle,
      messageId: mailMessages.messageId,
      racine: mailMessages.racine,
      enReponseA: mailMessages.enReponseA,
      conversationId: mailMessages.conversationId,
    })
    .from(mailMessages)
    .where(
      and(
        duMail(boite),
        or(
          eq(mailMessages.cle, m.cle),
          ...(cites.length > 0 ? [inArray(mailMessages.messageId, cites)] : []),
          ...(ids.length > 0 ? [inArray(mailMessages.racine, ids)] : []),
          ...(lui ? [eq(mailMessages.enReponseA, lui)] : []),
        ),
      ),
    )
    .orderBy(asc(mailMessages.recuLe));
  const deja = voisins.find((v) => v.cle === m.cle);
  if (deja) return { id: deja.conversationId, absorbees: [] };
  const enfants = lui ? voisins.filter((v) => v.racine === lui || v.enReponseA === lui) : [];
  const parent =
    cites.flatMap((c) => voisins.find((v) => v.messageId === c) ?? [])[0] ??
    voisins.find((v) => v.racine && cites.includes(v.racine));
  const id = (parent ?? enfants[0])?.conversationId;
  if (!id) return null;
  const absorbees = [...new Set(enfants.map((e) => e.conversationId))].filter((c) => c !== id);
  return { id, absorbees };
}

const GESTE = {
  aPousserAt: mailMessages.aPousserAt,
  aDeplacer: mailMessages.aDeplacer,
  emplacements: mailMessages.emplacements,
};
type Geste = { aPousserAt: Date | null; aDeplacer: boolean; emplacements: Emplacement[] };

const deplace = (connu?: Geste) =>
  connu !== undefined && connu.aPousserAt !== null && connu.aDeplacer;

// Ce que la copie retient de l'état lu. Un geste pas encore reporté l'emporte, sur ce qu'il a changé.
function etatRetenu(
  lu: Pick<EtatLu, 'lu' | 'suivi' | 'emplacements'>,
  connu?: Geste,
): Partial<Pick<EtatLu, 'lu' | 'suivi' | 'emplacements'>> {
  if (deplace(connu)) return {};
  // Jeté, un brouillon le reste : le dossier de la corbeille ne le dit plus.
  const brouillonJete =
    lu.emplacements.includes('corbeille') && connu?.emplacements.includes('brouillons');
  return {
    emplacements: brouillonJete
      ? [...new Set<Emplacement>([...lu.emplacements, 'brouillons'])]
      : lu.emplacements,
    ...(connu?.aPousserAt ? {} : { lu: lu.lu, suivi: lu.suivi }),
  };
}

// Range ou met à jour des messages ; rend les conversations touchées, à passer à `recalculer`.
export async function rangerMessages(
  tx: Tx,
  boite: Boite,
  lus: MessageLu[],
  maintenant: Date,
): Promise<string[]> {
  if (lus.length === 0) return [];
  const base = { instanceId: currentInstance, boiteId: boite.id };
  const touchees = new Set<string>();
  const libelles = await idsDesLibelles(tx, boite);
  const avant = await tx
    .select({
      cle: mailMessages.cle,
      conversationId: mailMessages.conversationId,
      ...GESTE,
    })
    .from(mailMessages)
    .where(
      and(
        duMail(boite),
        inArray(
          mailMessages.cle,
          lus.map((m) => m.cle),
        ),
      ),
    );
  // Un message peut changer de fil chez le fournisseur : l'ancien se recalcule aussi.
  for (const a of avant) touchees.add(a.conversationId);
  const connus = new Map(avant.map((a) => [a.cle, a]));

  for (const m of lus) {
    const connu = connus.get(m.cle);
    const retrouvee = m.cleFil === null ? await conversationRetrouvee(tx, boite, m) : null;
    if (retrouvee && retrouvee.absorbees.length > 0) {
      await fusionner(tx, retrouvee.id, retrouvee.absorbees);
      for (const id of retrouvee.absorbees) touchees.add(id);
    }
    const [conversation] = retrouvee
      ? [retrouvee]
      : await tx
          .insert(mailConversations)
          .values({ ...base, cleFil: m.cleFil ?? m.cle, dernierAt: m.recuLe })
          .onConflictDoUpdate({
            target: [mailConversations.boiteId, mailConversations.cleFil],
            set: { updatedAt: maintenant },
          })
          .returning({ id: mailConversations.id });
    if (!conversation) throw new Error('Conversation non rangée');
    touchees.add(conversation.id);
    const etat = { lu: m.lu, suivi: m.suivi, emplacements: m.emplacements };
    const valeurs = {
      conversationId: conversation.id,
      messageId: enTete(m.messageId),
      enReponseA: enTete(m.enReponseA),
      references: m.references.slice(-50).map((r) => propre(r, MAX_EN_TETE)),
      racine: enTete(m.references[0] ?? m.enReponseA),
      de: m.de && adresse(m.de),
      a: m.a.map(adresse),
      cc: m.cc.map(adresse),
      repondreA: m.repondreA.map(adresse),
      objet: enTete(m.objet),
      recuLe: m.recuLe,
      extrait: propre(m.extrait, 1000),
      texte: m.texte === null ? null : propre(m.texte, MAX_CORPS),
      html: m.html === null ? null : propre(m.html, MAX_CORPS),
      tronque: m.tronque || [m.texte, m.html].some((c) => (c?.length ?? 0) > MAX_CORPS),
      automatique: m.automatique,
      vuAt: maintenant,
      recherche: texteDeRecherche(m),
      updatedAt: maintenant,
    };
    const [ligne] = await tx
      .insert(mailMessages)
      .values({ ...base, cle: m.cle, ...valeurs, ...etat })
      .onConflictDoUpdate({
        target: [mailMessages.boiteId, mailMessages.cle],
        set: { ...valeurs, ...etatRetenu(m, connu) },
      })
      .returning({ id: mailMessages.id });
    if (!ligne) throw new Error('Message non rangé');
    const duMessage = { instanceId: currentInstance, messageId: ligne.id };
    await tx.delete(mailPieces).where(eq(mailPieces.messageId, ligne.id));
    if (m.pieces.length > 0)
      await tx.insert(mailPieces).values(
        m.pieces.map((p) => ({
          ...duMessage,
          cle: p.cle,
          nom: propre(p.nom, 300),
          type: propre(p.type, 200),
          taille: p.taille,
          cid: enTete(p.cid),
        })),
      );
    if (!deplace(connu)) await poserLibelles(tx, libelles, ligne.id, m);
  }
  return [...touchees];
}

// Lu, suivi ou rangé ailleurs : le contenu ne se relit pas. Rend les conversations touchées.
export async function rangerEtats(
  tx: Tx,
  boite: Boite,
  etats: EtatLu[],
  maintenant: Date,
): Promise<string[]> {
  if (etats.length === 0) return [];
  const libelles = await idsDesLibelles(tx, boite);
  const lignes = await tx
    .select({
      id: mailMessages.id,
      cle: mailMessages.cle,
      conversationId: mailMessages.conversationId,
      ...GESTE,
    })
    .from(mailMessages)
    .where(
      and(
        duMail(boite),
        inArray(
          mailMessages.cle,
          etats.map((e) => e.cle),
        ),
      ),
    );
  const parCle = new Map(etats.map((e) => [e.cle, e]));
  const touchees = new Set<string>();
  for (const l of lignes) {
    const e = parCle.get(l.cle)!;
    if (deplace(l)) continue;
    await tx
      .update(mailMessages)
      .set({ ...etatRetenu(e, l), vuAt: maintenant, updatedAt: maintenant })
      .where(eq(mailMessages.id, l.id));
    await poserLibelles(tx, libelles, l.id, e);
    touchees.add(l.conversationId);
  }
  return [...touchees];
}

// Retire des messages supprimés chez le fournisseur ; rend les conversations touchées.
export async function retirerMessages(tx: Tx, boite: Boite, cles: string[]): Promise<string[]> {
  if (cles.length === 0) return [];
  const retires = await tx
    .delete(mailMessages)
    .where(
      and(
        eq(mailMessages.instanceId, currentInstance),
        eq(mailMessages.boiteId, boite.id),
        inArray(mailMessages.cle, cles),
      ),
    )
    .returning({ conversationId: mailMessages.conversationId });
  return [...new Set(retires.map((r) => r.conversationId))];
}

// Un libellé porte souvent le nom d'un client, parfois rangé sous un autre (« Clients/Acme »). Deux
// entreprises du même nom : aucune n'est choisie. Sans affaire, une entreprise n'est pas un client : une
// administration ou un fournisseur a aussi sa fiche.
export async function entreprisesParNom(tx: Tx): Promise<(libelle: string) => string | null> {
  const parNom = new Map<string, string | null>();
  for (const e of await tx
    .select({ id: entreprises.id, nom: entreprises.nom })
    .from(entreprises)
    .where(
      and(
        eq(entreprises.instanceId, currentInstance),
        exists(
          tx
            .select({ id: opportunites.id })
            .from(opportunites)
            .where(
              and(
                eq(opportunites.instanceId, currentInstance),
                eq(opportunites.entrepriseId, entreprises.id),
              ),
            ),
        ),
      ),
    )) {
    const nom = normaliser(e.nom);
    parNom.set(nom, parNom.has(nom) ? null : e.id);
  }
  return (libelle) => parNom.get(normaliser(libelle.split('/').at(-1) ?? '')) ?? null;
}

// Un libellé créé dans l'OS prend le dossier du même nom quand il apparaît. Un dossier dont le libellé
// a été supprimé n'en redonne pas un.
const exact = (nom: string) => nom.toLowerCase();
async function adopterDossiers(tx: Tx, boite: Boite, lus: LibelleLu[]): Promise<LibelleLu[]> {
  const oublies = await tx
    .select({ chemin: mailDossiers.chemin })
    .from(mailDossiers)
    .where(
      and(
        eq(mailDossiers.instanceId, currentInstance),
        eq(mailDossiers.boiteId, boite.id),
        eq(mailDossiers.oublie, true),
      ),
    );
  const gardes = lus.filter((l) => !oublies.some((o) => o.chemin === l.cle));
  const la = await tx
    .select({ id: mailLibelles.id, cle: mailLibelles.cle, nom: mailLibelles.nom })
    .from(mailLibelles)
    .where(and(eq(mailLibelles.instanceId, currentInstance), eq(mailLibelles.boiteId, boite.id)));
  const connus = new Set(la.map((l) => l.cle));
  const libres = new Set(la.filter((l) => l.cle.startsWith(SANS_DOSSIER)));
  // Un serveur qui n'accepte pas le point dans un nom de dossier y met un « _ ».
  for (const nom of [exact, (n: string) => exact(n).replaceAll('.', '_')])
    for (const l of gardes) {
      const sien = connus.has(l.cle)
        ? undefined
        : [...libres].find((x) => nom(x.nom) === nom(l.nom));
      if (!sien) continue;
      await tx.update(mailLibelles).set({ cle: l.cle }).where(eq(mailLibelles.id, sien.id));
      libres.delete(sien);
      connus.add(l.cle);
    }
  return gardes;
}

// Où l'OS range de lui-même un libellé relié à un client. null : le pilote a supprimé cette section.
export async function sectionDesClients(tx: Tx): Promise<string | null> {
  const [s] = await tx
    .select({ id: mailSections.id })
    .from(mailSections)
    .where(and(eq(mailSections.instanceId, currentInstance), eq(mailSections.role, 'clients')));
  return s?.id ?? null;
}

// Les libellés tels qu'ils sont chez Gmail : ceux qu'il n'a plus disparaissent. Chez Infomaniak, où un
// dossier n'est qu'un reflet du libellé, l'OS garde les siens. Le lien à une entreprise reste toujours.
export async function rangerLibelles(tx: Tx, boite: Boite, lus: LibelleLu[]): Promise<void> {
  const deLaBoite = and(
    eq(mailLibelles.instanceId, currentInstance),
    eq(mailLibelles.boiteId, boite.id),
  );
  const aGarder = boite.fournisseur === 'infomaniak';
  if (aGarder) lus = await adopterDossiers(tx, boite, lus);
  if (!aGarder)
    await tx.delete(mailLibelles).where(
      lus.length > 0
        ? and(
            deLaBoite,
            notInArray(
              mailLibelles.cle,
              lus.map((l) => l.cle),
            ),
          )
        : deLaBoite,
    );
  if (lus.length === 0) return;
  const connus = new Set(
    (await tx.select({ cle: mailLibelles.cle }).from(mailLibelles).where(deLaBoite)).map(
      (l) => l.cle,
    ),
  );
  const entrepriseDe = lus.every((l) => connus.has(l.cle))
    ? () => null
    : await entreprisesParNom(tx);
  const clients = await sectionDesClients(tx);
  const ajout = tx.insert(mailLibelles).values(
    lus.map((l) => {
      const entrepriseId = connus.has(l.cle) ? null : entrepriseDe(l.nom);
      return {
        instanceId: currentInstance,
        boiteId: boite.id,
        cle: l.cle,
        nom: propre(l.nom, 300),
        fond: l.fond,
        encre: l.encre,
        entrepriseId,
        sectionId: entrepriseId && clients,
      };
    }),
  );
  await (aGarder
    ? ajout.onConflictDoNothing()
    : ajout.onConflictDoUpdate({
        target: [mailLibelles.boiteId, mailLibelles.cle],
        set: {
          nom: sql`excluded.nom`,
          fond: sql`excluded.fond`,
          encre: sql`excluded.encre`,
          updatedAt: new Date(),
        },
      }));
}

// Un message jeté ou indésirable ne compte plus dans une conversation qui en garde d'autres.
export const estVisible = (m: { emplacements: Emplacement[] }): boolean =>
  !m.emplacements.includes('spam') && !m.emplacements.includes('corbeille');

const unique = (adresses: Adresse[]): Adresse[] =>
  [...new Map(adresses.toReversed().map((a) => [a.adresse, a])).values()].toReversed();

// Résumé de chaque conversation, d'après ses messages. Une conversation vide est supprimée.
export async function recalculer(tx: Tx, boite: Boite, conversations: string[]): Promise<void> {
  if (conversations.length === 0) return;
  const lignes = await tx
    .select({
      id: mailMessages.id,
      conversationId: mailMessages.conversationId,
      de: mailMessages.de,
      a: mailMessages.a,
      objet: mailMessages.objet,
      extrait: mailMessages.extrait,
      recuLe: mailMessages.recuLe,
      automatique: mailMessages.automatique,
      lu: mailMessages.lu,
      suivi: mailMessages.suivi,
      emplacements: mailMessages.emplacements,
      // Noms écrits en entier : Drizzle les abrège, et « id » désignerait alors celui de la pièce.
      pieces: sql<boolean>`exists (select 1 from mail_pieces p
        where p.message_id = mail_messages.id and p.cid is null)`,
    })
    .from(mailMessages)
    .where(
      and(
        eq(mailMessages.instanceId, currentInstance),
        inArray(mailMessages.conversationId, conversations),
      ),
    )
    .orderBy(asc(mailMessages.recuLe), asc(mailMessages.createdAt));
  const enAttente = new Map(
    (
      await tx
        .select({
          id: mailConversations.id,
          depuis: mailConversations.attenteAt,
          jusqua: mailConversations.attenteJusqua,
        })
        .from(mailConversations)
        .where(
          and(
            eq(mailConversations.instanceId, currentInstance),
            inArray(mailConversations.id, conversations),
            isNotNull(mailConversations.attenteJusqua),
          ),
        )
    ).map((c) => [c.id, c]),
  );
  const miennes = new Set([boite.adresse, ...boite.alias].map((a) => a.toLowerCase()));
  const estMoi = (a: Adresse | null) => a !== null && miennes.has(a.adresse);
  const vides: string[] = [];
  for (const id of conversations) {
    const toutes = lignes.filter((l) => l.conversationId === id);
    const gardees = toutes.filter(estVisible);
    const messages = gardees.length > 0 ? gardees : toutes;
    // Un brouillon ne représente la conversation que s'il est seul.
    const partis = messages.filter((m) => !m.emplacements.includes('brouillons'));
    const montres = partis.length > 0 ? partis : messages;
    const dernier = montres.at(-1);
    if (!dernier) {
      vides.push(id);
      continue;
    }
    const deMoi = (m: (typeof messages)[number]) =>
      m.emplacements.includes('envoyes') || m.emplacements.includes('brouillons') || estMoi(m.de);
    const expediteurs = montres.flatMap((m) => (m.de && !deMoi(m) ? [m.de] : []));
    const dans = (e: (typeof dernier.emplacements)[number]) =>
      messages.some((m) => m.emplacements.includes(e));
    const tous = (e: (typeof dernier.emplacements)[number]) =>
      messages.every((m) => m.emplacements.includes(e));
    // Un mail reçu met fin à l'attente. Un mail du pilote, seulement s'il l'a écrit après son retour.
    const attente = enAttente.get(id);
    const finie =
      attente &&
      montres.some((m) => {
        const limite = deMoi(m) ? attente.jusqua : attente.depuis;
        return limite !== null && m.recuLe > limite;
      });
    await tx
      .update(mailConversations)
      .set({
        objet: messages.find((m) => m.objet)?.objet ?? null,
        extrait: dernier.extrait,
        interlocuteurs: unique(
          expediteurs.length > 0
            ? expediteurs
            : montres.flatMap((m) => m.a.filter((a) => !estMoi(a))),
        ).slice(0, 20),
        dernierAt: dernier.recuLe,
        nbMessages: messages.length,
        nonLus: messages.filter((m) => !m.lu).length,
        enBoite: dans('boite'),
        suivi: messages.some((m) => m.suivi),
        envoye: dans('envoyes'),
        brouillon: dans('brouillons'),
        spam: tous('spam'),
        corbeille: tous('corbeille'),
        pieces: messages.some((m) => m.pieces),
        moi: montres.some(deMoi),
        dernierDeMoi: deMoi(dernier),
        attendReponse: !deMoi(dernier) && !dernier.automatique && dernier.a.some(estMoi),
        ...(finie ? { attenteAt: null, attenteJusqua: null } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(mailConversations.instanceId, currentInstance), eq(mailConversations.id, id)));
  }
  if (vides.length > 0)
    await tx
      .delete(mailConversations)
      .where(
        and(
          eq(mailConversations.instanceId, currentInstance),
          inArray(mailConversations.id, vides),
        ),
      );
}

// Conversations qui parlent de tous les mots saisis, la plus récente d'abord. La recherche passe par
// une fonction de la base : la séparation entre instances interdit l'index à une requête ordinaire.
export async function chercher(tx: Tx, saisie: string): Promise<string[]> {
  const mots = normaliser(saisie.slice(0, 200)).split(' ').filter(Boolean).slice(0, 8);
  if (mots.length === 0) return [];
  const requete = mots.map((m) => `${m}:*`).join(' & ');
  const { rows } = await tx.execute<{ conversation_id: string }>(
    sql`select conversation_id from mail_chercher(to_tsquery('simple', ${requete}))`,
  );
  return rows.map((r) => r.conversation_id);
}
