import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { ConnexionDeps } from '../connexions/service.js';
import { contacts, entreprises } from '../crm/schema.js';
import { zoned } from '../connecteurs/google/creneaux.js';
import { CrmIndisponible } from '../crm/service.js';
import { TacheInvalide } from '../crm/taches.js';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { perimetre } from '../instances/service.js';
import { poserReponses } from '../messages/claude.js';
import { mettreEnAttente } from './attente.js';
import { appliquerLot, LOT_MAX } from './lot.js';
import { ranger, type LigneARanger } from './ranger.js';
import {
  inboxAssistant,
  PRIORITE_MAX,
  PRIORITE_MIN,
  sujets,
  type ChangementAssistant,
  type ConversationAssistant,
  type MessageAssistant,
  type OperationAssistant,
  type Sujet,
} from './schema.js';
import { SujetRefuse, transformerEnTache } from './service.js';

// L'assistant de l'Inbox sur un lot : le pilote écrit une consigne sur des entrées, Claude (par
// l'exécuteur du poste) répond par un texte et des changements, et rien ne bouge avant « Appliquer ».

export class AssistantRefuse extends Error {}

const MAX_MESSAGES = 30;
const FIL_POUR_CLAUDE = 6;
const MAX_CONSIGNE = 4000;
const RESUME_MAX = 400;
// Une entrée seule est lue en entier, ou presque : c'est d'elle que Claude tire sa réponse.
const RESUME_ENTREE_MAX = 8000;
const REPONSE_MAX = 6000;
export type ModeAssistant = 'lot' | 'entree';
const TITRES_MAX = 200;
// Passé ce délai sans réponse, l'exécuteur est tenu pour arrêté : la conversation se libère.
export const DELAI_ASSISTANT_MS = 15 * 60_000;
export const MOTIF_SANS_REPONSE =
  "L'exécuteur n'a pas répondu en 15 minutes. Vérifiez qu'il tourne sur l'ordinateur, puis renvoyez votre consigne.";

const vide = (): ConversationAssistant => ({ messages: [], enCours: null });

async function charger(tx: Tx, instance: Instance): Promise<ConversationAssistant> {
  // Verrou : deux clics simultanés ne se marchent pas dessus.
  const [row] = await tx
    .select()
    .from(inboxAssistant)
    .where(eq(inboxAssistant.instanceId, instance.id))
    .for('update');
  return row?.conversation ?? vide();
}

async function enregistrer(tx: Tx, c: ConversationAssistant): Promise<ConversationAssistant> {
  const conversation = { ...c, messages: c.messages.slice(-MAX_MESSAGES) };
  await tx
    .insert(inboxAssistant)
    .values({ instanceId: currentInstance, conversation })
    .onConflictDoUpdate({
      target: inboxAssistant.instanceId,
      set: { conversation, updatedAt: new Date() },
    });
  return conversation;
}

export function lireAssistant(
  db: Executor,
  instance: Instance,
  maintenant = new Date(),
): Promise<ConversationAssistant> {
  return withInstance(db, instance.id, async (tx) => {
    const c = await charger(tx, instance);
    if (
      c.enCours &&
      maintenant.getTime() - new Date(c.enCours.demandeLe).getTime() > DELAI_ASSISTANT_MS
    )
      return enregistrer(tx, { messages: c.messages, enCours: null, erreur: MOTIF_SANS_REPONSE });
    return c;
  });
}

// Le pilote envoie une consigne sur un lot d'entrées : Claude répond au prochain passage de l'exécuteur.
export async function demanderAssistant(
  db: Executor,
  instance: Instance,
  texte: string,
  ids: string[],
  mode: ModeAssistant = 'lot',
): Promise<ConversationAssistant> {
  // Lue avant la transaction de la conversation : l'entrée peut vivre dans un autre espace.
  const seule = mode === 'entree' ? await localiser(db, instance, [...new Set(ids)]) : [];
  return withInstance(db, instance.id, async (tx) => {
    const consigne = texte.trim().slice(0, MAX_CONSIGNE);
    if (!consigne) throw new AssistantRefuse('Écrivez une consigne.');
    const lot = [...new Set(ids)];
    if (lot.length === 0) throw new AssistantRefuse('Aucune entrée dans le lot.');
    if (lot.length > LOT_MAX)
      throw new AssistantRefuse(
        `Le lot dépasse ${LOT_MAX} entrées : filtrez ou sélectionnez moins.`,
      );
    if (mode === 'entree' && (lot.length !== 1 || seule.length !== 1))
      throw new AssistantRefuse('Ouvrez une entrée pour lui adresser la consigne.');
    const c = await charger(tx, instance);
    if (c.enCours) throw new AssistantRefuse('Claude répond encore : patientez un instant.');
    const message: MessageAssistant = {
      id: randomUUID(),
      de: 'marc',
      texte: consigne,
      creeLe: new Date().toISOString(),
      ...(mode === 'entree'
        ? { entree: (seule[0]?.sujet.titre ?? '').slice(0, TITRES_MAX), entreeId: lot[0] }
        : { portee: lot.length }),
    };
    return enregistrer(tx, {
      messages: [...c.messages, message],
      enCours: { demandeLe: message.creeLe, ids: lot, mode },
    });
  });
}

// Le pilote renonce à attendre : la consigne reste dans le fil, la conversation est libre.
export function annulerDemandeAssistant(db: Executor, instance: Instance) {
  return withInstance(db, instance.id, async (tx) => {
    const c = await charger(tx, instance);
    return enregistrer(tx, { messages: c.messages, enCours: null });
  });
}

export function viderAssistant(db: Executor, instance: Instance) {
  return withInstance(db, instance.id, async (tx) => {
    const c = await charger(tx, instance);
    if (c.enCours) throw new AssistantRefuse('Claude répond encore : patientez un instant.');
    return enregistrer(tx, vide());
  });
}

type Localisee = {
  espace: Instance;
  sujet: Sujet;
  contact: string | null;
  entreprise: string | null;
};

// Mon activité regroupe les entrées de ses mandats : chacune est lue dans son espace.
async function localiser(db: Executor, instance: Instance, ids: string[]): Promise<Localisee[]> {
  const trouvees = new Map<string, Localisee>();
  for (const espace of await perimetre(db, instance)) {
    const restants = ids.filter((id) => !trouvees.has(id));
    if (restants.length === 0) break;
    const rows = await withInstance(db, espace.id, (tx) =>
      tx
        .select({ sujet: sujets, contact: contacts.nom, entreprise: entreprises.nom })
        .from(sujets)
        .leftJoin(
          contacts,
          and(eq(contacts.id, sujets.contactId), eq(contacts.instanceId, currentInstance)),
        )
        .leftJoin(
          entreprises,
          and(eq(entreprises.id, sujets.entrepriseId), eq(entreprises.instanceId, currentInstance)),
        )
        .where(and(eq(sujets.instanceId, currentInstance), inArray(sujets.id, restants))),
    );
    for (const r of rows) trouvees.set(r.sujet.id, { espace, ...r });
  }
  return ids.flatMap((id) => trouvees.get(id) ?? []);
}

export type EntreeLot = {
  // Rang dans le lot : c'est par lui que Claude désigne l'entrée.
  n: number;
  espace: string;
  type: string;
  titre: string;
  resume: string | null;
  origine: string;
  statut: string;
  echeance: string | null;
  priorite: number;
  recueLe: string;
  contact: string | null;
  entreprise: string | null;
  // Mode « entrée » : la réponse déjà rangée dans l'entrée, que le pilote peut faire reprendre.
  reponse?: string | null;
  // Mode « entrée » : le message d'origine en entier, quand l'entrée le garde.
  contenu?: string | null;
};
export type DemandeAssistant = {
  instance: string;
  demandeLe: string;
  mode: ModeAssistant;
  consigne: string;
  entrees: EntreeLot[];
  messages: { de: 'marc' | 'claude'; texte: string }[];
};

// Côté exécuteur : la demande en attente de l'espace, avec le lot tel que Claude doit le lire.
// Ce que Claude relit : les échanges sur la même entrée, ou ceux des lots. Sans cela il commente,
// pour une entrée, les réponses qu'il a rédigées pour une autre. Une réponse de Claude suit la
// consigne qui la précède ; une consigne sur une entrée sans identifiant (ancien format) est écartée.
function filDe(messages: MessageAssistant[], entreeId: string | undefined): MessageAssistant[] {
  let garde = false;
  return messages.filter((m) => {
    if (m.de === 'marc') {
      garde = entreeId ? m.entreeId === entreeId : !m.entreeId && m.entree === undefined;
    }
    return garde;
  });
}

export async function demandeAssistant(
  db: Executor,
  instance: Instance,
): Promise<DemandeAssistant | null> {
  const c = await withInstance(db, instance.id, async (tx) => {
    const [row] = await tx
      .select()
      .from(inboxAssistant)
      .where(
        and(
          eq(inboxAssistant.instanceId, currentInstance),
          sql`(${inboxAssistant.conversation}->>'enCours') is not null`,
        ),
      );
    return row?.conversation ?? null;
  });
  if (!c?.enCours) return null;
  const { ids, demandeLe } = c.enCours;
  const mode: ModeAssistant = c.enCours.mode ?? 'lot';
  const parId = new Map((await localiser(db, instance, ids)).map((l) => [l.sujet.id, l]));
  const consigne = [...c.messages].reverse().find((m) => m.de === 'marc')?.texte ?? '';
  return {
    instance: instance.slug,
    demandeLe,
    mode,
    consigne,
    // Le rang suit la liste de la demande, même si une entrée a disparu depuis.
    entrees: ids.flatMap((id, i) => {
      const l = parId.get(id);
      if (!l) return [];
      const s = l.sujet;
      return {
        n: i + 1,
        espace: l.espace.nom,
        type: s.type,
        titre: s.titre,
        resume: s.resume
          ? s.resume.slice(0, mode === 'entree' ? RESUME_ENTREE_MAX : RESUME_MAX)
          : null,
        origine: s.origine,
        statut: s.statut,
        echeance: s.echeance?.toISOString() ?? null,
        priorite: s.priorite,
        recueLe: (s.recuLe ?? s.createdAt).toISOString(),
        contact: l.contact,
        entreprise: l.entreprise,
        ...(mode === 'entree'
          ? {
              // Le texte que le pilote a sous les yeux, s'il l'a déjà retouché.
              reponse:
                (s.type === 'compte_rendu' ? null : s.brouillon) ??
                s.reponsePreparee?.texte ??
                null,
              contenu: s.contenu?.slice(0, RESUME_ENTREE_MAX) ?? null,
            }
          : {}),
      };
    }),
    messages: filDe(c.messages, mode === 'entree' ? ids[0] : undefined)
      .slice(-FIL_POUR_CLAUDE)
      .map((m) => ({ de: m.de, texte: m.texte })),
  };
}

const rangs = z.array(z.number().int().min(1)).min(1).max(LOT_MAX);
const jour = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const operationClaudeSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('sans_suite'), entrees: rangs }),
  z.object({ op: z.literal('a_traiter'), entrees: rangs }),
  z.object({ op: z.literal('tache'), entrees: rangs, echeance: jour.nullish() }),
  z.object({ op: z.literal('attente'), entrees: rangs, jusqua: jour }),
  z.object({
    op: z.literal('priorite'),
    entrees: rangs,
    priorite: z.number().int().min(PRIORITE_MIN).max(PRIORITE_MAX),
  }),
  z.object({ op: z.literal('echeance'), entrees: rangs, echeance: jour.nullable() }),
  z.object({
    op: z.literal('reponse'),
    entrees: rangs.max(1).default([1]),
    objet: z.string().trim().max(300).nullish(),
    texte: z.string().trim().min(1).max(REPONSE_MAX),
  }),
]);
// La réponse de Claude : un message et, éventuellement, des changements (jeu fermé).
export const reponseAssistantSchema = z.object({
  texte: z.string().trim().min(1).max(3000),
  operations: z.array(operationClaudeSchema).max(12).default([]),
  ordre: z.array(z.number().int().min(1)).max(10).default([]),
  incompris: z.boolean().default(false),
});
export type ReponseAssistant = z.input<typeof reponseAssistantSchema>;

// Midi UTC : le même jour à Paris, été comme hiver.
const instant = (j: string | null | undefined) => (j ? `${j}T12:00:00.000Z` : null);
// Une entrée en attente revient à l'ouverture de la journée du pilote.
const matin = (j: string) => zoned(j, '08:00', 'Europe/Paris');
const jourFr = (iso: string) => {
  const [a, m, j] = iso.slice(0, 10).split('-');
  return `${j}/${m}/${a}`;
};
const entrees = (n: number) => `${n} entrée${n > 1 ? 's' : ''}`;

const decrire = (o: OperationAssistant): string => {
  const n = entrees(o.ids.length);
  if (o.op === 'reponse') return 'Ranger cette réponse dans l’entrée';
  if (o.op === 'sans_suite') return `Classer sans suite ${n}`;
  if (o.op === 'a_traiter') return `Remettre à traiter ${n}`;
  if (o.op === 'attente') return `Faire revenir ${n} le ${jourFr(o.jusqua)}`;
  if (o.op === 'priorite') return `Passer ${n} en priorité ${o.priorite}`;
  if (o.op === 'tache')
    return `Transformer ${n} en tâche${o.echeance ? `, pour le ${jourFr(o.echeance)}` : ''}`;
  return o.echeance
    ? `Fixer l’échéance de ${n} au ${jourFr(o.echeance)}`
    : `Retirer l’échéance de ${n}`;
};

// Reçoit le retour de Claude. Sans demande en cours (annulée entre-temps), ou pour une demande plus
// ancienne que celle en cours, il est ignoré. Une réponse inutilisable devient un échec que le
// pilote voit : rien d'inapplicable ne lui est montré.
export async function poserReponseAssistant(
  db: Executor,
  instance: Instance,
  demandeLe: string,
  resultat: { reponse: unknown } | { erreur: string },
): Promise<boolean> {
  const lot = await withInstance(
    db,
    instance.id,
    async (tx) => (await charger(tx, instance)).enCours,
  );
  if (!lot || lot.demandeLe !== demandeLe) return false;
  const titres = new Map(
    (await localiser(db, instance, lot.ids)).map((l) => [l.sujet.id, l.sujet.titre]),
  );
  return withInstance(db, instance.id, async (tx) => {
    const c = await charger(tx, instance);
    if (c.enCours?.demandeLe !== demandeLe) return false;
    const echec = (erreur: string) =>
      enregistrer(tx, { messages: c.messages, enCours: null, erreur });
    if ('erreur' in resultat) {
      await echec(resultat.erreur);
      return true;
    }
    const lu = reponseAssistantSchema.safeParse(resultat.reponse);
    if (!lu.success) {
      await echec('Claude a rendu une réponse inutilisable. Reformulez la consigne.');
      return true;
    }
    const changements: ChangementAssistant[] = [];
    for (const o of lu.data.operations) {
      const ids = [...new Set(o.entrees)].map((n) => lot.ids[n - 1]);
      if (ids.some((id) => id === undefined || !titres.has(id))) {
        await echec('Claude a désigné une entrée absente du lot. Reformulez la consigne.');
        return true;
      }
      const cibles = ids as string[];
      // Une réponse se rédige d'après l'entrée lue en entier : jamais sur un lot.
      if (o.op === 'reponse' && lot.mode !== 'entree') {
        await echec(
          'Claude a rédigé une réponse sans avoir lu l’entrée en entier. Ouvrez l’entrée et choisissez « L’entrée ouverte ».',
        );
        return true;
      }
      if (o.op === 'attente' && matin(o.jusqua).getTime() <= Date.now()) {
        await echec('Claude a proposé une date déjà passée. Reformulez la consigne.');
        return true;
      }
      const operation: OperationAssistant =
        o.op === 'reponse'
          ? { op: o.op, ids: cibles, objet: o.objet || null, texte: o.texte }
          : o.op === 'priorite'
            ? { op: o.op, ids: cibles, priorite: o.priorite }
            : o.op === 'attente'
              ? { op: o.op, ids: cibles, jusqua: matin(o.jusqua).toISOString() }
              : o.op === 'tache' || o.op === 'echeance'
                ? { op: o.op, ids: cibles, echeance: instant(o.echeance) }
                : { op: o.op, ids: cibles };
      changements.push({
        operation,
        resume: decrire(operation),
        titres: cibles.map((id) => (titres.get(id) ?? '').slice(0, TITRES_MAX)),
      });
    }
    const ordre = [...new Set(lu.data.ordre)]
      .map((n) => lot.ids[n - 1])
      .filter((id) => id !== undefined && titres.has(id)) as string[];
    const message: MessageAssistant = {
      id: randomUUID(),
      de: 'claude',
      texte: lu.data.texte,
      creeLe: new Date().toISOString(),
      ...(changements.length > 0 ? { changements, statut: 'en_attente' as const } : {}),
      ...(ordre.length > 0 ? { ordre } : {}),
      ...(lu.data.incompris ? { incompris: true as const } : {}),
    };
    await enregistrer(tx, { messages: [...c.messages, message], enCours: null });
    return true;
  });
}

function enAttente(c: ConversationAssistant, messageId: string): MessageAssistant {
  const m = c.messages.find((x) => x.id === messageId);
  if (!m) throw new AssistantRefuse('Message introuvable.');
  if (m.statut !== 'en_attente') throw new AssistantRefuse('Ces changements sont déjà traités.');
  return m;
}
const marquer = (
  c: ConversationAssistant,
  messageId: string,
  patch: Partial<MessageAssistant>,
): ConversationAssistant => ({
  ...c,
  messages: c.messages.map((m) => (m.id === messageId ? { ...m, ...patch } : m)),
});

type Bilan = { faits: string[]; refuses: { id: string; raison: string }[] };

// Chaque tâche dans sa propre transaction : une tâche refusée par le CRM ne défait pas les autres.
async function creerTaches(
  db: Executor,
  instance: Instance,
  ids: string[],
  echeance: string | null,
  deps: ConnexionDeps,
): Promise<Bilan> {
  const bilan: Bilan = { faits: [], refuses: [] };
  const trouvees = await localiser(db, instance, ids);
  const vues = new Set(trouvees.map((l) => l.sujet.id));
  for (const id of ids)
    if (!vues.has(id)) bilan.refuses.push({ id, raison: 'Entrée introuvable.' });
  for (const { espace, sujet: s } of trouvees) {
    try {
      const r = await transformerEnTache(
        db,
        espace,
        s.id,
        { titre: s.titre, echeance, contactId: s.contactId, entrepriseId: s.entrepriseId },
        deps,
      );
      if (!r) bilan.refuses.push({ id: s.id, raison: 'Entrée introuvable.' });
      else if ('simulation' in r) bilan.refuses.push({ id: s.id, raison: r.message });
      else bilan.faits.push(s.id);
    } catch (error) {
      if (
        !(error instanceof SujetRefuse) &&
        !(error instanceof CrmIndisponible) &&
        !(error instanceof TacheInvalide)
      )
        throw error;
      bilan.refuses.push({ id: s.id, raison: error.message });
    }
  }
  return bilan;
}

// Range la réponse rédigée dans l'entrée, où le pilote la relit et la copie. Rien n'est envoyé.
// `updatedAt` ne bouge pas : l'entrée garde sa place dans le tri, qui ne la relit pas pour autant.
async function rangerReponse(
  db: Executor,
  instance: Instance,
  o: Extract<OperationAssistant, { op: 'reponse' }>,
): Promise<Bilan> {
  const bilan: Bilan = { faits: [], refuses: [] };
  const trouvees = await localiser(db, instance, o.ids);
  const vues = new Set(trouvees.map((l) => l.sujet.id));
  for (const id of o.ids)
    if (!vues.has(id)) bilan.refuses.push({ id, raison: 'Entrée introuvable.' });
  for (const { espace, sujet: s } of trouvees) {
    if (s.type === 'a_valider' || s.statut !== 'a_traiter') {
      bilan.refuses.push({
        id: s.id,
        raison:
          s.type === 'a_valider' ? 'Validez ou écartez la proposition.' : 'Entrée déjà traitée.',
      });
      continue;
    }
    await withInstance(db, espace.id, async (tx) => {
      await tx
        .update(sujets)
        .set({
          reponsePreparee: {
            objet: o.objet,
            texte: o.texte,
            lienBrouillon: null,
            prepareeLe: new Date().toISOString(),
          },
          // Elle remplace ce qui était écrit, et ce qui a pu être copié. Sur un compte rendu, le
          // texte en cours est celui des notes : il reste.
          ...(s.type === 'compte_rendu' ? {} : { brouillon: null, reponseCopieeLe: null }),
        })
        .where(and(eq(sujets.instanceId, currentInstance), eq(sujets.id, s.id)));
      await poserReponses(tx);
    });
    bilan.faits.push(s.id);
  }
  return bilan;
}

// Appliquée trop tard, la date est passée : c'est un refus à dire, pas une panne.
async function attendre(
  db: Executor,
  instance: Instance,
  ids: string[],
  jusqua: Date,
): Promise<Bilan> {
  try {
    return await mettreEnAttente(db, instance, ids, jusqua);
  } catch (error) {
    if (!(error instanceof SujetRefuse)) throw error;
    return { faits: [], refuses: ids.map((id) => ({ id, raison: error.message })) };
  }
}

const executer = (
  db: Executor,
  instance: Instance,
  o: OperationAssistant,
  deps: ConnexionDeps,
): Promise<Bilan> => {
  if (o.op === 'reponse') return rangerReponse(db, instance, o);
  if (o.op === 'tache') return creerTaches(db, instance, o.ids, o.echeance, deps);
  if (o.op === 'sans_suite' || o.op === 'a_traiter')
    return appliquerLot(db, instance, o.ids, { action: o.op });
  if (o.op === 'attente') return attendre(db, instance, o.ids, new Date(o.jusqua));
  if (o.op === 'priorite')
    return appliquerLot(db, instance, o.ids, { action: 'modifier', priorite: o.priorite });
  return appliquerLot(db, instance, o.ids, {
    action: 'modifier',
    echeance: o.echeance ? new Date(o.echeance) : null,
  });
};

const FAIT: Record<OperationAssistant['op'], (n: number) => string> = {
  sans_suite: (n) => `${entrees(n)} classée${n > 1 ? 's' : ''} sans suite`,
  a_traiter: (n) => `${entrees(n)} remise${n > 1 ? 's' : ''} à traiter`,
  tache: (n) => `${n} tâche${n > 1 ? 's' : ''} créée${n > 1 ? 's' : ''}`,
  attente: (n) => `${entrees(n)} mise${n > 1 ? 's' : ''} en attente`,
  priorite: (n) => `priorité changée sur ${entrees(n)}`,
  echeance: (n) => `échéance changée sur ${entrees(n)}`,
  reponse: () => 'réponse rangée dans l’entrée',
};

export type ResultatAssistant = {
  conversation: ConversationAssistant;
  bilan: string;
  // Entrées classées sans suite par ce clic : ce que « Annuler » remet à traiter.
  annulable: string[];
  // Entrées changées, et celles qui n'ont pas pu l'être.
  faits: number;
  refuses: number;
  // Ce que le pilote a relu entrée par entrée, à remettre d'un geste.
  lot: string | null;
};

// Le pilote applique les changements proposés, tous ou ceux qu'il a cochés (`indices`), ou les range
// entrée par entrée après les avoir corrigés (`lignes`). Ce qui ne s'y prête plus est refusé et dit
// dans le bilan.
export async function appliquerAssistant(
  db: Executor,
  instance: Instance,
  messageId: string,
  indices: number[] | undefined,
  deps: ConnexionDeps,
  lignes: LigneARanger[] = [],
): Promise<ResultatAssistant> {
  if (lignes.some((l) => l.rangement === 'attente' && l.jusqua.getTime() <= Date.now()))
    throw new AssistantRefuse('Choisissez une date à venir.');
  // La proposition est réservée avant d'agir : un double clic n'applique pas deux fois.
  const { changements, ordonnes } = await withInstance(db, instance.id, async (tx) => {
    const c = await charger(tx, instance);
    const liste = enAttente(c, messageId).changements ?? [];
    const choisis = indices ?? (lignes.length ? [] : liste.map((_, i) => i));
    if (choisis.length + lignes.length === 0)
      throw new AssistantRefuse('Choisissez au moins un changement.');
    const vises = new Set(liste.flatMap((x) => x.operation.ids));
    if (
      choisis.some((i) => !Number.isInteger(i) || i < 0 || i >= liste.length) ||
      lignes.some((l) => !vises.has(l.id))
    )
      throw new AssistantRefuse('Changement inconnu.');
    const tries = [...new Set(choisis)].sort((a, b) => a - b);
    await enregistrer(tx, marquer(c, messageId, { statut: 'appliquee', appliquees: tries }));
    return { changements: liste, ordonnes: tries };
  });
  const parties: string[] = [];
  const annulable: string[] = [];
  let refuses = 0;
  let raison = '';
  let faits = 0;
  let lot: string | null = null;
  try {
    if (lignes.length) {
      const r = await ranger(db, instance, lignes, deps);
      const n = (g: LigneARanger['rangement']) =>
        lignes.filter((l) => l.rangement === g && r.faits.includes(l.id)).length;
      for (const g of ['sans_suite', 'tache', 'attente'] as const)
        if (n(g)) parties.push(FAIT[g](n(g)));
      if (r.faits.length) lot = r.lot;
      faits += r.faits.length;
      refuses += r.refuses.length;
      raison = r.refuses[0]?.raison ?? '';
    }
    for (const i of ordonnes) {
      const o = changements[i]!.operation;
      const r = await executer(db, instance, o, deps);
      if (r.faits.length) parties.push(FAIT[o.op](r.faits.length));
      faits += r.faits.length;
      if (o.op === 'sans_suite') annulable.push(...r.faits);
      refuses += r.refuses.length;
      raison ||= r.refuses[0]?.raison ?? '';
    }
  } catch (error) {
    // La proposition est déjà réservée : le fil garde la trace de ce qui a eu le temps de passer.
    const fait = parties.length ? `${parties.join(', ')}, puis ` : '';
    await withInstance(db, instance.id, async (tx) =>
      enregistrer(
        tx,
        marquer(await charger(tx, instance), messageId, {
          bilan: `Application interrompue (${fait}une erreur) : vérifiez la liste.`,
        }),
      ),
    );
    throw error;
  }
  const fait = parties.join(', ');
  const bilan =
    (fait ? `${fait.charAt(0).toUpperCase()}${fait.slice(1)}.` : 'Rien n’a changé.') +
    (refuses ? ` ${entrees(refuses)} non modifiée${refuses > 1 ? 's' : ''} : ${raison}` : '');
  const conversation = await withInstance(db, instance.id, async (tx) =>
    enregistrer(tx, marquer(await charger(tx, instance), messageId, { bilan })),
  );
  return { conversation, bilan, annulable, faits, refuses, lot };
}

export function ecarterAssistant(
  db: Executor,
  instance: Instance,
  messageId: string,
): Promise<ConversationAssistant> {
  return withInstance(db, instance.id, async (tx) => {
    const c = await charger(tx, instance);
    enAttente(c, messageId);
    return enregistrer(tx, marquer(c, messageId, { statut: 'ecartee' }));
  });
}
