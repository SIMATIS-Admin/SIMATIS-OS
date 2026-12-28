import { and, asc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { entreprises } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import {
  mailConversations,
  mailLibelles,
  mailMessageLibelles,
  mailMessages,
  mailPieces,
  type Boite,
} from './schema.js';
import type { Adresse, Emplacement, LibelleLu, MessageLu } from './types.js';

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

const EN_LIGNE = ['b', 'i', 'u', 'em', 'strong', 'span', 'a', 'font'];

// Un seul parcours, jamais d'expression qui repart de chaque « < » : un mail fabriqué exprès
// bloquerait tout l'OS pendant des minutes.
export function enTexte(html: string): string {
  const morceaux: string[] = [];
  let ici = 0;
  while (ici < html.length) {
    const ouvre = html.indexOf('<', ici);
    const ferme = ouvre < 0 ? -1 : html.indexOf('>', ouvre);
    if (ferme < 0) {
      morceaux.push(html.slice(ici));
      break;
    }
    morceaux.push(html.slice(ici, ouvre));
    const nom = /^<\/?([a-z0-9]+)/i.exec(html.slice(ouvre, ouvre + 12))?.[1]?.toLowerCase() ?? '';
    if (!EN_LIGNE.includes(nom)) morceaux.push(' ');
    ici = ferme + 1;
    if ((nom === 'style' || nom === 'script') && html[ouvre + 1] !== '/') {
      const fin = new RegExp(`</${nom}`, 'gi');
      fin.lastIndex = ici;
      const suite = fin.exec(html) ? html.indexOf('>', fin.lastIndex) : -1;
      ici = suite < 0 ? html.length : suite + 1;
    }
  }
  return morceaux.join('').replace(/&nbsp;/g, ' ');
}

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
  const libelles = new Map(
    (
      await tx
        .select({ id: mailLibelles.id, cle: mailLibelles.cle })
        .from(mailLibelles)
        .where(
          and(eq(mailLibelles.instanceId, currentInstance), eq(mailLibelles.boiteId, boite.id)),
        )
    ).map((l) => [l.cle, l.id]),
  );
  const avant = await tx
    .select({ conversationId: mailMessages.conversationId })
    .from(mailMessages)
    .where(
      and(
        eq(mailMessages.instanceId, currentInstance),
        eq(mailMessages.boiteId, boite.id),
        inArray(
          mailMessages.cle,
          lus.map((m) => m.cle),
        ),
      ),
    );
  // Un message peut changer de fil chez le fournisseur : l'ancien se recalcule aussi.
  for (const a of avant) touchees.add(a.conversationId);

  for (const m of lus) {
    const [conversation] = await tx
      .insert(mailConversations)
      .values({ ...base, cleFil: m.cleFil, dernierAt: m.recuLe })
      .onConflictDoUpdate({
        target: [mailConversations.boiteId, mailConversations.cleFil],
        set: { updatedAt: maintenant },
      })
      .returning({ id: mailConversations.id });
    if (!conversation) throw new Error('Conversation non rangée');
    touchees.add(conversation.id);
    const valeurs = {
      conversationId: conversation.id,
      messageId: enTete(m.messageId),
      enReponseA: enTete(m.enReponseA),
      references: m.references.slice(-50).map((r) => propre(r, MAX_EN_TETE)),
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
      lu: m.lu,
      suivi: m.suivi,
      emplacements: m.emplacements,
      vuAt: maintenant,
      recherche: texteDeRecherche(m),
      updatedAt: maintenant,
    };
    const [ligne] = await tx
      .insert(mailMessages)
      .values({ ...base, cle: m.cle, ...valeurs })
      .onConflictDoUpdate({ target: [mailMessages.boiteId, mailMessages.cle], set: valeurs })
      .returning({ id: mailMessages.id });
    if (!ligne) throw new Error('Message non rangé');
    const duMessage = { instanceId: currentInstance, messageId: ligne.id };
    await tx.delete(mailPieces).where(eq(mailPieces.messageId, ligne.id));
    await tx.delete(mailMessageLibelles).where(eq(mailMessageLibelles.messageId, ligne.id));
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
    const connus = [...new Set(m.libelles)].flatMap((cle) => libelles.get(cle) ?? []);
    if (connus.length > 0)
      await tx
        .insert(mailMessageLibelles)
        .values(connus.map((libelleId) => ({ ...duMessage, libelleId })));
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
// entreprises du même nom : aucune n'est choisie.
async function entreprisesParNom(tx: Tx): Promise<(libelle: string) => string | null> {
  const parNom = new Map<string, string | null>();
  for (const e of await tx
    .select({ id: entreprises.id, nom: entreprises.nom })
    .from(entreprises)
    .where(eq(entreprises.instanceId, currentInstance))) {
    const nom = normaliser(e.nom);
    parNom.set(nom, parNom.has(nom) ? null : e.id);
  }
  return (libelle) => parNom.get(normaliser(libelle.split('/').at(-1) ?? '')) ?? null;
}

// Les libellés tels qu'ils sont chez le fournisseur : ceux qu'il n'a plus disparaissent. Le lien à
// une entreprise appartient à l'OS et reste.
export async function rangerLibelles(tx: Tx, boite: Boite, lus: LibelleLu[]): Promise<void> {
  const deLaBoite = and(
    eq(mailLibelles.instanceId, currentInstance),
    eq(mailLibelles.boiteId, boite.id),
  );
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
  await tx
    .insert(mailLibelles)
    .values(
      lus.map((l) => ({
        instanceId: currentInstance,
        boiteId: boite.id,
        cle: l.cle,
        nom: propre(l.nom, 300),
        fond: l.fond,
        encre: l.encre,
        entrepriseId: connus.has(l.cle) ? null : entrepriseDe(l.nom),
      })),
    )
    .onConflictDoUpdate({
      target: [mailLibelles.boiteId, mailLibelles.cle],
      set: {
        nom: sql`excluded.nom`,
        fond: sql`excluded.fond`,
        encre: sql`excluded.encre`,
        updatedAt: new Date(),
      },
    });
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
