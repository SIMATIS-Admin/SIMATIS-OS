import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { prospectionSignatures } from '../prospection/schema.js';
import { citationDe } from './citation.js';
import { boiteDe } from './passage.js';
import {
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
  modifieLe: string;
  pieces: { id: string; nom: string; type: string; taille: number }[];
};
export type Refus = { refus: string };
// Un oubli probable : le pilote confirme, et le mail part quand même.
export type Doute = { aConfirmer: string[] };

// Au-delà, Gmail et Infomaniak refusent le mail : une pièce grossit d'un tiers une fois encodée.
export const MAX_PIECES = 20 * 1024 * 1024;
// Le temps d'annuler.
export const DELAI_ENVOI = 10_000;
const ADRESSE = /^[^\s@<>,;:"']+@[^\s@<>,;:"']+\.[^\s@<>,;:"'.]+$/;
const MODIFIABLES: EtatRedaction[] = ['brouillon', 'echec'];
const REPONSES: Mode[] = ['repondre', 'tous'];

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
function objetDe(mode: Mode, objet: string | null): string {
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

function destinataires(mode: Mode, m: Source, boite: Boite): { a: Adresse[]; cc: Adresse[] } {
  if (mode === 'transferer') return { a: [], cc: [] };
  const miennes = [boite.adresse, ...boite.alias].map((x) => x.toLowerCase());
  const deMoi =
    m.emplacements.includes('envoyes') || (m.de !== null && miennes.includes(m.de.adresse));
  const deja = new Set(miennes);
  // Relancer son propre mail, c'est écrire de nouveau à ceux qui l'avaient reçu.
  const premiers = deMoi ? m.a : m.repondreA.length > 0 ? m.repondreA : m.de ? [m.de] : [];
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

// Une réponse commencée se reprend : une conversation n'en a jamais deux en cours.
export async function creerRedaction(
  tx: Tx,
  o: { mode: Mode; messageId?: string },
): Promise<RedactionVue | null> {
  const boite = await boiteDe(tx);
  if (!boite) return null;
  const base = {
    instanceId: currentInstance,
    boiteId: boite.id,
    mode: o.mode,
    signatureId: await signatureParDefaut(tx, o.mode),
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
  const gens = destinataires(o.mode, m, boite);

  if (REPONSES.includes(o.mode)) {
    const [commencee] = await tx
      .select()
      .from(mailRedactions)
      .where(
        and(
          eq(mailRedactions.instanceId, currentInstance),
          eq(mailRedactions.conversationId, m.conversationId),
          inArray(mailRedactions.mode, REPONSES),
          inArray(mailRedactions.etat, MODIFIABLES),
        ),
      )
      .orderBy(desc(mailRedactions.updatedAt))
      .limit(1);
    if (commencee?.mode === o.mode) return vue(tx, commencee);
    if (commencee) {
      const [r] = await tx
        .update(mailRedactions)
        .set({ mode: o.mode, ...gens, updatedAt: new Date() })
        .where(celle(commencee.id))
        .returning();
      return vue(tx, r!);
    }
  }

  const fil = [...m.references, ...(m.messageId ? [m.messageId] : [])];
  const [r] = await tx
    .insert(mailRedactions)
    .values({
      ...base,
      ...gens,
      conversationId: m.conversationId,
      messageSourceId: m.id,
      objet: objetDe(o.mode, m.objet),
      citation: citationDe(o.mode, m),
      ...(o.mode === 'transferer' ? {} : { enReponseA: m.messageId, references: fil }),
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
          pieceId: p.id,
        })),
      );
  }
  return vue(tx, r!);
}

export type Retouche = Partial<
  Pick<RedactionVue, 'a' | 'cc' | 'cci' | 'objet' | 'corps' | 'citation' | 'signature'>
>;

// Change une ligne tant qu'elle est encore modifiable ; « fermee » si elle part ou est partie.
async function tantQueModifiable(
  tx: Tx,
  id: string,
  valeurs: Partial<typeof mailRedactions.$inferInsert>,
): Promise<RedactionVue | 'fermee' | null> {
  const [r] = await tx
    .update(mailRedactions)
    .set({ ...valeurs, updatedAt: new Date() })
    .where(and(celle(id), inArray(mailRedactions.etat, MODIFIABLES)))
    .returning();
  if (r) return vue(tx, r);
  return (await lireRedaction(tx, id)) ? 'fermee' : null;
}

export async function modifierRedaction(
  tx: Tx,
  id: string,
  { signature, ...retouche }: Retouche,
): Promise<RedactionVue | 'fermee' | null> {
  return tantQueModifiable(tx, id, {
    ...retouche,
    ...(signature === undefined ? {} : { signatureId: signature }),
    etat: 'brouillon',
    erreur: null,
  });
}

export async function supprimerRedaction(tx: Tx, id: string): Promise<boolean> {
  const faites = await tx
    .delete(mailRedactions)
    .where(and(celle(id), inArray(mailRedactions.etat, [...MODIFIABLES, 'a_verifier'])))
    .returning({ id: mailRedactions.id });
  return faites.length > 0;
}

export async function ajouterPiece(
  tx: Tx,
  id: string,
  p: { nom: string; type: string; contenu: Buffer },
): Promise<RedactionVue | 'fermee' | 'trop_lourd' | null> {
  const r = await tantQueModifiable(tx, id, {});
  if (r === null || r === 'fermee') return r;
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
): Promise<RedactionVue | 'fermee' | null> {
  const r = await tantQueModifiable(tx, id, {});
  if (r === null || r === 'fermee') return r;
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
  return [
    ...(r.objet.trim() ? [] : ['Ce mail n’a pas d’objet.']),
    ...(pieces.length === 0 && ANNONCE.test(ecrit)
      ? ['Vous annoncez une pièce jointe, mais il n’y en a pas.']
      : []),
  ];
}

export async function demanderEnvoi(
  tx: Tx,
  id: string,
  { le, malgre = false }: { le?: Date; malgre?: boolean },
  maintenant = new Date(),
): Promise<RedactionVue | Refus | Doute | 'fermee' | null> {
  const [r] = await tx.select().from(mailRedactions).where(celle(id)).for('update');
  if (!r) return null;
  if (!MODIFIABLES.includes(r.etat)) return 'fermee';
  const tous = [...r.a, ...r.cc, ...r.cci];
  if (tous.length === 0) return { refus: 'Ajoutez un destinataire.' };
  const fausse = tous.find((d) => !ADRESSE.test(d.adresse));
  if (fausse) return { refus: `Adresse à corriger : ${fausse.adresse}` };
  if (le && le <= maintenant) return { refus: 'Choisissez une date à venir.' };
  const aConfirmer = malgre ? [] : await doutes(tx, r);
  if (aConfirmer.length > 0) return { aConfirmer };
  const boite = await boiteDe(tx);
  return tantQueModifiable(tx, id, {
    etat: 'a_envoyer',
    envoyerAt: le ?? new Date(maintenant.getTime() + DELAI_ENVOI),
    messageId: r.messageId ?? `<${randomUUID()}@${boite?.adresse.split('@')[1] ?? 'simatis-os'}>`,
    tentatives: 0,
    erreur: null,
  });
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

// Ce qui attend le pilote : à finir, à vérifier, refusé par une adresse, ou programmé. Les dix secondes pour annuler n'en font
// pas un mail programmé.
export async function compterRedactions(tx: Tx): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from ${mailRedactions}
    where ${mailRedactions.instanceId} = ${currentInstance}
      and (${mailRedactions.etat} in ('brouillon', 'echec', 'a_verifier')
        or (${mailRedactions.etat} = 'envoye' and ${mailRedactions.erreur} is not null)
        or (${mailRedactions.etat} = 'a_envoyer'
          and ${mailRedactions.envoyerAt} > now() + interval '15 seconds'))`);
  return rows[0]!.n;
}
