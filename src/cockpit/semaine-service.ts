// La semaine du cockpit : le vendredi, l'OS propose les tâches des plans d'action à mener la
// semaine suivante et les jours où les placer ; Marc valide, et seulement alors les tâches existent.
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { zoned } from '../connecteurs/google/creneaux.js';
import { taches } from '../crm/schema.js';
import type { Database, Executor } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { getInstanceBySlug, listInstances, perimetre } from '../instances/service.js';
import { rendezVous } from '../pilotage/brief.js';
import { classerEvenement, estJourOff } from './agenda.js';
import { decaler, jourDe } from '../pilotage/realisees.js';
import {
  planActions,
  planActeurs,
  planChantiers,
  planResponsabilites,
  plansAction,
} from '../plan-action/schema.js';
import { indicateursDuPlan } from '../plan-action/indicateurs.js';
import { planActionActif } from '../plan-action/service.js';
import { creerTacheLiee } from '../plan-action/taches.js';
import { lireJour } from './jours.js';
import { indicateursEnMission } from './mission.js';
import { mandatDuJour } from './presence.js';
import { objectifEffectif } from './objectif.js';
import { cockpitSemaines } from './schema.js';
import {
  capaciteDuJour,
  DUREE_TACHE_DEFAUT,
  joursOuvres,
  lundiProchain,
  prioriteDe,
  proposerSemaine,
  type ActionAPlanifier,
  type PilotageAPlanifier,
  type PropositionSemaine,
} from './semaine.js';
import {
  CockpitRefuse,
  espaceDuJour,
  lectureLocale,
  mandatsDe,
  prenomDuPilote,
  type CockpitDeps,
} from './service.js';

const FUSEAU = 'Europe/Paris';
const HEURE_ECHEANCE = '12:00';
const HEURE_PREPARATION = '07:45';

export type SemaineDuCockpit = {
  lundi: string;
  statut: 'proposee' | 'validee';
  proposition: PropositionSemaine;
  agenda: 'ok' | 'non_configure' | 'erreur';
  valideeLe: string | null;
};

// Qui tient une action : Marc la mène, la pilote (l'équipe du client la tient, Marc en répond), ou
// elle ne le regarde pas. Marc la mène quand une responsabilité « R » revient au camp SIMATIS ; sans
// aucun « R », quand personne n'a la charge ou qu'un « A » est à lui. Quand tous les « R » sont du
// côté du client ou de tiers et qu'un « A » est à Marc, il pilote.
export type Tenue = 'mene' | 'pilote' | 'autre';
export function tenueDe(resp: { role: string; camp: string }[]): Tenue {
  const r = resp.filter((x) => x.role === 'R');
  const a = resp.filter((x) => x.role === 'A');
  if (r.some((x) => x.camp === 'simatis')) return 'mene';
  if (r.length > 0) return a.some((x) => x.camp === 'simatis') ? 'pilote' : 'autre';
  return a.length === 0 || a.some((x) => x.camp === 'simatis') ? 'mene' : 'autre';
}

// Le travail des plans formels actifs la semaine du `lundi` : les actions que Marc mène, et ce qu'il
// pilote chez chaque mandat (actions tenues par l'équipe du client, indicateurs qui reculent).
// Une action à mener est retenue quand elle n'est ni faite, ni abandonnée, ni continue (un rituel),
// qu'elle a commencé au plus tard dans la semaine, qu'elle n'a pas de sous-actions (on prend alors
// les sous-actions) et qu'aucune tâche ouverte ne la porte déjà. Une action pilotée suit les mêmes
// règles, sauf qu'un rituel ou une action bloquée compte et qu'une tâche ouverte n'y change rien.
export async function travailDuPerimetre(
  db: Executor,
  liste: Instance[],
  lundi: string,
  aujourdhui: string,
): Promise<{ actions: ActionAPlanifier[]; pilotages: PilotageAPlanifier[] }> {
  const finSemaine = decaler(lundi, 6);
  const out: ActionAPlanifier[] = [];
  const pilotages: PilotageAPlanifier[] = [];
  for (const instance of liste) {
    if (instance.type !== 'mandat' || !planActionActif(instance)) continue;
    await withInstance(db, instance.id, async (tx) => {
      const lignes = await tx
        .select({
          id: planActions.id,
          planId: planActions.planId,
          parentId: planActions.parentId,
          ref: planActions.ref,
          titre: planActions.titre,
          statut: planActions.statut,
          debut: planActions.debut,
          fin: planActions.fin,
          continue: planActions.continue,
          chantier: planChantiers.titre,
          priorite: planChantiers.priorite,
        })
        .from(planActions)
        .innerJoin(plansAction, eq(plansAction.id, planActions.planId))
        .innerJoin(planChantiers, eq(planChantiers.id, planActions.chantierId))
        .where(
          and(
            eq(planActions.instanceId, currentInstance),
            eq(plansAction.nature, 'formel'),
            inArray(plansAction.statut, ['valide', 'actif']),
          ),
        );
      if (lignes.length === 0) return;
      const parents = new Set(lignes.flatMap((l) => (l.parentId ? [l.parentId] : [])));
      const candidates = lignes.filter(
        (l) =>
          (l.statut === 'a_venir' || l.statut === 'en_cours') &&
          !l.continue &&
          !parents.has(l.id) &&
          (l.debut === null || l.debut <= finSemaine),
      );
      const suivies = lignes.filter(
        (l) =>
          (l.statut === 'a_venir' || l.statut === 'en_cours' || l.statut === 'bloquee') &&
          !parents.has(l.id) &&
          (l.debut === null || l.debut <= finSemaine),
      );
      if (suivies.length === 0) return;
      const ids = suivies.map((c) => c.id);
      const portees = new Set(
        (
          await tx
            .select({ id: taches.planActionId })
            .from(taches)
            .where(
              and(
                eq(taches.instanceId, currentInstance),
                inArray(
                  taches.planActionId,
                  candidates.map((c) => c.id),
                ),
                isNull(taches.faitAt),
              ),
            )
        ).flatMap((t) => (t.id ? [t.id] : [])),
      );
      const resp = await tx
        .select({
          actionId: planResponsabilites.actionId,
          role: planResponsabilites.role,
          camp: planActeurs.camp,
        })
        .from(planResponsabilites)
        .innerJoin(planActeurs, eq(planActeurs.id, planResponsabilites.acteurId))
        .where(
          and(
            eq(planResponsabilites.instanceId, currentInstance),
            inArray(planResponsabilites.actionId, ids),
          ),
        );
      const tenue = (id: string) =>
        tenueDe(resp.filter((r) => r.actionId === id).map((r) => ({ role: r.role, camp: r.camp })));
      for (const c of candidates) {
        if (portees.has(c.id) || tenue(c.id) !== 'mene') continue;
        out.push({
          actionId: c.id,
          mandat: instance.slug,
          mandatNom: instance.nom,
          ref: c.ref,
          titre: c.titre,
          chantier: c.chantier,
          priorite: prioriteDe(c.priorite),
          fin: c.fin,
          retard: c.fin !== null && c.fin < lundi,
          minutes: DUREE_TACHE_DEFAUT,
        });
      }
      const pilotees = suivies.filter((l) => tenue(l.id) === 'pilote');
      const planIds = [...new Set(lignes.map((l) => l.planId))];
      const reculs = [];
      // Une mission déjà ouverte sur un indicateur (lot 3b) : pas de nouvelle tâche tant qu'elle n'est pas close.
      const enMission = await indicateursEnMission(tx);
      for (const planId of planIds)
        for (const ind of await indicateursDuPlan(tx, planId, aujourdhui))
          if (ind.favorable === false && !enMission.has(ind.id))
            reculs.push({ id: ind.id, libelle: ind.libelle });
      if (pilotees.length > 0 || reculs.length > 0)
        pilotages.push({
          mandat: instance.slug,
          mandatNom: instance.nom,
          actions: pilotees.map((l) => ({
            ref: l.ref,
            titre: l.titre,
            retard: l.fin !== null && l.fin < lundi,
          })),
          indicateurs: reculs,
        });
    });
  }
  return { actions: out, pilotages };
}

async function calculer(
  db: Executor,
  propre: Instance,
  deps: CockpitDeps,
  lundi: string,
  maintenant: Date,
): Promise<{ proposition: PropositionSemaine; agenda: SemaineDuCockpit['agenda'] }> {
  const liste = await perimetre(db, propre);
  const mandats = mandatsDe(liste);
  const objectif = objectifEffectif(propre.config.objectif);
  const jours = joursOuvres(lundi);
  const { agenda } = await lectureLocale(db, propre, lundi);
  const lecture = await rendezVous(
    propre,
    agenda,
    deps,
    zoned(lundi, '00:00', FUSEAU),
    zoned(decaler(lundi, 7), '00:00', FUSEAU),
    deps.fetch ? { fetch: deps.fetch } : {},
  );
  const planifiables = [];
  for (const jour of jours) {
    const ligne = await lireJour(db, propre, jour);
    const presence = mandatDuJour(
      lecture.rdv,
      mandats.map((m) => ({ slug: m.slug, nomAgenda: m.nomAgenda ?? m.nom })),
      jour,
    );
    // Les rendez-vous qui prennent du temps : ni les journées entières, ni les invitations « P - »
    // (une présence chez un mandat n'occupe pas de créneau précis), ni les créneaux réservés.
    const prenom = prenomDuPilote(deps);
    const rdv = lecture.rdv.filter(
      (e) => !/^\s*P\s*-/i.test(e.titre) && classerEvenement(e, prenom).genre === 'rdv',
    );
    const espace = espaceDuJour(ligne?.mandatChoisi ?? null, presence, mandats, propre);
    planifiables.push({
      jour,
      espace,
      espaceNom: mandats.find((m) => m.slug === espace)?.nom ?? propre.nom,
      capaciteMinutes: estJourOff(lecture.rdv, jour, prenom)
        ? 0
        : capaciteDuJour(jour, objectif.heures, rdv),
    });
  }
  const { actions, pilotages } = await travailDuPerimetre(
    db,
    liste,
    lundi,
    jourDe(maintenant, FUSEAU),
  );
  return {
    proposition: proposerSemaine({
      lundi,
      monActivite: propre.slug,
      jours: planifiables,
      actions,
      pilotages,
      maintenant,
    }),
    agenda: lecture.etat,
  };
}

async function lireSemaine(db: Executor, propre: Instance, lundi: string) {
  return withInstance(db, propre.id, async (tx) => {
    const [l] = await tx
      .select()
      .from(cockpitSemaines)
      .where(and(eq(cockpitSemaines.instanceId, propre.id), eq(cockpitSemaines.lundi, lundi)));
    return l ?? null;
  });
}

async function ecrireProposition(
  db: Executor,
  propre: Instance,
  lundi: string,
  proposition: PropositionSemaine,
) {
  return withInstance(db, propre.id, async (tx) => {
    await tx
      .insert(cockpitSemaines)
      .values({ instanceId: propre.id, lundi, proposition })
      .onConflictDoUpdate({
        target: [cockpitSemaines.instanceId, cockpitSemaines.lundi],
        set: { proposition, updatedAt: new Date() },
      });
  });
}

const vue = (
  lundi: string,
  proposition: PropositionSemaine,
  agenda: SemaineDuCockpit['agenda'],
  valideeLe: Date | null,
): SemaineDuCockpit => ({
  lundi,
  statut: valideeLe ? 'validee' : 'proposee',
  proposition,
  agenda,
  valideeLe: valideeLe?.toISOString() ?? null,
});

// La semaine à planifier : la validée telle quelle, sinon la proposition enregistrée, sinon une
// proposition calculée et enregistrée (sauf agenda en erreur : on l'affiche sans la garder).
// `recalculer` refait la proposition tant que la semaine n'est pas validée.
export async function semaineDuCockpit(
  db: Executor,
  propre: Instance,
  deps: CockpitDeps,
  lundi: string,
  maintenant: Date,
  recalculer = false,
): Promise<SemaineDuCockpit> {
  const ligne = await lireSemaine(db, propre, lundi);
  if (ligne?.valideeLe) return vue(lundi, ligne.proposition, 'ok', ligne.valideeLe);
  if (ligne && !recalculer) return vue(lundi, ligne.proposition, 'ok', null);
  const { proposition, agenda } = await calculer(db, propre, deps, lundi, maintenant);
  if (agenda !== 'erreur') await ecrireProposition(db, propre, lundi, proposition);
  return vue(lundi, proposition, agenda, null);
}

// Valide la semaine : chaque tâche placée devient une tâche interne du mandat, liée à son action et
// échue le jour choisi. `choix` donne le jour final de chaque tâche (null = laissée de côté) et sa
// durée si le pilote l'a changée ; il peut différer de la proposition. Rejouable : une action qui a déjà sa tâche ouverte n'en reçoit pas
// une seconde.
export async function validerSemaine(
  db: Executor,
  propre: Instance,
  lundi: string,
  choix: { id: string; jour: string | null; minutes?: number | undefined }[],
  maintenant: Date,
): Promise<SemaineDuCockpit> {
  const ligne = await lireSemaine(db, propre, lundi);
  if (!ligne) throw new CockpitRefuse("Cette semaine n'a pas de proposition à valider");
  if (ligne.valideeLe) throw new CockpitRefuse('Cette semaine est déjà validée');
  const jours = new Set(joursOuvres(lundi));
  const parId = new Map(ligne.proposition.taches.map((t) => [t.id, t]));
  for (const c of choix) {
    if (!parId.has(c.id)) throw new CockpitRefuse('Tâche inconnue dans cette proposition');
    if (c.jour !== null && !jours.has(c.jour))
      throw new CockpitRefuse('Un jour de la tâche est hors de la semaine');
  }
  const jourChoisi = new Map(choix.map((c) => [c.id, c.jour]));
  const dureeChoisie = new Map(
    choix.flatMap((c) => (c.minutes ? [[c.id, c.minutes] as const] : [])),
  );
  const placees = [];
  for (const t of ligne.proposition.taches) {
    const jour = jourChoisi.has(t.id) ? (jourChoisi.get(t.id) ?? null) : t.jour;
    const minutes = dureeChoisie.get(t.id) ?? t.minutes;
    const instance = jour ? await getInstanceBySlug(db, t.mandat) : null;
    let tacheId = t.tacheId;
    if (jour && instance && !tacheId) {
      const echeance = zoned(jour, HEURE_ECHEANCE, FUSEAU).toISOString();
      tacheId = t.actionId
        ? await tacheDeAction(db, instance, t.actionId, {
            titre: t.titre,
            echeance,
            dureeMinutes: minutes,
            ref: t.ref,
          })
        : await tacheDePilotage(db, instance, {
            titre: t.titre,
            echeance,
            dureeMinutes: minutes,
            ...(t.indicateurId ? { indicateurId: t.indicateurId } : {}),
          });
    }
    placees.push({ ...t, jour, minutes, ...(tacheId ? { tacheId } : {}) });
  }
  const proposition = { ...ligne.proposition, taches: placees };
  const valideeLe = maintenant;
  await withInstance(db, propre.id, (tx) =>
    tx
      .update(cockpitSemaines)
      .set({ proposition, valideeLe, updatedAt: new Date() })
      .where(and(eq(cockpitSemaines.instanceId, propre.id), eq(cockpitSemaines.lundi, lundi))),
  );
  return vue(lundi, proposition, 'ok', valideeLe);
}

// Une tâche de pilotage ou de mission n'est liée à aucune action : cocher le point de pilotage ne
// fait pas avancer une action que l'équipe du client tient. Rejouable : une tâche ouverte de même
// titre est reprise.
async function tacheDePilotage(
  db: Executor,
  instance: Instance,
  t: { titre: string; echeance: string; dureeMinutes: number; indicateurId?: string },
): Promise<string> {
  return withInstance(db, instance.id, async (tx) => {
    const [existante] = await tx
      .select({ id: taches.id })
      .from(taches)
      .where(
        and(
          eq(taches.instanceId, currentInstance),
          eq(taches.titre, t.titre),
          eq(taches.interne, true),
          isNull(taches.planActionId),
          isNull(taches.faitAt),
        ),
      );
    if (existante) {
      if (t.indicateurId)
        await tx
          .update(taches)
          .set({ missionIndicateurId: t.indicateurId })
          .where(and(eq(taches.instanceId, currentInstance), eq(taches.id, existante.id)));
      return existante.id;
    }
    const [ligne] = await tx
      .insert(taches)
      .values({
        instanceId: currentInstance,
        titre: t.titre,
        canal: 'tache',
        type: 'tache',
        echeance: new Date(t.echeance),
        dureeMinutes: t.dureeMinutes,
        interne: true,
        // Une tâche de mission porte l'indicateur : le cockpit y met le bouton « Confier ».
        ...(t.indicateurId ? { missionIndicateurId: t.indicateurId } : {}),
      })
      .returning({ id: taches.id });
    if (!ligne) throw new Error('Tâche non créée');
    return ligne.id;
  });
}

async function tacheDeAction(
  db: Executor,
  instance: Instance,
  actionId: string,
  t: { titre: string; echeance: string; dureeMinutes: number; ref: string },
): Promise<string> {
  const existante = await withInstance(db, instance.id, async (tx) => {
    const [l] = await tx
      .select({ id: taches.id })
      .from(taches)
      .where(
        and(
          eq(taches.instanceId, currentInstance),
          eq(taches.planActionId, actionId),
          isNull(taches.faitAt),
        ),
      );
    return l?.id;
  });
  if (existante) return existante;
  const creee = await creerTacheLiee(db, instance, actionId, {
    titre: `${t.ref} · ${t.titre}`,
    echeance: t.echeance,
    dureeMinutes: t.dureeMinutes,
  });
  return creee.id;
}

// Le vendredi, avant la première ouverture : la proposition de la semaine suivante est prête.
// Ne fait rien hors vendredi, avant 7 h 45, ou quand la semaine a déjà une proposition.
export async function preparerSemaineDuVendredi(
  db: Database,
  deps: CockpitDeps,
  maintenant: Date,
  signaler: (erreur: unknown, slug: string) => void = () => undefined,
): Promise<number> {
  const jour = jourDe(maintenant, FUSEAU);
  if (new Date(`${jour}T12:00:00Z`).getUTCDay() !== 5) return 0;
  if (maintenant < zoned(jour, HEURE_PREPARATION, FUSEAU)) return 0;
  const lundi = lundiProchain(jour);
  let prepares = 0;
  for (const propre of (await listInstances(db)).filter((i) => i.type === 'propre')) {
    try {
      if (await lireSemaine(db, propre, lundi)) continue;
      const r = await semaineDuCockpit(db, propre, deps, lundi, maintenant);
      if (r.agenda !== 'erreur') prepares += 1;
    } catch (erreur) {
      signaler(erreur, propre.slug);
    }
  }
  return prepares;
}

// Le lundi de la semaine où tombe `jour` (un week-end renvoie le lundi qui vient).
const lundiDe = (jour: string) => {
  const w = new Date(`${jour}T12:00:00Z`).getUTCDay();
  return w === 0 || w === 6 ? lundiProchain(jour) : decaler(jour, 1 - w);
};

// La semaine que le cockpit doit rappeler de valider : celle en cours, puis la suivante, si une
// proposition existe et n'est pas validée. Rien à rappeler le week-end pour la semaine en cours.
export async function semaineAValider(
  db: Executor,
  propre: Instance,
  jour: string,
): Promise<string | null> {
  const candidats = [lundiDe(jour), lundiProchain(jour)];
  for (const lundi of [...new Set(candidats)]) {
    const ligne = await lireSemaine(db, propre, lundi);
    if (ligne && !ligne.valideeLe) return lundi;
  }
  return null;
}
