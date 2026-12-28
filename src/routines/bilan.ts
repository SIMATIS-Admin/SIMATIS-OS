import { and, desc, eq, gte } from 'drizzle-orm';
import { zoned } from '../connecteurs/google/creneaux.js';
import type { Database, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { perimetre } from '../instances/service.js';
import { jourDe } from '../pilotage/realisees.js';
import { concerne, paramsOf, ROUTINES } from './params.js';
import { aReprendre, heurePrevue, PLANIFIE } from './planification.js';
import { dernierPoste } from './sante.js';
import { executions, type CleRoutine, type Execution, type Routine } from './schema.js';
import { listerRoutines } from './service.js';

const FUSEAU = 'Europe/Paris';

// Les quatre préparations du matin, dans l'ordre où elles passent.
export const COLONNES = ['inbox', 'tri', 'quotidienne', 'nettoyage'] as const;
type Colonne = (typeof COLONNES)[number];
// Le tri et le nettoyage n'ont pas d'heure : ils suivent une autre routine.
const APRES: Partial<Record<Colonne, Colonne>> = { tri: 'inbox', nettoyage: 'quotidienne' };

export type EtatCase =
  | 'fait'
  | 'rien'
  | 'connexion'
  | 'cours'
  | 'attente'
  | 'prevu'
  | 'echec'
  | 'repos'
  | 'pause'
  | 'demande';
export type Case = { cle: Colonne; etat: EtatCase; heure: string | null; detail: string | null };
export type Blocage = {
  type: 'deconnecte' | 'limite' | 'reseau' | 'mac';
  depuis: string | null;
};

const uneCase = (
  cle: Colonne,
  etat: EtatCase,
  heure: Date | null = null,
  detail: string | null = null,
): Case => ({ cle, etat, heure: heure?.toISOString() ?? null, detail });

// Ce que dit la dernière exécution du jour.
function passee(cle: Colonne, dernier: Execution, refaite: boolean): Case {
  const { statut, rapport, debut, fin } = dernier;
  if (statut === 'demandee') return uneCase(cle, 'attente');
  if (statut === 'en_cours') return uneCase(cle, 'cours', debut);
  // Une connexion à brancher n'est pas une panne : elle se règle une fois, pas chaque matin.
  if (rapport?.cause === 'rien' || rapport?.cause === 'connexion')
    return uneCase(cle, rapport.cause, null, rapport.fait[0] ?? rapport.echec[0] ?? null);
  if (statut === 'echouee')
    return refaite
      ? uneCase(cle, 'attente', null, 'Interrompue, elle sera refaite.')
      : uneCase(cle, 'echec', fin, rapport?.echec[0] ?? null);
  return uneCase(cle, 'fait', fin);
}

function aVenir(
  routine: Routine & { cle: Colonne },
  suivie: Case | undefined,
  jour: string,
  maintenant: Date,
): Case {
  const { cle, params } = routine;
  if (
    (cle === 'tri' || cle === 'nettoyage') &&
    paramsOf(cle, params).declenchement === 'À la demande seulement'
  )
    return uneCase(cle, 'demande');
  const heure = heurePrevue(cle, params, jour);
  if (heure) return heure > maintenant ? uneCase(cle, 'prevu', heure) : uneCase(cle, 'attente');
  switch (suivie?.etat) {
    case 'prevu':
      return uneCase(cle, 'prevu');
    case 'attente':
    case 'cours':
      return uneCase(cle, 'attente');
    case 'fait':
    case 'rien':
    case 'connexion':
      return uneCase(cle, 'rien');
    case 'echec':
      return uneCase(cle, 'repos', null, 'Non fait');
    default:
      return uneCase(cle, 'repos');
  }
}

async function espace(tx: Tx, instance: Instance, jour: string, maintenant: Date) {
  const duJour = await tx
    .select()
    .from(executions)
    .where(
      and(
        eq(executions.instanceId, currentInstance),
        gte(executions.createdAt, zoned(jour, '00:00', FUSEAU)),
      ),
    )
    .orderBy(desc(executions.createdAt));
  const routines = (await listerRoutines(tx)).filter((r) => concerne(r.cle, instance));
  const passages = (cle: CleRoutine) => duJour.filter((e) => e.routine === cle);

  const cases: Case[] = [];
  for (const cle of COLONNES) {
    const routine = routines.find((r) => r.cle === cle);
    if (!routine) continue;
    const essais = passages(cle);
    const [dernier] = essais;
    // Mise en pause avant son passage : la demande retirée ne dit rien d'utile.
    if (!routine.actif && (!dernier || dernier.rapport?.cause === 'rien'))
      cases.push(uneCase(cle, 'pause'));
    else if (dernier) cases.push(passee(cle, dernier, aReprendre(routine, essais)));
    else
      cases.push(
        aVenir(
          { ...routine, cle },
          cases.find((c) => c.cle === APRES[cle]),
          jour,
          maintenant,
        ),
      );
  }

  const echecs = routines.flatMap((r) => {
    const essais = passages(r.cle);
    const [dernier] = essais;
    // Un lancement du pilote se suit là où il a cliqué : seuls comptent les passages prévus.
    if (
      !r.actif ||
      dernier?.statut !== 'echouee' ||
      dernier.rapport?.cause === 'connexion' ||
      !essais.some((e) => e.demandePar === PLANIFIE) ||
      aReprendre(r, essais)
    )
      return [];
    return [
      {
        slug: instance.slug,
        espace: instance.nom,
        routine: ROUTINES.find((x) => x.cle === r.cle)?.nom ?? r.cle,
        detail: dernier.rapport?.echec[0] ?? null,
      },
    ];
  });

  return {
    slug: instance.slug,
    nom: instance.nom,
    cases,
    echecs,
    enAttente: duJour.filter((e) => e.statut === 'demandee').length,
  };
}

// Où en est la préparation du jour, espace par espace, et ce qui l'empêche d'avancer.
export async function bilanRoutines(db: Database, instance: Instance, maintenant = new Date()) {
  const jour = jourDe(maintenant, FUSEAU);
  const espaces = [];
  for (const i of await perimetre(db, instance))
    espaces.push(await withInstance(db, i.id, (tx) => espace(tx, i, jour, maintenant)));
  const enAttente = espaces.reduce((n, e) => n + e.enAttente, 0);

  const { poste, enVie } = await dernierPoste(db, maintenant);
  const claude = poste?.etat?.claude ?? 'ok';
  let blocage: Blocage | null = null;
  if (!enVie) {
    // Un Mac éteint n'est un problème que s'il fait attendre quelque chose.
    if (enAttente) blocage = { type: 'mac', depuis: poste?.vuLe.toISOString() ?? null };
  } else if (claude === 'deconnecte' || (claude !== 'ok' && enAttente))
    blocage = { type: claude, depuis: poste?.etat?.depuis ?? null };

  return {
    jour,
    blocage,
    enAttente,
    echecs: espaces.flatMap((e) => e.echecs),
    espaces: espaces.map(({ slug, nom, cases }) => ({ slug, nom, cases })),
  };
}
