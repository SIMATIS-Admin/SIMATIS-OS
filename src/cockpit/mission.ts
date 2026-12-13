// Lot 3b du cockpit : transformer la tâche « Confier une mission » en vraie mission pour l'équipe
// du client (relais), et suivre son retour. La tâche vient du lot 3a (indicateur du plan qui recule).
// Le clic de Marc vaut validation : la mission ne passe pas par l'Inbox, mais l'autonomie
// « interdit » et le double verrou des écritures réelles restent respectés (voir `confierMission`).
import { and, desc, eq, gte, inArray, or } from 'drizzle-orm';
import { taches } from '../crm/schema.js';
import type { Database, Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { perimetre } from '../instances/service.js';
import { logEvent } from '../journal/service.js';
import { indicateursDuPlan, type IndicateurVue } from '../plan-action/indicateurs.js';
import { planIndicateurs } from '../plan-action/schema.js';
import { jourFr } from '../plan-action/trace.js';
import { niveauAction } from '../propositions/autonomie.js';
import { propose } from '../propositions/service.js';
import { propositions } from '../propositions/schema.js';
import { listerPartenaires } from '../partenaires/service.js';
import { missions, partenaires, type EtatMissionLocal } from '../partenaires/schema.js';
import '../partenaires/types-propositions.js';
import { CockpitRefuse, type CockpitDeps } from './service.js';

// Une mission est ouverte tant que le partenaire ne l'a pas close. Une mission en « simulation »
// (écritures réelles fermées) n'est jamais partie : elle ne compte pas, la semaine suivante peut
// reproposer la tâche.
export const ETATS_OUVERTS: EtatMissionLocal[] = ['submitted', 'working', 'input-required'];
// Une mission revenue (faite, refusée, échouée, annulée) reste visible quelques jours.
const ETATS_RETOUR: EtatMissionLocal[] = ['completed', 'failed', 'canceled', 'rejected'];
const JOURS_RETOUR_VISIBLE = 7;

export type OrigineMission = { tacheId: string; indicateurId: string };

// Les indicateurs d'un espace dont une mission est ouverte : la proposition de semaine n'en
// redemande pas une autre. Le lien est gardé dans la proposition qui a créé la mission.
export async function indicateursEnMission(tx: Tx): Promise<Set<string>> {
  const lignes = await tx
    .select({ contenu: propositions.contenu })
    .from(missions)
    .innerJoin(propositions, eq(propositions.id, missions.propositionId))
    .where(
      and(
        eq(missions.instanceId, currentInstance),
        eq(missions.sens, 'envoyee'),
        inArray(missions.etat, ETATS_OUVERTS),
      ),
    );
  const ids = new Set<string>();
  for (const l of lignes) {
    const origine = (l.contenu as { origine?: Partial<OrigineMission> | null }).origine;
    if (origine?.indicateurId) ids.add(origine.indicateurId);
  }
  return ids;
}

const nombre = (v: number) => v.toLocaleString('fr-FR', { maximumFractionDigits: 2 });
const avecUnite = (v: number, unite: IndicateurVue['unite']) =>
  unite === 'euros' ? `${nombre(v)} €` : unite === 'pourcent' ? `${nombre(v)} %` : nombre(v);

// Les faits de l'indicateur qui partent chez le client avec la mission : rien d'interne (pas
// d'identifiant) et rien d'autre que ce qu'il suit déjà dans son plan.
export function faitsDeLIndicateur(ind: IndicateurVue) {
  const dernier = ind.releves.at(-1);
  const precedent = ind.releves.at(-2);
  return {
    libelle: ind.libelle,
    unite: ind.unite,
    sens: ind.sens,
    ...(dernier ? { valeur: dernier.valeur, periode: dernier.periode } : {}),
    ...(precedent ? { valeurPrecedente: precedent.valeur } : {}),
    ...(ind.cible !== null ? { cible: ind.cible } : {}),
  };
}

// Le texte de départ, que Marc relit et corrige : pas d'appel à Claude, seulement les faits.
export function brouillonDeMission(ind: IndicateurVue): { titre: string; consigne: string } {
  const f = faitsDeLIndicateur(ind);
  const lignes = [`Notre indicateur « ${ind.libelle} » recule.`];
  if (f.valeur !== undefined && f.periode) {
    const avant =
      f.valeurPrecedente !== undefined
        ? `, contre ${avecUnite(f.valeurPrecedente, ind.unite)} la période précédente`
        : '';
    lignes[0] =
      `Notre indicateur « ${ind.libelle} » recule : ${avecUnite(f.valeur, ind.unite)} ` +
      `sur la période du ${jourFr(f.periode)}${avant}.`;
  }
  if (f.cible !== undefined) lignes.push(`La cible est de ${avecUnite(f.cible, ind.unite)}.`);
  lignes.push(
    '',
    "Pouvez-vous identifier avec l'équipe la cause de ce recul et proposer une action corrective " +
      'pour la semaine qui vient ? Dites-nous ce qui vous manque pour la mener.',
  );
  return { titre: `Comprendre le recul : « ${ind.libelle} »`, consigne: lignes.join('\n') };
}

export type BrouillonMission = {
  tacheId: string;
  mandat: { slug: string; nom: string };
  titre: string;
  consigne: string;
  // Partenaires actifs du mandat, la connexion « client » d'abord.
  partenaires: { id: string; nom: string; mode: string }[];
};

async function mandatDuPerimetre(db: Executor, propre: Instance, slug: string) {
  const instance = (await perimetre(db, propre)).find((i) => i.slug === slug);
  if (!instance) throw new CockpitRefuse("Cet espace n'est pas dans votre périmètre");
  return instance;
}

// La tâche ouverte qui attend d'être transformée en mission, et son indicateur.
async function tacheDeMission(tx: Tx, tacheId: string) {
  const [t] = await tx
    .select({ id: taches.id, indicateurId: taches.missionIndicateurId, faitAt: taches.faitAt })
    .from(taches)
    .where(and(eq(taches.instanceId, currentInstance), eq(taches.id, tacheId)))
    // Verrou le temps de la transaction : un double clic ne confie pas la mission deux fois.
    .for('update');
  if (!t?.indicateurId) throw new CockpitRefuse("Cette tâche n'est pas une mission à confier");
  if (t.faitAt) throw new CockpitRefuse('Cette mission est déjà confiée');
  return { id: t.id, indicateurId: t.indicateurId };
}

async function indicateurVue(tx: Tx, indicateurId: string, aujourdhui: string) {
  const [ligne] = await tx
    .select({ planId: planIndicateurs.planId })
    .from(planIndicateurs)
    .where(
      and(eq(planIndicateurs.instanceId, currentInstance), eq(planIndicateurs.id, indicateurId)),
    );
  if (!ligne) throw new CockpitRefuse("L'indicateur de cette tâche n'existe plus");
  const ind = (await indicateursDuPlan(tx, ligne.planId, aujourdhui)).find(
    (i) => i.id === indicateurId,
  );
  if (!ind) throw new CockpitRefuse("L'indicateur de cette tâche n'existe plus");
  return ind;
}

const jourParis = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(d);

export async function brouillonMission(
  db: Executor,
  propre: Instance,
  slug: string,
  tacheId: string,
  maintenant: Date,
): Promise<BrouillonMission> {
  const instance = await mandatDuPerimetre(db, propre, slug);
  return withInstance(db, instance.id, async (tx) => {
    const tache = await tacheDeMission(tx, tacheId);
    const ind = await indicateurVue(tx, tache.indicateurId, jourParis(maintenant));
    const actifs = (await listerPartenaires(tx)).filter((p) => p.statut === 'active');
    return {
      tacheId,
      mandat: { slug: instance.slug, nom: instance.nom },
      ...brouillonDeMission(ind),
      partenaires: actifs
        .map((p) => ({ id: p.id, nom: p.nom, mode: p.mode }))
        .sort((a, b) => Number(b.mode === 'client') - Number(a.mode === 'client')),
    };
  });
}

export type MissionConfiee = { mission: string; etat: string; titre: string };

// Confie la mission : crée la proposition « partenaire.mission » et l'applique tout de suite (le
// clic est la validation), puis coche la tâche. Tout se passe dans une même transaction : si la mission
// ne peut pas être créée, la tâche reste à faire.
export async function confierMission(
  db: Database,
  propre: Instance,
  deps: CockpitDeps,
  entree: { slug: string; tacheId: string; partenaireId: string; titre: string; consigne: string },
  maintenant: Date,
): Promise<MissionConfiee> {
  const instance = await mandatDuPerimetre(db, propre, entree.slug);
  return withInstance(db, instance.id, async (tx) => {
    const tache = await tacheDeMission(tx, entree.tacheId);
    const partenaire = (await listerPartenaires(tx)).find(
      (p) => p.id === entree.partenaireId && p.statut === 'active',
    );
    if (!partenaire) throw new CockpitRefuse("Ce partenaire n'est pas connecté à ce mandat");
    if ((await niveauAction(tx, 'partenaire')) === 'interdit')
      throw new CockpitRefuse('Les échanges avec un partenaire sont interdits pour cet espace');
    const ind = await indicateurVue(tx, tache.indicateurId, jourParis(maintenant));
    const origine: OrigineMission = { tacheId: tache.id, indicateurId: ind.id };
    const proposition = await propose(
      tx,
      { instance, realWrites: deps.realWrites, secretsDir: deps.secretsDir },
      {
        type: 'partenaire.mission',
        auteur: 'pilote',
        // Le pilote décide lui-même en cliquant : pas de validation dans l'Inbox.
        niveau: 'L3',
        contenu: {
          partenaireId: partenaire.id,
          titre: entree.titre,
          consigne: entree.consigne,
          contexte: { indicateur: faitsDeLIndicateur(ind) },
          origine,
        },
      },
    );
    if (proposition.statut !== 'appliquee') {
      const cause = (proposition.resultat as { erreur?: string } | null)?.erreur;
      throw new CockpitRefuse(`La mission n'a pas pu être confiée${cause ? ` : ${cause}` : ''}`);
    }
    await tx
      .update(taches)
      .set({ faitAt: maintenant, updatedAt: maintenant })
      .where(and(eq(taches.instanceId, currentInstance), eq(taches.id, tache.id)));
    await logEvent(tx, {
      acteur: 'pilote',
      action: `Cockpit : mission confiée à ${partenaire.nom} depuis la tâche « ${entree.titre} »`,
    });
    return proposition.resultat as MissionConfiee;
  });
}

export type MissionDuCockpit = {
  id: string;
  mandat: string;
  mandatNom: string;
  titre: string;
  partenaire: string;
  etat: EtatMissionLocal;
  dernierMessage: string | null;
  majLe: string;
};

// Les missions confiées depuis les espaces du périmètre : celles qui sont ouvertes, et celles
// revenues depuis moins de 7 jours. Les missions en simulation n'en font pas partie.
export async function missionsDuPerimetre(
  db: Executor,
  liste: Instance[],
  maintenant: Date,
): Promise<MissionDuCockpit[]> {
  const depuis = new Date(maintenant.getTime() - JOURS_RETOUR_VISIBLE * 86_400_000);
  const out: MissionDuCockpit[] = [];
  for (const instance of liste) {
    if (instance.type !== 'mandat') continue;
    await withInstance(db, instance.id, async (tx) => {
      const lignes = await tx
        .select({
          id: missions.id,
          titre: missions.titre,
          partenaire: partenaires.nom,
          etat: missions.etat,
          dernierMessage: missions.dernierMessage,
          majLe: missions.updatedAt,
        })
        .from(missions)
        .innerJoin(partenaires, eq(partenaires.id, missions.partenaireId))
        .where(
          and(
            eq(missions.instanceId, currentInstance),
            eq(missions.sens, 'envoyee'),
            or(
              inArray(missions.etat, ETATS_OUVERTS),
              and(inArray(missions.etat, ETATS_RETOUR), gte(missions.updatedAt, depuis)),
            ),
          ),
        )
        .orderBy(desc(missions.updatedAt));
      for (const l of lignes)
        out.push({
          id: l.id,
          mandat: instance.slug,
          mandatNom: instance.nom,
          titre: l.titre,
          partenaire: l.partenaire,
          etat: l.etat,
          dernierMessage: l.dernierMessage,
          majLe: l.majLe.toISOString(),
        });
    });
  }
  return out.sort((a, b) => b.majLe.localeCompare(a.majLe));
}
