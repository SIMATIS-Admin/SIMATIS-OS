import { randomUUID } from 'node:crypto';
import { and, count, desc, eq, gt, inArray, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { demander, RunnerInjoignable, type Operation, type Resultat } from '../cerveau/file.js';
import { writeVia, type ConnexionDeps } from '../connexions/service.js';
import { contacts, entreprises } from '../crm/schema.js';
import { createTache, crmHubspot, type SimulationTache } from '../crm/taches.js';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { perimetre } from '../instances/service.js';
import { logEvent } from '../journal/service.js';
import { mailConversations } from '../messages/schema.js';
import { estEchange, miroirVersRelais, repondreParRelais } from '../partenaires/echanges.js';
import { enrichirPropositions } from '../pilotage/validations.js';
import { propositions } from '../propositions/schema.js';
import { filDuSujet } from './contenu.js';
import { deposerSujet } from './depot.js';
import {
  destinataireLivreBlanc,
  mailLivreBlanc,
  type DestinataireLivreBlanc,
  type NumeroLivreBlanc,
} from './livre-blanc.js';
import { PREFIXE_PARTAGE, PREFIXE_RELAIS } from './questions-partenaire.js';
import { attribuerReunion } from './reunions.js';
import {
  reunionsWispr,
  SOURCE_MANUELLE,
  sujets,
  type CompteRenduPrepare,
  type DecisionTri,
  type IssueSujet,
  type OrigineSujet,
  type ReponsePreparee,
  type StatutSujet,
  type TriSujet,
  type TypeSujet,
} from './schema.js';

export type FiltreInbox =
  // Tout ce qui est à décider maintenant.
  | 'tout'
  // La même chose, avec ce qui est en attente.
  | 'ouvertes'
  // Ce qui a été traité ou classé depuis un mois.
  | 'closes'
  | 'mails'
  | 'devis'
  | 'diagnostics'
  | 'comptes_rendus'
  | 'a_valider'
  | 'traites'
  | 'sans_suite';
export const FILTRES_INBOX: FiltreInbox[] = [
  'tout',
  'ouvertes',
  'closes',
  'mails',
  'devis',
  'diagnostics',
  'comptes_rendus',
  'a_valider',
  'traites',
  'sans_suite',
];

const TYPES_FILTRE: Partial<Record<FiltreInbox, TypeSujet[]>> = {
  mails: ['mail_a_repondre', 'brouillon_non_envoye'],
  devis: ['devis'],
  diagnostics: ['diagnostic'],
  comptes_rendus: ['compte_rendu'],
  a_valider: ['a_valider'],
};

type PropositionVue = Awaited<ReturnType<typeof enrichirPropositions>>[number];

export type SujetVue = {
  id: string;
  type: TypeSujet;
  titre: string;
  resume: string | null;
  // Le message d'origine en entier, quand l'entrée le garde.
  contenu: string | null;
  origine: OrigineSujet;
  messageALire: boolean;
  lien: string | null;
  echeance: string | null;
  priorite: number;
  statut: StatutSujet;
  tacheId: string | null;
  createdAt: string;
  // Arrivée du message d'origine quand on la connaît, sinon du dépôt.
  recuLe: string;
  traiteAt: string | null;
  traitePar: string | null;
  issue: IssueSujet | null;
  // Entrées rangées du même geste.
  lot: string | null;
  suivi: boolean;
  jamaisOuverte: boolean;
  // Mise en attente ; passée, l'entrée est de retour.
  revientLe: string | null;
  brouillon: string | null;
  reponseCopieeLe: string | null;
  // Conversation de l'onglet Mails d'où vient l'entrée, quand elle y est copiée.
  conversation: string | null;
  // Ce que Claude propose d'en faire, tant que le pilote n'a rien décidé.
  tri: {
    decision: DecisionTri;
    raison: string;
    echeance: string | null;
    doublonDe: { id: string; titre: string } | null;
  } | null;
  contact: { id: string; nom: string } | null;
  entreprise: { id: string; nom: string } | null;
  // Instance the subject lives in: the overview of Mon activité shows it as a badge.
  instance: { slug: string; nom: string; couleur: string | null };
  // For an "à valider" subject: the proposal to decide, as the decision screen shows it.
  proposition: PropositionVue | null;
  // Pour une demande de livre blanc dont l'adresse est lisible : à qui l'envoyer.
  livreBlanc: DestinataireLivreBlanc | null;
  // Pour un message de l'espace partagé (Christophe) : le message auquel répondre.
  partage: { chemin: string } | null;
  // Réponse rédigée par la routine, à relire puis à valider dans la messagerie.
  reponsePreparee: ReponsePreparee | null;
  // Compte rendu rédigé par la routine pour une entrée « compte rendu », à relire avant de l'enregistrer.
  compteRenduPrepare: CompteRenduPrepare | null;
  // Réunion Wispr Flow de l'entrée ; dejaRelie = elle s'est reliée à un compte rendu déjà à faire.
  reunion: {
    critique: boolean;
    transcriptStocke: boolean;
    participants: string[];
    resume: string | null;
    dejaRelie: boolean;
  } | null;
};

export class SujetRefuse extends Error {}

// Une entrée décidée seule ne fait partie d'aucun rangement : le remettre ne la rouvre pas.
export const clos = (par = 'pilote') => {
  const maintenant = new Date();
  return { traiteAt: maintenant, traitePar: par, updatedAt: maintenant, lot: null };
};
// Handled again later, it must be reported again into the second brain.
export const rouvert = (maintenant = new Date()) => ({
  statut: 'a_traiter' as const,
  issue: null,
  traiteAt: null,
  traitePar: null,
  reporteAt: null,
  revientLe: null,
  lot: null,
  updatedAt: maintenant,
});

// Le pilote a décidé lui-même pour cette entrée : le tri ne la proposera plus.
export const choixDuPilote = (): TriSujet => ({ etat: 'ecarte', le: new Date().toISOString() });

const LIMITE = 200;

// Highest priority first, then due dates first, earliest first (so overdue ones lead), then undated ones, newest first.
export function trierInbox(a: SujetVue, b: SujetVue): number {
  if (a.priorite !== b.priorite) return b.priorite - a.priorite;
  if (a.echeance && b.echeance) return a.echeance.localeCompare(b.echeance);
  if (a.echeance) return -1;
  if (b.echeance) return 1;
  return b.createdAt.localeCompare(a.createdAt);
}

const parTraitement = (a: SujetVue, b: SujetVue) =>
  (b.traiteAt ?? '').localeCompare(a.traiteAt ?? '');

// La routine Inbox identifie un message de l'espace partagé « partage:<chemin> ».
const cheminPartage = (source: string, sourceId: string | null) => {
  const prefixe = [PREFIXE_PARTAGE, PREFIXE_RELAIS].find((p) => sourceId?.startsWith(p));
  return source === 'routine' && prefixe && sourceId
    ? { chemin: sourceId.slice(prefixe.length) }
    : null;
};

async function vues(tx: Tx, instance: Instance, where: SQL | undefined): Promise<SujetVue[]> {
  const rows = await tx
    .select({
      sujet: sujets,
      contactNom: contacts.nom,
      entrepriseNom: entreprises.nom,
    })
    .from(sujets)
    .leftJoin(
      contacts,
      and(eq(contacts.id, sujets.contactId), eq(contacts.instanceId, currentInstance)),
    )
    .leftJoin(
      entreprises,
      and(eq(entreprises.id, sujets.entrepriseId), eq(entreprises.instanceId, currentInstance)),
    )
    .where(and(eq(sujets.instanceId, currentInstance), where))
    .orderBy(desc(sujets.updatedAt))
    .limit(LIMITE);
  const ids = rows.flatMap((r) => (r.sujet.propositionId ? [r.sujet.propositionId] : []));
  const liees = ids.length
    ? await enrichirPropositions(
        tx,
        await tx
          .select()
          .from(propositions)
          .where(and(eq(propositions.instanceId, currentInstance), inArray(propositions.id, ids))),
      )
    : [];
  const reunions = rows.length
    ? await tx
        .select()
        .from(reunionsWispr)
        .where(
          and(
            eq(reunionsWispr.instanceId, currentInstance),
            inArray(
              reunionsWispr.sujetId,
              rows.map((r) => r.sujet.id),
            ),
          ),
        )
    : [];
  const doublees = rows.flatMap(({ sujet: { tri } }) =>
    tri?.etat === 'propose' && tri.doublonDe ? [tri.doublonDe] : [],
  );
  const titres = doublees.length
    ? await tx
        .select({ id: sujets.id, titre: sujets.titre })
        .from(sujets)
        .where(and(eq(sujets.instanceId, currentInstance), inArray(sujets.id, doublees)))
    : [];
  const cles = rows.flatMap(({ sujet }) => filDuSujet(sujet) ?? []);
  const copiees = cles.length
    ? await tx
        .select({ id: mailConversations.id, cle: mailConversations.cleFil })
        .from(mailConversations)
        .where(
          and(
            eq(mailConversations.instanceId, currentInstance),
            inArray(mailConversations.cleFil, cles),
          ),
        )
    : [];
  const conversations = new Map(copiees.map((c) => [c.cle, c.id]));
  return rows.map(({ sujet: s, contactNom, entrepriseNom }) => ({
    id: s.id,
    type: s.type,
    titre: s.titre,
    resume: s.resume,
    contenu: s.contenu,
    origine: s.origine,
    // LinkedIn : seul l'aperçu du mail est connu, le texte complet reste à lire sur LinkedIn.
    messageALire: s.origine === 'linkedin' && s.statut === 'a_traiter' && !s.texteLuAt,
    lien: s.lien,
    echeance: s.echeance?.toISOString() ?? null,
    priorite: s.priorite,
    statut: s.statut,
    tacheId: s.tacheId,
    createdAt: s.createdAt.toISOString(),
    recuLe: (s.recuLe ?? s.createdAt).toISOString(),
    traiteAt: s.traiteAt?.toISOString() ?? null,
    traitePar: s.traitePar,
    issue: s.issue,
    lot: s.lot,
    suivi: s.suivi,
    jamaisOuverte: s.ouvertLe === null,
    revientLe: s.revientLe?.toISOString() ?? null,
    brouillon: s.brouillon,
    reponseCopieeLe: s.reponseCopieeLe?.toISOString() ?? null,
    conversation: conversations.get(filDuSujet(s) ?? '') ?? null,
    tri:
      s.statut === 'a_traiter' && s.tri?.etat === 'propose'
        ? {
            decision: s.tri.decision,
            raison: s.tri.raison,
            echeance: s.tri.echeance,
            doublonDe:
              titres.find((d) => d.id === (s.tri as { doublonDe?: string }).doublonDe) ?? null,
          }
        : null,
    contact: s.contactId && contactNom ? { id: s.contactId, nom: contactNom } : null,
    entreprise: s.entrepriseId && entrepriseNom ? { id: s.entrepriseId, nom: entrepriseNom } : null,
    instance: { slug: instance.slug, nom: instance.nom, couleur: instance.config.couleur ?? null },
    proposition: liees.find((p) => p.id === s.propositionId) ?? null,
    livreBlanc: destinataireLivreBlanc(s.titre, s.resume),
    partage: cheminPartage(s.source, s.sourceId),
    reponsePreparee: s.reponsePreparee ?? null,
    compteRenduPrepare: s.compteRenduPrepare ?? null,
    reunion: (() => {
      const r = reunions.find((x) => x.sujetId === s.id);
      return r
        ? {
            critique: r.critique,
            transcriptStocke: r.transcript !== null,
            participants: r.participants,
            resume: r.resume,
            dejaRelie: s.origine !== 'wispr',
          }
        : null;
    })(),
  }));
}

export const aDecider = and(
  eq(sujets.statut, 'a_traiter'),
  or(isNull(sujets.revientLe), lte(sujets.revientLe, sql`now()`)),
);

const condition = (filtre: FiltreInbox): SQL | undefined => {
  if (filtre === 'ouvertes') return eq(sujets.statut, 'a_traiter');
  if (filtre === 'closes')
    return and(
      ne(sujets.statut, 'a_traiter'),
      gt(sujets.traiteAt, sql`now() - interval '30 days'`),
    );
  if (filtre === 'traites') return inArray(sujets.statut, ['tache', 'traite']);
  if (filtre === 'sans_suite') return eq(sujets.statut, 'sans_suite');
  const types = TYPES_FILTRE[filtre];
  return and(aDecider, types ? inArray(sujets.type, types) : undefined);
};

// Each instance is read in its own isolated transaction; nothing bypasses Row-Level Security.
export async function listInbox(
  db: Executor,
  instance: Instance,
  filtre: FiltreInbox,
): Promise<SujetVue[]> {
  const parInstance = await Promise.all(
    (await perimetre(db, instance)).map((i) =>
      withInstance(db, i.id, (tx) => vues(tx, i, condition(filtre))),
    ),
  );
  const fermees = ['traites', 'sans_suite', 'closes'].includes(filtre);
  return parInstance.flat().sort(fermees ? parTraitement : trierInbox);
}

export async function compterInbox(db: Executor, instance: Instance): Promise<number> {
  const comptes = await Promise.all(
    (await perimetre(db, instance)).map((i) =>
      withInstance(db, i.id, async (tx) => {
        const [row] = await tx
          .select({ n: count() })
          .from(sujets)
          .where(and(eq(sujets.instanceId, currentInstance), aDecider));
        return row?.n ?? 0;
      }),
    ),
  );
  return comptes.reduce((a, b) => a + b, 0);
}

// The subject, locked until the end of the transaction (a double click waits, then is refused).
export async function chargerSujet(tx: Tx, id: string) {
  const [s] = await tx
    .select()
    .from(sujets)
    .where(and(eq(sujets.instanceId, currentInstance), eq(sujets.id, id)))
    .for('update');
  return s ?? null;
}

export const vueSujet = async (tx: Tx, instance: Instance, id: string) =>
  (await vues(tx, instance, eq(sujets.id, id)))[0] ?? null;

export type SujetSaisi = {
  titre: string;
  resume?: string | null;
  echeance?: Date | null;
  priorite?: number;
  type?: Exclude<TypeSujet, 'a_valider'>;
  contactId?: string | null | undefined;
  entrepriseId?: string | null | undefined;
};

// An entry typed by the pilot (or prepared with Claude). Each one has its own key; the Inbox routine
// notes it in the second brain at its next run (see sujetsAjoutes).
export async function ajouterSujetTx(
  tx: Tx,
  instance: Instance,
  saisie: SujetSaisi,
): Promise<SujetVue> {
  const { id } = await deposerSujet(tx, {
    type: saisie.type ?? 'autre',
    titre: saisie.titre,
    resume: saisie.resume ?? null,
    origine: 'os',
    source: SOURCE_MANUELLE,
    sourceId: randomUUID(),
    echeance: saisie.echeance ?? null,
    priorite: saisie.priorite,
    contactId: saisie.contactId ?? null,
    entrepriseId: saisie.entrepriseId ?? null,
  });
  // Écrite par le pilote : elle n'est pas nouvelle pour lui.
  await tx.update(sujets).set({ ouvertLe: new Date() }).where(eq(sujets.id, id));
  await logEvent(tx, {
    acteur: 'pilote',
    action: `Sujet ajouté : ${saisie.titre}`,
    details: { sujet: id },
  });
  const v = await vueSujet(tx, instance, id);
  if (!v) throw new Error('Sujet introuvable après ajout');
  return v;
}

export async function ajouterSujet(
  db: Executor,
  instance: Instance,
  saisie: SujetSaisi,
): Promise<SujetVue> {
  return withInstance(db, instance.id, (tx) => ajouterSujetTx(tx, instance, saisie));
}

// Marc attribue une réunion Wispr Flow : null si l'entrée n'existe pas ici ou n'est pas une réunion.
export async function attribuerReunionSujet(
  db: Executor,
  instance: Instance,
  id: string,
  a: { contactId: string | null; entrepriseId: string | null; critique: boolean },
): Promise<SujetVue | null> {
  return withInstance(db, instance.id, async (tx) => {
    if (!(await chargerSujet(tx, id))) return null;
    const [reunion] = await tx
      .select({ id: reunionsWispr.id })
      .from(reunionsWispr)
      .where(and(eq(reunionsWispr.instanceId, currentInstance), eq(reunionsWispr.sujetId, id)));
    if (!reunion) return null;
    await attribuerReunion(tx, id, a);
    return vueSujet(tx, instance, id);
  });
}

export async function marquerTraite(
  db: Executor,
  instance: Instance,
  id: string,
  issue: IssueSujet = 'fait',
): Promise<SujetVue | null> {
  return withInstance(db, instance.id, async (tx) => {
    const s = await chargerSujet(tx, id);
    if (!s) return null;
    if (s.type === 'a_valider') throw new SujetRefuse('Validez ou écartez la proposition.');
    if (s.statut !== 'a_traiter') throw new SujetRefuse('Sujet déjà traité.');
    await tx
      .update(sujets)
      .set({ statut: 'traite', issue, ...clos() })
      .where(eq(sujets.id, id));
    await logEvent(tx, {
      acteur: 'pilote',
      action: `Sujet traité : ${s.titre}`,
      details: { sujet: id },
    });
    return vueSujet(tx, instance, id);
  });
}

// La réponse ou le livre blanc est chez son destinataire : rouvrir l'entrée ferait écrire deux fois.
export const partie = (s: { issue: IssueSujet | null }) =>
  s.issue === 'reponse' || s.issue === 'livre_blanc';

// Back to the list; a task created from it stays where it is.
export async function remettreATraiter(
  db: Executor,
  instance: Instance,
  id: string,
): Promise<SujetVue | null> {
  return withInstance(db, instance.id, async (tx) => {
    const s = await chargerSujet(tx, id);
    if (!s) return null;
    if (s.type === 'a_valider') throw new SujetRefuse('Une proposition décidée ne revient pas.');
    if (partie(s)) throw new SujetRefuse('Un message parti ne se reprend pas.');
    if (s.statut === 'a_traiter') throw new SujetRefuse('Sujet déjà à traiter.');
    await tx
      .update(sujets)
      .set({ ...rouvert(), tri: choixDuPilote() })
      .where(eq(sujets.id, id));
    await logEvent(tx, {
      acteur: 'pilote',
      action: `Sujet remis à traiter : ${s.titre}`,
      details: { sujet: id },
    });
    return vueSujet(tx, instance, id);
  });
}

// Due date and priority of an entry, set when it is added or later on. A proposition is decided
// on its own screen, so it keeps its fields.
export type SujetModifie = { echeance?: Date | null; priorite?: number };
export async function modifierSujet(
  db: Executor,
  instance: Instance,
  id: string,
  modif: SujetModifie,
): Promise<SujetVue | null> {
  return withInstance(db, instance.id, async (tx) => {
    const s = await chargerSujet(tx, id);
    if (!s) return null;
    if (s.type === 'a_valider') throw new SujetRefuse('Validez ou écartez la proposition.');
    await tx
      .update(sujets)
      .set({ ...modif, updatedAt: new Date(), tri: choixDuPilote() })
      .where(eq(sujets.id, id));
    await logEvent(tx, {
      acteur: 'pilote',
      action: `Sujet modifié : ${s.titre}`,
      details: { sujet: id },
    });
    return vueSujet(tx, instance, id);
  });
}

// The task goes where tasks of the instance go: HubSpot when its CRM is HubSpot, else the OS.
// In simulation nothing is created, so the subject stays to handle.
export async function transformerEnTache(
  db: Executor,
  instance: Instance,
  id: string,
  saisie: Omit<Parameters<typeof createTache>[2], 'hubspot'>,
  deps: ConnexionDeps,
): Promise<SujetVue | SimulationTache | null> {
  return withInstance(db, instance.id, async (tx) => {
    const s = await chargerSujet(tx, id);
    if (!s) return null;
    if (s.type === 'a_valider') throw new SujetRefuse('Validez ou écartez la proposition.');
    if (s.statut !== 'a_traiter') throw new SujetRefuse('Sujet déjà traité.');
    const hubspot = (await crmHubspot(tx)) !== null;
    const tache = await createTache(tx, instance, { ...saisie, hubspot }, deps);
    if ('simulation' in tache) return tache;
    await tx
      .update(sujets)
      .set({
        statut: 'tache',
        tacheId: tache.id,
        ...clos(),
      })
      .where(eq(sujets.id, id));
    await logEvent(tx, {
      acteur: 'pilote',
      action: `Sujet transformé en tâche : ${s.titre}`,
      details: { sujet: id, tache: tache.id },
    });
    return vueSujet(tx, instance, id);
  });
}

export type EnvoiLivreBlanc = { simulation: true; message: string } | SujetVue;

// Envoie le livre blanc depuis la messagerie de l'instance, puis range l'entrée en « traité ».
// Une écriture simulée (verrous d'écriture réelle fermés) n'envoie rien et laisse l'entrée à traiter.
export async function envoyerLivreBlanc(
  db: Executor,
  instance: Instance,
  id: string,
  numero: NumeroLivreBlanc,
  deps: ConnexionDeps,
): Promise<EnvoiLivreBlanc | null> {
  return withInstance(db, instance.id, async (tx) => {
    const s = await chargerSujet(tx, id);
    if (!s) return null;
    if (s.statut !== 'a_traiter') throw new SujetRefuse('Sujet déjà traité.');
    const dest = destinataireLivreBlanc(s.titre, s.resume);
    if (!dest) throw new SujetRefuse('Aucune adresse e-mail lisible dans cette demande.');
    let res;
    try {
      res = await tx.transaction((sp) =>
        writeVia(
          sp,
          instance,
          'messagerie',
          {
            op: 'message.send',
            data: { to: dest.email, ...mailLivreBlanc({ numero, nom: dest.nom }) },
          },
          deps,
        ),
      );
    } catch (error) {
      const raison = error instanceof Error ? error.message : String(error);
      throw new SujetRefuse(`Envoi impossible : ${raison}`);
    }
    if (res.simulation) {
      return {
        simulation: true as const,
        message: `Envoi simulé (écritures réelles désactivées) : rien n'est parti vers ${dest.email}.`,
      };
    }
    await tx
      .update(sujets)
      .set({ statut: 'traite', issue: 'livre_blanc', ...clos() })
      .where(eq(sujets.id, id));
    await logEvent(tx, {
      acteur: 'pilote',
      action: `Livre blanc n° ${numero} envoyé : ${s.titre}`,
      details: { sujet: id, livreBlanc: numero },
    });
    return vueSujet(tx, instance, id);
  });
}

export class DepotRefuse extends Error {}

// Réponses en cours d'envoi : un double clic ne doit pas déposer deux messages à Christophe.
const reponsesEnCours = new Set<string>();

// Dépose la réponse dans l'espace partagé (par l'exécuteur du poste), puis range l'entrée en
// « traité ». L'attente de l'exécuteur se fait hors transaction : elle peut durer 15 s.
export async function repondreMessagePartage(
  db: Executor,
  instance: Instance,
  id: string,
  reponse: { sujet: string; corps: string },
  demanderOperation: (op: Operation) => Promise<Resultat> = demander,
  realWrites = false,
  // « agent » quand la routine répond seule à une question informative (autorisation du pilote).
  par: 'pilote' | 'agent' = 'pilote',
): Promise<SujetVue | null> {
  if (reponsesEnCours.has(id)) throw new SujetRefuse('Réponse déjà en cours.');
  reponsesEnCours.add(id);
  try {
    return await deposerReponse(db, instance, id, reponse, demanderOperation, realWrites, par);
  } finally {
    reponsesEnCours.delete(id);
  }
}

async function deposerReponse(
  db: Executor,
  instance: Instance,
  id: string,
  reponse: { sujet: string; corps: string },
  demanderOperation: (op: Operation) => Promise<Resultat>,
  realWrites: boolean,
  par: 'pilote' | 'agent',
): Promise<SujetVue | null> {
  const s = await withInstance(db, instance.id, (tx) => chargerSujet(tx, id));
  if (!s) return null;
  if (s.statut !== 'a_traiter') throw new SujetRefuse('Sujet déjà traité.');
  const source = cheminPartage(s.source, s.sourceId);
  if (!source) throw new SujetRefuse("Cette entrée ne vient pas de l'espace partagé.");
  // Une question sans fichier dans l'espace partagé reçoit sa réponse par le relais.
  const relais = s.sourceId?.startsWith(PREFIXE_RELAIS) === true;
  const parRelais = async (): Promise<Resultat> => {
    const envoi = await repondreParRelais(db, instance, realWrites, {
      ...reponse,
      enReponseA: source.chemin,
      par,
    });
    return envoi.ok ? { ok: true, chemin: envoi.message } : envoi;
  };
  let depot: Resultat;
  try {
    depot = await (relais ? parRelais : demanderOperation)({
      espace: 'partage',
      type: 'message',
      genre: 'reponse',
      sujet: reponse.sujet,
      corps: reponse.corps,
      enReponseA: source.chemin,
    });
  } catch (error) {
    if (error instanceof RunnerInjoignable)
      throw new DepotRefuse("L'exécuteur du poste ne répond pas : rien n'a été déposé.");
    throw error;
  }
  if (!depot.ok) throw new DepotRefuse(depot.erreur);
  // Le même message part par le relais ; son échec ne défait pas le dépôt (déjà fait, irréversible).
  if (!relais && depot.chemin && estEchange(depot.chemin))
    await miroirVersRelais(db, instance, realWrites, {
      genre: 'reponse',
      sujet: reponse.sujet,
      corps: reponse.corps,
      enReponseA: source.chemin,
      chemin: depot.chemin,
    }).catch(() => undefined);
  return withInstance(db, instance.id, async (tx) => {
    const actuel = await chargerSujet(tx, id);
    // Traitée entre-temps (autre onglet) : la réponse est partie, rien à marquer de plus.
    if (actuel?.statut === 'a_traiter') {
      await tx
        .update(sujets)
        .set({ statut: 'traite', issue: 'reponse', ...clos(par) })
        .where(eq(sujets.id, id));
      await logEvent(tx, {
        acteur: par,
        action: `Réponse déposée à Christophe : ${s.titre}`,
        details: { sujet: id, reponseA: source.chemin, message: depot.chemin ?? null },
      });
    }
    return vueSujet(tx, instance, id);
  });
}
