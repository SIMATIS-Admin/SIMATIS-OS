import { and, count, eq, gte, lt } from 'drizzle-orm';
import { pipelineSource } from '../crm/pipeline.js';
import { opportunites } from '../crm/schema.js';
import type { Executor } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { prospectionOccurrences } from '../prospection/schema.js';
import { QUOTA_DEFAUT, salesnavActions, salesnavReglages } from '../salesnav/schema.js';
import {
  objectifEffectif,
  type AffaireRecurrente,
  type EtapeObjectif,
  type ObjectifActivite,
} from './objectif.js';

// Mesures réelles de l'entonnoir et du rythme, en lecture seule. Chaque période est
// [debut, fin[ : une action à l'instant exact de `fin` appartient à la période suivante.

type Passage = { depart: number; arrivee: number };

type Comptes = {
  mails: number;
  demandes: number;
  messages: number;
  reponses: number;
  // null : étape non réglée (ou absente du pipeline), donc pas de mesure.
  rdv: number | null;
  propositions: number | null;
  signes: number;
};

// Étape la plus loin atteinte par une affaire, comme `conversionRates` : une affaire gagnée les a
// toutes atteintes, une perdue compte jusqu'où elle est allée. Les dates d'entrée dans les étapes
// rattrapent une affaire perdue dans une étape de clôture ou revenue en arrière.
function rang(a: Affaire, etapes: string[]): number {
  if (a.clos === 'gagne') return etapes.length;
  let r = etapes.indexOf(a.etape);
  etapes.forEach((id, i) => {
    if (a.etapesDates[id]) r = Math.max(r, i);
  });
  return r;
}

type Affaire = Pick<
  typeof opportunites.$inferSelect,
  | 'etape'
  | 'clos'
  | 'etapesDates'
  | 'createdAt'
  | 'updatedAt'
  | 'modeFacturation'
  | 'debutEngagement'
>;

// Date à laquelle l'affaire a atteint l'étape `k` : l'entrée enregistrée dans cette étape, à défaut
// dans la première étape suivante datée (l'affaire l'a franchie au plus tard à ce moment-là), à
// défaut sa création.
function dateAtteinte(a: Affaire, etapes: string[], k: number): Date {
  const dates = etapes
    .slice(k)
    .map((id) => a.etapesDates[id])
    .filter((d): d is string => !!d)
    .map((d) => new Date(d))
    .filter((d) => !Number.isNaN(d.getTime()))
    .sort((x, y) => x.getTime() - y.getTime());
  const propre = a.etapesDates[etapes[k] ?? ''];
  const exacte = propre ? new Date(propre) : null;
  return exacte && !Number.isNaN(exacte.getTime()) ? exacte : (dates[0] ?? a.createdAt);
}

async function mesurer(
  db: Executor,
  instance: Instance,
  objectif: ObjectifActivite,
  debut: Date,
  fin: Date,
): Promise<Comptes> {
  return withInstance(db, instance.id, async (tx) => {
    const occurrences = await tx
      .select({ etat: prospectionOccurrences.etat, n: count() })
      .from(prospectionOccurrences)
      .where(
        and(
          eq(prospectionOccurrences.instanceId, currentInstance),
          gte(prospectionOccurrences.envoyeAt, debut),
          lt(prospectionOccurrences.envoyeAt, fin),
        ),
      )
      .groupBy(prospectionOccurrences.etat);
    const actions = await tx
      .select({ type: salesnavActions.type, n: count() })
      .from(salesnavActions)
      .where(
        and(
          eq(salesnavActions.instanceId, currentInstance),
          gte(salesnavActions.createdAt, debut),
          lt(salesnavActions.createdAt, fin),
        ),
      )
      .groupBy(salesnavActions.type);
    const nOcc = (...etats: string[]) =>
      occurrences.filter((o) => etats.includes(o.etat)).reduce((s, o) => s + o.n, 0);
    const nAct = (type: string) => actions.find((a) => a.type === type)?.n ?? 0;

    const { etapes } = await pipelineSource(tx);
    const ids = etapes.map((e) => e.id);
    const indexRdv = objectif.etapes.rdv ? ids.indexOf(objectif.etapes.rdv) : -1;
    const indexProposition = objectif.etapes.proposition
      ? ids.indexOf(objectif.etapes.proposition)
      : -1;

    const affaires = await tx
      .select({
        etape: opportunites.etape,
        clos: opportunites.clos,
        etapesDates: opportunites.etapesDates,
        createdAt: opportunites.createdAt,
        updatedAt: opportunites.updatedAt,
        modeFacturation: opportunites.modeFacturation,
        debutEngagement: opportunites.debutEngagement,
      })
      .from(opportunites)
      .where(eq(opportunites.instanceId, currentInstance));
    const dansPeriode = (d: Date) => d >= debut && d < fin;
    const atteintes = (k: number) =>
      affaires.filter((a) => rang(a, ids) >= k && dansPeriode(dateAtteinte(a, ids, k))).length;
    // Signature : début d'engagement de l'affaire récurrente gagnée, à défaut sa dernière mise à jour.
    const signes = affaires.filter(
      (a) =>
        a.clos === 'gagne' &&
        a.modeFacturation === 'recurrent' &&
        dansPeriode(a.debutEngagement ? new Date(`${a.debutEngagement}T12:00:00Z`) : a.updatedAt),
    ).length;

    return {
      mails: nOcc('envoye', 'reponse', 'rdv'),
      demandes: nAct('demande_envoyee'),
      messages: nAct('message_envoye'),
      reponses: nOcc('reponse', 'rdv') + nAct('reponse_recue'),
      rdv: indexRdv >= 0 ? atteintes(indexRdv) : null,
      propositions: indexProposition >= 0 ? atteintes(indexProposition) : null,
      signes,
    };
  });
}

// Passage de chaque étape à la suivante sur la période : `depart` éléments à l'étape, `arrivee`
// à la suivante. Une étape dont l'étape suivante n'est pas réglée n'a pas de mesure.
export async function compterEntonnoir(
  db: Executor,
  instance: Instance,
  objectif: ObjectifActivite,
  depuis: Date,
  jusqua: Date,
): Promise<Partial<Record<EtapeObjectif, Passage>>> {
  const c = await mesurer(db, instance, objectif, depuis, jusqua);
  const contacts = c.mails + c.demandes + c.messages;
  const resultat: Partial<Record<EtapeObjectif, Passage>> = {
    contact: { depart: contacts, arrivee: c.reponses },
  };
  if (c.rdv !== null) {
    resultat.reponse = { depart: c.reponses, arrivee: c.rdv };
    if (c.propositions !== null) resultat.rdv = { depart: c.rdv, arrivee: c.propositions };
  }
  if (c.propositions !== null) resultat.proposition = { depart: c.propositions, arrivee: c.signes };
  return resultat;
}

// Ce qui a réellement été fait sur la période, dans les unités du rythme nécessaire. `mails` compte
// les mails envoyés (les occurrences ayant reçu une réponse l'ont été aussi), `demandes` les seules
// demandes de connexion (les messages comptent comme des contacts, pas comme des demandes).
export async function rythmeReel(
  db: Executor,
  instance: Instance,
  debut: Date,
  fin: Date,
): Promise<{
  mails: number;
  demandes: number;
  reponses: number;
  rdv: number;
  propositions: number;
  signes: number;
}> {
  const c = await mesurer(db, instance, objectifEffectif(instance.config.objectif), debut, fin);
  return {
    mails: c.mails,
    demandes: c.demandes,
    reponses: c.reponses,
    rdv: c.rdv ?? 0,
    propositions: c.propositions ?? 0,
    signes: c.signes,
  };
}

// Les mandats gagnés en récurrent : la base du panier moyen et du nombre de mandats actifs.
export async function affairesRecurrentes(
  db: Executor,
  instance: Instance,
): Promise<AffaireRecurrente[]> {
  return withInstance(db, instance.id, (tx) =>
    tx
      .select({
        montant: opportunites.montant,
        debutEngagement: opportunites.debutEngagement,
        dureeEngagementMois: opportunites.dureeEngagementMois,
      })
      .from(opportunites)
      .where(
        and(
          eq(opportunites.instanceId, currentInstance),
          eq(opportunites.modeFacturation, 'recurrent'),
          eq(opportunites.clos, 'gagne'),
        ),
      ),
  );
}

export async function quotaSalesnav(db: Executor, instance: Instance): Promise<number> {
  return withInstance(db, instance.id, async (tx) => {
    const [r] = await tx
      .select({ quotaJour: salesnavReglages.quotaJour })
      .from(salesnavReglages)
      .where(eq(salesnavReglages.instanceId, currentInstance));
    return r?.quotaJour ?? QUOTA_DEFAUT;
  });
}
