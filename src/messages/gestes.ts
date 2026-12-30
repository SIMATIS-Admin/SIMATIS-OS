import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { estVisible, recalculer } from './copie.js';
import {
  mailBoites,
  mailConversations,
  mailLibelles,
  mailMessageLibelles,
  mailMessages,
  type Boite,
} from './schema.js';
import type { Adresse, Emplacement } from './types.js';

export type Geste =
  | {
      geste:
        | 'archiver'
        | 'boite'
        | 'corbeille'
        | 'restaurer'
        | 'spam'
        | 'pas_spam'
        | 'lu'
        | 'non_lu'
        | 'suivre'
        | 'ne_plus_suivre';
    }
  // `horsBoite` : rangée dans le libellé, la conversation quitte la boîte.
  | { geste: 'libeller'; ajouter: string[]; retirer: string[]; horsBoite?: boolean }
  // null : la ramène tout de suite.
  | { geste: 'attente'; jusqua: Date | null };

export const CONVERSATIONS_MAX = 200;

export type Etat = { lu: boolean; suivi: boolean; emplacements: Emplacement[]; libelles: string[] };
type Mail = Etat & {
  id: string;
  conversationId: string;
  recuLe: Date;
  deMoi: boolean;
  // Écrit par le pilote, mais aussi à lui-même.
  recu: boolean;
};
// De quoi remettre exactement ce qu'un geste a changé, et rien d'autre.
export type Avant = {
  messages: ({ id: string } & Etat)[];
  conversations: { id: string; attenteAt: Date | null; attenteJusqua: Date | null }[];
};

// La copie écrit sous le même verrou : sans lui, un mail lu juste avant le geste le déferait.
export async function verrouiller(tx: Tx): Promise<Boite | null> {
  const [boite] = await tx
    .select()
    .from(mailBoites)
    .where(eq(mailBoites.instanceId, currentInstance))
    .for('update');
  return boite ?? null;
}

export async function lire(tx: Tx, boite: Boite, ou: ReturnType<typeof and>): Promise<Mail[]> {
  const lignes = await tx
    .select({
      id: mailMessages.id,
      conversationId: mailMessages.conversationId,
      de: mailMessages.de,
      a: mailMessages.a,
      cc: mailMessages.cc,
      recuLe: mailMessages.recuLe,
      lu: mailMessages.lu,
      suivi: mailMessages.suivi,
      emplacements: mailMessages.emplacements,
      libelles: sql<string[]>`array(select x.libelle_id::text from mail_message_libelles x
        where x.message_id = mail_messages.id order by 1)`,
    })
    .from(mailMessages)
    .where(
      and(eq(mailMessages.instanceId, currentInstance), eq(mailMessages.boiteId, boite.id), ou),
    )
    .orderBy(mailMessages.recuLe, mailMessages.createdAt);
  const miennes = new Set([boite.adresse, ...boite.alias].map((x) => x.toLowerCase()));
  const estMoi = (x: Adresse | null) => x !== null && miennes.has(x.adresse);
  return lignes.map(({ de, a, cc, ...m }) => {
    const parti = m.emplacements.includes('envoyes') || m.emplacements.includes('brouillons');
    return { ...m, deMoi: parti || estMoi(de), recu: !parti || [...a, ...cc].some(estMoi) };
  });
}

const sans = (m: Etat, ...lieux: Emplacement[]) => m.emplacements.filter((e) => !lieux.includes(e));
// Un brouillon jeté le reste : restauré, il ne doit pas passer pour un mail envoyé.
const jeter = (m: Etat): Emplacement[] => [
  'corbeille',
  ...m.emplacements.filter((e) => e === 'brouillons'),
];

// Ce que devient un mail. `dernier` : le dernier de sa conversation, et le dernier reçu.
function devenir(geste: Geste, m: Mail, dernier: { tous: string; recu: string }): Partial<Etat> {
  switch (geste.geste) {
    case 'archiver':
      return { emplacements: sans(m, 'boite') };
    case 'boite':
      return m.recu ? { emplacements: ['boite', ...sans(m, 'boite', 'spam', 'corbeille')] } : {};
    case 'corbeille':
      return { emplacements: jeter(m) };
    case 'restaurer': {
      if (!m.emplacements.includes('corbeille')) return {};
      if (m.emplacements.includes('brouillons')) return { emplacements: ['brouillons'] };
      return { emplacements: [m.deMoi ? 'envoyes' : 'boite'] };
    }
    case 'spam':
      return m.deMoi ? {} : { emplacements: ['spam'] };
    case 'pas_spam':
      return m.emplacements.includes('spam') ? { emplacements: ['boite'] } : {};
    case 'lu':
      return { lu: true };
    case 'non_lu':
      return m.id === dernier.recu ? { lu: false } : {};
    case 'suivre':
      return m.id === dernier.tous ? { suivi: true } : {};
    case 'ne_plus_suivre':
      return { suivi: false };
    case 'libeller':
      return {
        libelles: [
          ...new Set([...m.libelles.filter((l) => !geste.retirer.includes(l)), ...geste.ajouter]),
        ].sort(),
        ...(geste.horsBoite ? { emplacements: sans(m, 'boite') } : {}),
      };
    case 'attente':
      return {};
  }
}

const etatDe = ({ lu, suivi, emplacements, libelles }: Etat): Etat => ({
  lu,
  suivi,
  emplacements,
  libelles,
});
const pareil = (a: Etat, b: Etat) => JSON.stringify(etatDe(a)) === JSON.stringify(etatDe(b));

export async function poser(
  tx: Tx,
  changes: { id: string; avant: Etat; apres: Etat }[],
  maintenant: Date,
): Promise<void> {
  const place = (e: Etat) => JSON.stringify([e.emplacements, e.libelles]);
  // Un geste sur deux cents conversations ne donne que quelques états différents.
  for (const [cle, memes] of Map.groupBy(changes, (c) =>
    JSON.stringify([etatDe(c.apres), place(c.avant) !== place(c.apres)]),
  )) {
    const [{ lu, suivi, emplacements, libelles }, deplace] = JSON.parse(cle) as [Etat, boolean];
    const ids = memes.map((c) => c.id);
    await tx
      .update(mailMessages)
      .set({
        lu,
        suivi,
        emplacements,
        aPousserAt: maintenant,
        ...(deplace ? { aDeplacer: true } : {}),
        updatedAt: maintenant,
      })
      .where(and(eq(mailMessages.instanceId, currentInstance), inArray(mailMessages.id, ids)));
    if (memes.every((c) => c.avant.libelles.join() === libelles.join())) continue;
    await tx.delete(mailMessageLibelles).where(inArray(mailMessageLibelles.messageId, ids));
    if (libelles.length > 0)
      await tx
        .insert(mailMessageLibelles)
        .values(
          ids.flatMap((messageId) =>
            libelles.map((libelleId) => ({ instanceId: currentInstance, messageId, libelleId })),
          ),
        );
  }
}

const SORTENT_DE_L_ATTENTE = ['archiver', 'boite', 'corbeille', 'spam'];

// Classe des conversations entières. Rend de quoi annuler : seulement ce qui a changé.
export async function appliquer(
  tx: Tx,
  ids: string[],
  geste: Geste,
  maintenant: Date,
): Promise<Avant> {
  const boite = await verrouiller(tx);
  const conversations = boite
    ? await tx
        .select({
          id: mailConversations.id,
          dernierAt: mailConversations.dernierAt,
          attenteAt: mailConversations.attenteAt,
          attenteJusqua: mailConversations.attenteJusqua,
        })
        .from(mailConversations)
        .where(
          and(
            eq(mailConversations.instanceId, currentInstance),
            inArray(mailConversations.id, ids),
          ),
        )
    : [];
  if (!boite || conversations.length === 0) return { messages: [], conversations: [] };
  const trouvees = conversations.map((c) => c.id);

  const connus = new Set(
    geste.geste === 'libeller'
      ? (
          await tx
            .select({ id: mailLibelles.id })
            .from(mailLibelles)
            .where(
              and(eq(mailLibelles.instanceId, currentInstance), eq(mailLibelles.boiteId, boite.id)),
            )
        ).map((l) => l.id)
      : [],
  );
  let voulu = geste;
  if (geste.geste === 'libeller') {
    const ajouter = geste.ajouter.filter((l) => connus.has(l));
    // Le libellé a disparu entre-temps : sans lui, la conversation ne serait plus rangée nulle part.
    voulu = { ...geste, ajouter, horsBoite: geste.horsBoite === true && ajouter.length > 0 };
  }
  const sort =
    SORTENT_DE_L_ATTENTE.includes(voulu.geste) || (voulu.geste === 'libeller' && voulu.horsBoite);
  const attente =
    geste.geste === 'attente' && geste.jusqua
      ? // Vu jusqu'au dernier mail connu : un autre, arrivé mais pas encore copié, la ramènera.
        { attenteAt: mailConversations.dernierAt, attenteJusqua: geste.jusqua }
      : geste.geste === 'attente' || sort
        ? { attenteAt: null, attenteJusqua: null }
        : null;
  if (attente)
    await tx
      .update(mailConversations)
      .set({ ...attente, updatedAt: maintenant })
      .where(inArray(mailConversations.id, trouvees));

  const mails =
    geste.geste === 'attente'
      ? []
      : await lire(tx, boite, inArray(mailMessages.conversationId, trouvees));
  const changes = [...Map.groupBy(mails, (m) => m.conversationId).values()].flatMap((tous) => {
    // Le geste porte sur ce que l'écran montre : un mail jeté à part le reste.
    const visibles = tous.filter(estVisible);
    const montres = visibles.length > 0 ? visibles : tous;
    const dernier = montres.at(-1)!;
    const reperes = {
      tous: dernier.id,
      recu: (montres.filter((m) => !m.deMoi).at(-1) ?? dernier).id,
    };
    return montres.flatMap((m) => {
      const apres = { ...m, ...devenir(voulu, m, reperes) };
      return pareil(m, apres) ? [] : [{ id: m.id, avant: m, apres }];
    });
  });
  await poser(tx, changes, maintenant);
  await recalculer(tx, boite, trouvees);
  return {
    messages: changes.map((c) => ({ id: c.id, ...etatDe(c.avant) })),
    conversations: conversations.map(({ id, attenteAt, attenteJusqua }) => ({
      id,
      attenteAt,
      attenteJusqua,
    })),
  };
}

// Annule un geste. Ce qui a changé depuis sur d'autres mails de la conversation reste.
export async function remettre(tx: Tx, avant: Avant, maintenant: Date): Promise<void> {
  const boite = await verrouiller(tx);
  if (!boite) return;
  for (const { id, ...attente } of avant.conversations)
    await tx
      .update(mailConversations)
      .set({ ...attente, updatedAt: maintenant })
      .where(and(eq(mailConversations.instanceId, currentInstance), eq(mailConversations.id, id)));
  const voulus = new Map(avant.messages.map((m) => [m.id, m]));
  const la =
    voulus.size > 0 ? await lire(tx, boite, inArray(mailMessages.id, [...voulus.keys()])) : [];
  const changes = la.flatMap((m) => {
    const apres = voulus.get(m.id)!;
    return pareil(m, apres) ? [] : [{ id: m.id, avant: m, apres }];
  });
  await poser(tx, changes, maintenant);
  const touchees = [...avant.conversations.map((c) => c.id), ...la.map((m) => m.conversationId)];
  await recalculer(tx, boite, [...new Set(touchees)]);
}
