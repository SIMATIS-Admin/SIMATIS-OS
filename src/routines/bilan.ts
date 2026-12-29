import { and, desc, eq, gte } from 'drizzle-orm';
import { zoned } from '../connecteurs/google/creneaux.js';
import type { Database, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { perimetre } from '../instances/service.js';
import { jourDe } from '../pilotage/realisees.js';
import { concerne, paramsOf, ROUTINES } from './params.js';
import { aReprendre, heurePrevue, PLANIFIE, questionAReprendre } from './planification.js';
import { dernierPoste } from './sante.js';
import { executions, type CleRoutine, type Execution, type Routine } from './schema.js';
import { listerRoutines, nonRetiree } from './service.js';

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
// `muet` : l'exécuteur a déjà tourné, mais ne donne plus signe de vie.
export type PosteBilan = {
  etat: 'eveille' | 'muet' | 'jamais';
  claude: 'ok' | 'deconnecte' | 'limite' | 'reseau';
};
export type Blocage = {
  type: 'deconnecte' | 'limite' | 'reseau' | 'mac';
  depuis: string | null;
};

// Une coupure passagère, ou une routine qui écrit encore (50 minutes au plus), se règle toute seule.
const NOTES_EN_RETARD_MS = 3_600_000;

const uneCase = (
  cle: Colonne,
  etat: EtatCase,
  heure: Date | null = null,
  detail: string | null = null,
): Case => ({ cle, etat, heure: heure?.toISOString() ?? null, detail });

// Le passage du jour qui compte. Un lancement du pilote raté se suit là où il a cliqué : il n'efface
// ni ne remplace ce qui a été préparé avant lui.
const retenu = (essais: Execution[]) =>
  essais.find((e) => e.statut !== 'echouee' || e.demandePar === PLANIFIE) ?? essais[0];

// Ce que dit une exécution du jour.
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
      return uneCase(cle, 'rien');
    case 'connexion':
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
        nonRetiree,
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
    const passage = retenu(essais);
    if (passage) cases.push(passee(cle, passage, aReprendre(routine, essais)));
    else if (!routine.actif) cases.push(uneCase(cle, 'pause'));
    // Une démo n'est jamais planifiée : rien n'y attend.
    else if (instance.type === 'prospect') cases.push(uneCase(cle, 'demande'));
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
    const passage = retenu(essais);
    if (
      !r.actif ||
      passage?.statut !== 'echouee' ||
      passage.demandePar !== PLANIFIE ||
      passage.rapport?.cause === 'connexion' ||
      aReprendre(r, essais) ||
      questionAReprendre(r, essais)
    )
      return [];
    return [
      {
        slug: instance.slug,
        espace: instance.nom,
        routine: ROUTINES.find((x) => x.cle === r.cle)?.nom ?? r.cle,
        detail: passage.rapport?.echec[0] ?? null,
      },
    ];
  });

  return {
    slug: instance.slug,
    nom: instance.nom,
    cases,
    echecs,
    // Un envoi SalesNav est abandonné au bout de quelques minutes : il n'attend pas le Mac.
    enAttente: duJour.filter((e) => e.statut === 'demandee' && e.routine !== 'salesnav').length,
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
  const etatPoste: PosteBilan = {
    etat: enVie ? 'eveille' : poste ? 'muet' : 'jamais',
    claude,
  };
  let blocage: Blocage | null = null;
  if (!enVie) {
    // Un Mac éteint n'est un problème que s'il fait attendre quelque chose.
    if (enAttente) blocage = { type: 'mac', depuis: poste?.vuLe.toISOString() ?? null };
  } else if (claude === 'deconnecte' || (claude !== 'ok' && enAttente))
    blocage = { type: claude, depuis: poste?.etat?.depuis ?? null };

  // Le second cerveau est celui du pilote : un mandat n'a pas à en entendre parler.
  const attente = enVie && instance.type === 'propre' ? poste?.etat?.notes : undefined;
  const notes =
    attente && maintenant.getTime() - Date.parse(attente.depuis) >= NOTES_EN_RETARD_MS
      ? attente
      : null;

  return {
    jour,
    poste: etatPoste,
    blocage,
    notes,
    enAttente,
    echecs: espaces.flatMap((e) => e.echecs),
    espaces: espaces.map(({ slug, nom, cases }) => ({ slug, nom, cases })),
  };
}
