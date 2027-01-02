import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import type { Database, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import { sujets } from '../inbox/schema.js';
import type { Instance } from '../instances/schema.js';
import { prospectionSignatures } from '../prospection/schema.js';
import { citationDe } from './citation.js';
import { classerSujets, fermerClaude } from './claude.js';
import { boiteDe } from './passage.js';
import {
  mailConversations,
  mailMessages,
  mailPieces,
  mailRedactionPieces,
  mailRedactions,
  type Boite,
  type ETATS_REDACTION,
  type MODES,
  type Redaction,
} from './schema.js';
import type { Adresse } from './types.js';

export type Mode = (typeof MODES)[number];
export type EtatRedaction = (typeof ETATS_REDACTION)[number];
export type RedactionVue = {
  id: string;
  mode: Mode;
  conversation: string | null;
  source: string | null;
  a: Adresse[];
  cc: Adresse[];
  cci: Adresse[];
  objet: string;
  corps: string;
  citation: string;
  signature: string | null;
  etat: EtatRedaction;
  envoyerLe: string | null;
  erreur: string | null;
  // Écrit par Claude, et pas encore retouché.
  claude: boolean;
  modifieLe: string;
  pieces: { id: string; nom: string; type: string; taille: number }[];
};
// L'écran qui écrit, et la version du mail qu'il montre.
export type Ecran = { id: string; vu: string | null };
export type Refus = { refus: string };
// Un oubli probable : le pilote confirme, et le mail part quand même.
export type Doute = { aConfirmer: string[] };

// Au-delà, Gmail et Infomaniak refusent le mail : une pièce grossit d'un tiers une fois encodée.
export const MAX_PIECES = 20 * 1024 * 1024;
// Le temps d'annuler.
export const DELAI_ENVOI = 10_000;
const ADRESSE = /^[^\s@<>,;:"']+@[^\s@<>,;:"']+\.[^\s@<>,;:"'.]+$/;
const MODIFIABLES: EtatRedaction[] = ['brouillon', 'echec'];
const INVITATION = /^text\/calendar\b.*\bmethod=/i;
const REPONSES: Mode[] = ['repondre', 'tous'];
export const enReponse = inArray(mailRedactions.mode, REPONSES);

const celle = (id: string) =>
  and(eq(mailRedactions.instanceId, currentInstance), eq(mailRedactions.id, id));

async function vues(tx: Tx, lignes: Redaction[]): Promise<RedactionVue[]> {
  if (lignes.length === 0) return [];
  const pieces = await tx
    .select({
      id: mailRedactionPieces.id,
      redactionId: mailRedactionPieces.redactionId,
      nom: mailRedactionPieces.nom,
      type: mailRedactionPieces.type,
      taille: mailRedactionPieces.taille,
    })
    .from(mailRedactionPieces)
    .where(
      and(
        eq(mailRedactionPieces.instanceId, currentInstance),
        inArray(
          mailRedactionPieces.redactionId,
          lignes.map((l) => l.id),
        ),
      ),
    )
    .orderBy(asc(mailRedactionPieces.createdAt), asc(mailRedactionPieces.nom));
  return lignes.map((r) => ({
    id: r.id,
    mode: r.mode,
    conversation: r.conversationId,
    source: r.messageSourceId,
    a: r.a,
    cc: r.cc,
    cci: r.cci,
    objet: r.objet,
    corps: r.corps,
    citation: r.citation,
    signature: r.signatureId,
    etat: r.etat,
    envoyerLe: r.envoyerAt?.toISOString() ?? null,
    erreur: r.erreur,
    claude: r.claudeAt !== null,
    modifieLe: r.updatedAt.toISOString(),
    pieces: pieces.flatMap(({ redactionId, ...p }) => (redactionId === r.id ? [p] : [])),
  }));
}
const vue = async (tx: Tx, r: Redaction) => (await vues(tx, [r]))[0]!;

export async function lireRedaction(tx: Tx, id: string): Promise<RedactionVue | null> {
  const [r] = await tx.select().from(mailRedactions).where(celle(id));
  return r ? vue(tx, r) : null;
}

// Tout ce qui n'est pas encore parti.
// Un mail parti ne regarde plus le pilote, sauf si une adresse l'a refusé.
const aRegarder = or(ne(mailRedactions.etat, 'envoye'), isNotNull(mailRedactions.erreur));

export async function listerRedactions(tx: Tx): Promise<RedactionVue[]> {
  return vues(
    tx,
    await tx
      .select()
      .from(mailRedactions)
      .where(and(eq(mailRedactions.instanceId, currentInstance), aRegarder))
      .orderBy(desc(mailRedactions.updatedAt), desc(mailRedactions.id)),
  );
}

type Source = typeof mailMessages.$inferSelect;

const PREFIXES = {
  reponse: /^\s*(re|ré|rép|aw|sv)\s*(\[\d+\]\s*)?:/i,
  transfert: /^\s*(fwd?|tr|wg)\s*:/i,
};
export function objetDe(mode: Mode, objet: string | null): string {
  const connu = objet?.trim() ?? '';
  const [prefixe, regle] =
    mode === 'transferer' ? ['Fwd', PREFIXES.transfert] : ['Re', PREFIXES.reponse];
  return regle.test(connu) ? connu : `${prefixe}: ${connu}`;
}

// Chacun une fois, jamais le pilote : `deja` porte les adresses à ne pas reprendre.
function sansDoublon(gens: Adresse[], deja: Set<string>): Adresse[] {
  return gens.filter((g) => {
    const cle = g.adresse.toLowerCase();
    if (deja.has(cle)) return false;
    deja.add(cle);
    return true;
  });
}

export function destinataires(
  mode: Mode,
  m: Source,
  boite: Boite,
): { a: Adresse[]; cc: Adresse[] } {
  if (mode === 'transferer') return { a: [], cc: [] };
  const miennes = [boite.adresse, ...boite.alias].map((x) => x.toLowerCase());
  const autres = (liste: Adresse[]) =>
    liste.filter((g) => !miennes.includes(g.adresse.toLowerCase()));
  const demandees = autres(m.repondreA);
  // Relancer son propre mail, c'est écrire de nouveau à ceux qui l'avaient reçu. Le formulaire d'un
  // site écrit aussi depuis l'adresse du pilote, mais ne l'envoie qu'à lui.
  const deMoi =
    (m.emplacements.includes('envoyes') || (m.de !== null && autres([m.de]).length === 0)) &&
    (autres(m.a).length > 0 || demandees.length === 0);
  const deja = new Set(miennes);
  const premiers = deMoi ? m.a : demandees.length > 0 ? demandees : m.de ? [m.de] : [];
  const a = sansDoublon(premiers, deja);
  if (mode !== 'tous') return { a, cc: [] };
  a.push(...(deMoi ? [] : sansDoublon(m.a, deja)));
  return { a, cc: sansDoublon(m.cc, deja) };
}

async function signatureParDefaut(tx: Tx, mode: Mode): Promise<string | null> {
  const usage = REPONSES.includes(mode)
    ? prospectionSignatures.defautReponse
    : prospectionSignatures.defaut;
  const [s] = await tx
    .select({ id: prospectionSignatures.id })
    .from(prospectionSignatures)
    .where(and(eq(prospectionSignatures.instanceId, currentInstance), eq(usage, true)));
  return s?.id ?? null;
}

// Une réponse commencée se reprend : une conversation n'en a jamais deux en cours. Pour un autre mail
// du fil, seul le texte du pilote reste.
export async function creerRedaction(
  tx: Tx,
  // `aPart` : un mail complet de plus dans le fil, sans toucher à la réponse commencée.
  o: { mode: Mode; messageId?: string; ecran?: Ecran; aPart?: boolean },
): Promise<RedactionVue | null> {
  const boite = await boiteDe(tx);
  if (!boite) return null;
  const base = {
    instanceId: currentInstance,
    boiteId: boite.id,
    mode: o.mode,
    signatureId: await signatureParDefaut(tx, o.mode),
    ecran: o.ecran?.id ?? null,
  };
  if (o.mode === 'nouveau') {
    const [r] = await tx.insert(mailRedactions).values(base).returning();
    return vue(tx, r!);
  }
  if (!o.messageId) return null;
  const [m] = await tx
    .select()
    .from(mailMessages)
    .where(and(eq(mailMessages.instanceId, currentInstance), eq(mailMessages.id, o.messageId)));
  if (!m) return null;
  const fil = [...m.references, ...(m.messageId ? [m.messageId] : [])];
  const cible = {
    messageSourceId: m.id,
    citation: o.aPart ? '' : citationDe(o.mode, m),
    ...(o.mode === 'transferer' ? {} : { enReponseA: m.messageId, references: fil }),
  };
  const gens = destinataires(o.mode, m, boite);

  if (REPONSES.includes(o.mode) && !o.aPart) {
    const [commencee] = await tx
      .select()
      .from(mailRedactions)
      .where(
        and(
          eq(mailRedactions.instanceId, currentInstance),
          eq(mailRedactions.conversationId, m.conversationId),
          enReponse,
          inArray(mailRedactions.etat, MODIFIABLES),
        ),
      )
      .orderBy(desc(mailRedactions.updatedAt))
      .limit(1)
      .for('update');
    const memeMail = commencee?.messageSourceId === m.id;
    if (commencee && memeMail && commencee.mode === o.mode) return vue(tx, commencee);
    if (commencee) {
      const [r] = await tx
        .update(mailRedactions)
        .set({
          mode: o.mode,
          ...gens,
          ...(memeMail ? {} : cible),
          ecran: base.ecran,
          updatedAt: apres(commencee),
        })
        .where(celle(commencee.id))
        .returning();
      return vue(tx, r!);
    }
  }

  const [r] = await tx
    .insert(mailRedactions)
    .values({
      ...base,
      ...gens,
      ...cible,
      conversationId: m.conversationId,
      objet: objetDe(o.mode, m.objet),
    })
    .returning();
  if (o.mode === 'transferer') {
    const jointes = await tx
      .select()
      .from(mailPieces)
      .where(
        and(
          eq(mailPieces.instanceId, currentInstance),
          eq(mailPieces.messageId, m.id),
          isNull(mailPieces.cid),
        ),
      );
    if (jointes.length > 0)
      await tx.insert(mailRedactionPieces).values(
        jointes.map((p) => ({
          instanceId: currentInstance,
          redactionId: r!.id,
          nom: p.nom,
          type: p.type,
          taille: p.taille,
          cleMessage: m.cle,
          clePiece: p.cle,
        })),
      );
  }
  return vue(tx, r!);
}

export type Retouche = Partial<
  Pick<RedactionVue, 'a' | 'cc' | 'cci' | 'objet' | 'corps' | 'citation' | 'signature'>
>;

// Deux versions n'ont jamais la même date, même écrites dans la même milliseconde.
const apres = (r: Redaction) => new Date(Math.max(Date.now(), r.updatedAt.getTime() + 1));

// Écrit par un autre écran, et pas encore vu sur celui-ci. Un écran n'est jamais en retard sur
// lui-même : la réponse à son dernier envoi a pu se perdre en route.
const depasse = (r: Redaction, ecran?: Ecran) =>
  ecran !== undefined && r.ecran !== ecran.id && r.updatedAt.toISOString() !== ecran.vu;

// Change une ligne tant qu'elle est encore modifiable ; « fermee » si elle part ou est partie.
async function tantQueModifiable(
  tx: Tx,
  id: string,
  valeurs: Partial<typeof mailRedactions.$inferInsert>,
  ecran?: Ecran,
): Promise<RedactionVue | 'fermee' | 'ailleurs' | null> {
  const [actuelle] = await tx.select().from(mailRedactions).where(celle(id)).for('update');
  if (!actuelle) return null;
  if (!MODIFIABLES.includes(actuelle.etat)) return 'fermee';
  if (depasse(actuelle, ecran)) return 'ailleurs';
  const [r] = await tx
    .update(mailRedactions)
    .set({ ...valeurs, ecran: ecran?.id ?? null, updatedAt: apres(actuelle) })
    .where(celle(id))
    .returning();
  return vue(tx, r!);
}

export async function modifierRedaction(
  tx: Tx,
  id: string,
  { signature, ...retouche }: Retouche,
  ecran?: Ecran,
): Promise<RedactionVue | 'fermee' | 'ailleurs' | null> {
  return tantQueModifiable(
    tx,
    id,
    {
      ...retouche,
      ...(signature === undefined ? {} : { signatureId: signature }),
      ...(retouche.corps === undefined ? {} : { claudeAt: null }),
      etat: 'brouillon',
      erreur: null,
    },
    ecran,
  );
}

// Rien d'écrit ni de joint par le pilote : la même règle que l'écran (`sansContenu`).
function sansContenu(r: Redaction, pieces: { contenu: boolean }[]): boolean {
  const texte = r.corps.replace(/<[^>]+>/g, '').replace(/&nbsp;|\s/g, '');
  if (r.etat !== 'brouillon' || texte !== '' || pieces.some((p) => p.contenu)) return false;
  if (REPONSES.includes(r.mode)) return true;
  const personne = r.a.length + r.cc.length + r.cci.length === 0;
  return personne && (r.mode === 'transferer' || r.objet.trim() === '');
}

// L'écran qui n'a rien à garder retire son brouillon, sauf si un autre y a écrit depuis.
export async function retirerSiVide(tx: Tx, id: string): Promise<boolean | 'ailleurs'> {
  const [r] = await tx.select().from(mailRedactions).where(celle(id)).for('update');
  if (!r) return false;
  const pieces = await tx
    .select({ contenu: sql<boolean>`${mailRedactionPieces.contenu} is not null` })
    .from(mailRedactionPieces)
    .where(
      and(
        eq(mailRedactionPieces.instanceId, currentInstance),
        eq(mailRedactionPieces.redactionId, id),
      ),
    );
  return sansContenu(r, pieces) ? supprimerRedaction(tx, id) : 'ailleurs';
}

export async function supprimerRedaction(tx: Tx, id: string): Promise<boolean> {
  const faites = await tx
    .delete(mailRedactions)
    .where(and(celle(id), inArray(mailRedactions.etat, [...MODIFIABLES, 'a_verifier'])))
    .returning({
      sujetId: mailRedactions.sujetId,
      conversationId: mailRedactions.conversationId,
      claudeAt: mailRedactions.claudeAt,
    });
  // Jetée par le pilote, la réponse préparée ne doit pas revenir.
  const preparees = faites.flatMap((r) => r.sujetId ?? []);
  const fils = faites.flatMap((r) => ((r.sujetId || r.claudeAt) && r.conversationId) || []);
  if (fils.length > 0)
    await tx
      .update(mailConversations)
      .set({ reponsePrepareeAt: new Date() })
      .where(
        and(eq(mailConversations.instanceId, currentInstance), inArray(mailConversations.id, fils)),
      );
  if (preparees.length > 0)
    await tx
      .update(sujets)
      .set({ reponsePreparee: null })
      .where(and(eq(sujets.instanceId, currentInstance), inArray(sujets.id, preparees)));
  return faites.length > 0;
}

// Un nouveau mail change de boîte d'envoi : il repart entier de l'autre espace, avec la signature de
// celui-ci. L'original s'efface en dernier : au pire il en reste deux, jamais aucun.
export async function deplacerRedaction(
  db: Database,
  { de, vers }: { de: Instance; vers: Instance },
  id: string,
  ecran?: Ecran,
): Promise<RedactionVue | 'fermee' | 'ailleurs' | 'liee' | 'invitation' | 'sans_boite' | null> {
  return withInstance(db, de.id, async (tx) => {
    const [r] = await tx.select().from(mailRedactions).where(celle(id)).for('update');
    if (!r) return null;
    if (!MODIFIABLES.includes(r.etat)) return 'fermee';
    if (r.mode !== 'nouveau' || r.conversationId || r.sujetId) return 'liee';
    if (depasse(r, ecran)) return 'ailleurs';
    const pieces = await tx
      .select()
      .from(mailRedactionPieces)
      .where(
        and(
          eq(mailRedactionPieces.instanceId, currentInstance),
          eq(mailRedactionPieces.redactionId, id),
        ),
      );
    // Elle nomme l'organisateur, et le rendez-vous est dans son agenda.
    if (pieces.some((p) => INVITATION.test(p.type))) return 'invitation';
    const copie = await withInstance(db, vers.id, async (la) => {
      const boite = await boiteDe(la);
      if (!boite) return 'sans_boite';
      const { mode, a, cc, cci, objet, corps, citation, claudeAt } = r;
      const [nouvelle] = await la
        .insert(mailRedactions)
        .values({
          ...{ mode, a, cc, cci, objet, corps, citation, claudeAt },
          instanceId: currentInstance,
          boiteId: boite.id,
          signatureId: await signatureParDefaut(la, mode),
          ecran: ecran?.id ?? null,
        })
        .returning();
      if (pieces.length > 0)
        await la.insert(mailRedactionPieces).values(
          pieces.map(({ nom, type, taille, contenu, createdAt }) => ({
            ...{ nom, type, taille, contenu, createdAt },
            instanceId: currentInstance,
            redactionId: nouvelle!.id,
          })),
        );
      return vue(la, nouvelle!);
    });
    if (typeof copie !== 'string') await supprimerRedaction(tx, id);
    return copie;
  });
}

export async function ajouterPiece(
  tx: Tx,
  id: string,
  p: { nom: string; type: string; contenu: Buffer },
  ecran?: Ecran,
): Promise<RedactionVue | 'fermee' | 'ailleurs' | 'trop_lourd' | null> {
  const r = await tantQueModifiable(tx, id, {}, ecran);
  if (r === null || typeof r === 'string') return r;
  const deja = r.pieces.reduce((total, x) => total + x.taille, 0);
  if (deja + p.contenu.length > MAX_PIECES) return 'trop_lourd';
  await tx.insert(mailRedactionPieces).values({
    instanceId: currentInstance,
    redactionId: id,
    nom: p.nom,
    type: p.type,
    taille: p.contenu.length,
    contenu: p.contenu,
  });
  return lireRedaction(tx, id);
}

export async function retirerPiece(
  tx: Tx,
  id: string,
  pieceId: string,
  ecran?: Ecran,
): Promise<RedactionVue | 'fermee' | 'ailleurs' | null> {
  const r = await tantQueModifiable(tx, id, {}, ecran);
  if (r === null || typeof r === 'string') return r;
  await tx
    .delete(mailRedactionPieces)
    .where(
      and(
        eq(mailRedactionPieces.instanceId, currentInstance),
        eq(mailRedactionPieces.redactionId, id),
        eq(mailRedactionPieces.id, pieceId),
      ),
    );
  return lireRedaction(tx, id);
}

const ANNONCE = /ci[- ]?joint|pi[èe]ces?[- ]jointes?|en pi[èe]ces?\b|en annexe/i;

async function doutes(tx: Tx, r: Redaction): Promise<string[]> {
  // Une mise en forme au milieu d'un mot ne le coupe pas.
  const ecrit = r.corps
    .replace(/<\/?(b|i|u|a|em|strong|span)\b[^>]*>/gi, '')
    .replace(/<[^>]+>/g, ' ');
  const { pieces } = await vue(tx, r);
  // Claude met entre crochets ce qu'il ne sait pas.
  const aCompleter = /\[[^\]\d][^\]]{2,}\]/.exec(ecrit)?.[0];
  return [
    ...(r.objet.trim() ? [] : ['Ce mail n’a pas d’objet.']),
    ...(pieces.length === 0 && ANNONCE.test(ecrit)
      ? ['Vous annoncez une pièce jointe, mais il n’y en a pas.']
      : []),
    ...(aCompleter ? [`Il reste un passage à compléter : ${aCompleter}.`] : []),
  ];
}

export async function demanderEnvoi(
  tx: Tx,
  id: string,
  { le, malgre = false, ecran }: { le?: Date; malgre?: boolean; ecran?: Ecran },
  maintenant = new Date(),
): Promise<RedactionVue | Refus | Doute | 'fermee' | 'ailleurs' | null> {
  const [r] = await tx.select().from(mailRedactions).where(celle(id)).for('update');
  if (!r) return null;
  if (!MODIFIABLES.includes(r.etat)) return 'fermee';
  if (depasse(r, ecran)) return 'ailleurs';
  const tous = [...r.a, ...r.cc, ...r.cci];
  if (tous.length === 0) return { refus: 'Ajoutez un destinataire.' };
  const fausse = tous.find((d) => !ADRESSE.test(d.adresse));
  if (fausse) return { refus: `Adresse à corriger : ${fausse.adresse}` };
  if (le && le <= maintenant) return { refus: 'Choisissez une date à venir.' };
  const aConfirmer = malgre ? [] : await doutes(tx, r);
  if (aConfirmer.length > 0) return { aConfirmer };
  // Le pilote a relu et décidé : le texte est le sien, et ce que Claude en disait ne sert plus.
  if (r.conversationId) await fermerClaude(tx, r.conversationId);
  const boite = await boiteDe(tx);
  return tantQueModifiable(
    tx,
    id,
    {
      etat: 'a_envoyer',
      envoyerAt: le ?? new Date(maintenant.getTime() + DELAI_ENVOI),
      messageId: r.messageId ?? `<${randomUUID()}@${boite?.adresse.split('@')[1] ?? 'simatis-os'}>`,
      claudeAt: null,
      tentatives: 0,
      erreur: null,
    },
    ecran,
  );
}

export async function annulerEnvoi(tx: Tx, id: string): Promise<RedactionVue | 'partie' | null> {
  const [r] = await tx
    .update(mailRedactions)
    .set({ etat: 'brouillon', envoyerAt: null, erreur: null, updatedAt: new Date() })
    .where(and(celle(id), eq(mailRedactions.etat, 'a_envoyer')))
    .returning();
  if (r) return vue(tx, r);
  const actuelle = await lireRedaction(tx, id);
  if (!actuelle) return null;
  // Déjà annulé, d'un second clic ou d'un autre onglet.
  return MODIFIABLES.includes(actuelle.etat) ? actuelle : 'partie';
}

// Une réponse partie règle l'entrée de l'Inbox qui la demandait.
export async function reglerSujets(tx: Tx, r: Redaction): Promise<void> {
  if (r.conversationId && REPONSES.includes(r.mode))
    await classerSujets(tx, r.conversationId, r.corps);
}

// Le pilote a regardé dans sa boîte : le mail coupé pendant l'envoi est parti, ou il est à renvoyer.
export async function trancher(
  tx: Tx,
  id: string,
  parti: boolean,
): Promise<RedactionVue | 'fermee' | null> {
  const [r] = await tx
    .update(mailRedactions)
    .set({
      ...(parti
        ? { etat: 'envoye' as const, envoyeAt: sql`coalesce(${mailRedactions.envoyeAt}, now())` }
        : { etat: 'brouillon' as const, envoyerAt: null }),
      erreur: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        celle(id),
        parti
          ? or(
              eq(mailRedactions.etat, 'a_verifier'),
              and(eq(mailRedactions.etat, 'envoye'), isNotNull(mailRedactions.erreur)),
            )
          : eq(mailRedactions.etat, 'a_verifier'),
      ),
    )
    .returning();
  if (!r) return (await lireRedaction(tx, id)) ? 'fermee' : null;
  if (parti) await reglerSujets(tx, r);
  if (parti)
    await tx
      .delete(mailRedactionPieces)
      .where(
        and(
          eq(mailRedactionPieces.instanceId, currentInstance),
          eq(mailRedactionPieces.redactionId, id),
        ),
      );
  return vue(tx, r);
}

export async function redactionsDe(tx: Tx, conversationId: string): Promise<RedactionVue[]> {
  return vues(
    tx,
    await tx
      .select()
      .from(mailRedactions)
      .where(
        and(
          eq(mailRedactions.instanceId, currentInstance),
          eq(mailRedactions.conversationId, conversationId),
        ),
      )
      .orderBy(asc(mailRedactions.createdAt)),
  );
}

// Ce qui attend le pilote, hors réponses préparées par Claude : à finir, à vérifier, refusé par une adresse, ou programmé. Les dix secondes pour annuler n'en font
// pas un mail programmé.
export async function compterRedactions(tx: Tx): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from ${mailRedactions}
    where ${mailRedactions.instanceId} = ${currentInstance}
      and ((${mailRedactions.etat} in ('brouillon', 'echec') and ${mailRedactions.claudeAt} is null)
        or ${mailRedactions.etat} = 'a_verifier'
        or (${mailRedactions.etat} = 'envoye' and ${mailRedactions.erreur} is not null)
        or (${mailRedactions.etat} = 'a_envoyer'
          and ${mailRedactions.envoyerAt} > now() + interval '15 seconds'))`);
  return rows[0]!.n;
}
