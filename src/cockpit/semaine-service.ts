// La semaine du cockpit : les tâches ouvertes de tous les espaces, lues en direct, et les actions des
// plans que l'OS propose d'y ajouter. Marc valide, et seulement alors les dates et les tâches s'écrivent.
import { and, eq, inArray, isNotNull, isNull, like } from 'drizzle-orm';
import { zoned } from '../connecteurs/google/creneaux.js';
import { taches } from '../crm/schema.js';
import type { Database, Executor } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { listInstances, perimetre } from '../instances/service.js';
import { agendaDuPilote } from './agenda-pilote.js';
import { classerEvenement, estJourOff, HORIZON_JOURS, prochainJourTravaille } from './agenda.js';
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
import { classerTache } from './programme.js';
import { cockpitSemaines } from './schema.js';
import { DUREE_RELECTURE, ficheDe, type TacheCandidate } from './selection.js';
import {
  DUREE_TACHE_DEFAUT,
  joursOuvres,
  libreDuJour,
  lundiDe,
  lundiProchain,
  placePourLesPlans,
  placerTaches,
  prioriteDe,
  proposerSemaine,
  type ActionAPlanifier,
  type PilotageAPlanifier,
  type PropositionSemaine,
  type TacheProposee,
  TITRE_POINT,
} from './semaine.js';
import {
  changerTaches,
  CockpitRefuse,
  echeanceLe,
  espaceDuJour,
  lectureLocale,
  mandatsDe,
  prenomDuPilote,
  rendreDates,
  travailDuPerimetre,
  type CockpitDeps,
  type DateDAvant,
} from './service.js';

const FUSEAU = 'Europe/Paris';
const HEURE_ECHEANCE = '12:00';
const HEURE_PREPARATION = '07:45';

export type JourDeSemaine = {
  jour: string;
  // L'espace du jour : un mandat où le pilote est présent, sinon Mon activité.
  espace: string;
  espaceNom: string;
  off: boolean;
  passe: boolean;
  libreMinutes: number;
  rdv: { titre: string; debut: string; lien: string }[];
  // Les mails à écrire ou à relire, une fois par personne : ils ne se déplacent pas un par un.
  mails: { n: number; minutes: number };
};
export type TacheDeSemaine = {
  // Celui de la tâche ; d'une action de plan tant que sa tâche n'existe pas.
  id: string;
  espace: string;
  nom: string;
  titre: string;
  minutes: number;
  // null : pas cette semaine.
  jour: string | null;
  // Sa date actuelle, quand elle s'affiche un autre jour.
  prevue?: string;
  // Heure fixée par le pilote : elle ne se déplace pas toute seule.
  heure?: string;
  retard: boolean;
  fiche?: string;
  plan?: Pick<TacheProposee, 'actionId' | 'genre' | 'ref' | 'fin'>;
};
export type SemaineDuCockpit = {
  lundi: string;
  statut: 'proposee' | 'validee';
  agenda: 'ok' | 'non_configure' | 'erreur';
  valideeLe: string | null;
  jours: JourDeSemaine[];
  taches: TacheDeSemaine[];
};
type DeCote = NonNullable<PropositionSemaine['deCote']>;
type Choix = { id: string; jour: string | null; minutes?: number | undefined };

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
export async function travailDesPlans(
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
      // Encore ouverts et datés, un point ou une mission ne se proposent pas une seconde fois. Seul un
      // point prévu avant la semaine lue peut encore se tenir à temps : celui d'après se propose.
      const datees = await tx
        .select({
          titre: taches.titre,
          indicateurId: taches.missionIndicateurId,
          echeance: taches.echeance,
        })
        .from(taches)
        .where(
          and(
            eq(taches.instanceId, currentInstance),
            eq(taches.interne, true),
            isNull(taches.planActionId),
            isNull(taches.faitAt),
            isNotNull(taches.echeance),
          ),
        );
      const missionsPrevues = new Set(datees.map((t) => t.indicateurId));
      const pointPrevu = datees.some(({ titre, echeance }) => {
        const jour = echeance && jourDe(echeance, FUSEAU);
        return titre.startsWith(TITRE_POINT) && jour && (jour < aujourdhui || jour >= lundi);
      });
      const pilotees = pointPrevu ? [] : suivies.filter((l) => tenue(l.id) === 'pilote');
      const planIds = [...new Set(lignes.map((l) => l.planId))];
      const reculs = [];
      // Une mission déjà ouverte sur un indicateur (lot 3b) : pas de nouvelle tâche tant qu'elle n'est pas close.
      const enMission = await indicateursEnMission(tx);
      for (const planId of planIds)
        for (const ind of await indicateursDuPlan(tx, planId, aujourdhui))
          if (ind.favorable === false && !enMission.has(ind.id) && !missionsPrevues.has(ind.id))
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

const parJour = (a: { jour: string }, b: { jour: string }) => (a.jour < b.jour ? -1 : 1);
const estMailGroupe = (t: TacheCandidate, fixe: boolean) =>
  t.type === 'email' && !t.mission && !fixe;

// Tout ce que la semaine montre. Avant la validation, l'OS replace ce qui ne tient pas et propose les
// actions des plans ; ensuite, chaque tâche est à sa date.
async function lire(
  db: Executor,
  propre: Instance,
  deps: CockpitDeps,
  demande: string | undefined,
  maintenant: Date,
) {
  const aujourdhui = jourDe(maintenant, FUSEAU);
  const liste = await perimetre(db, propre);
  const mandats = mandatsDe(liste);
  const { heures } = objectifEffectif(propre.config.objectif);
  const { agenda } = await lectureLocale(db, propre, aujourdhui);
  // Assez loin pour trouver le prochain jour travaillé, et jusqu'au bout de la semaine demandée.
  const fins = [decaler(aujourdhui, HORIZON_JOURS), ...(demande ? [decaler(demande, 7)] : [])];
  const debuts = [aujourdhui, ...(demande ? [demande] : [])];
  const lecture = await agendaDuPilote(
    db,
    propre,
    liste,
    agenda,
    deps,
    zoned(debuts.sort()[0] ?? aujourdhui, '00:00', FUSEAU),
    zoned(fins.sort().at(-1) ?? aujourdhui, '00:00', FUSEAU),
  );
  const prenom = prenomDuPilote(deps);
  const suivant = (jour: string) => prochainJourTravaille(jour, lecture.rdv, prenom);
  const lundi = demande ?? lundiDe(suivant(aujourdhui));
  const vendredi = decaler(lundi, 4);
  // Ce qui est en retard se fait au plus tôt ce jour-là : aujourd'hui, sauf congé ou week-end.
  const premier = suivant(decaler(aujourdhui, -1));

  const ligne = await lireSemaine(db, propre, lundi);
  const proposee = !ligne?.valideeLe;

  // Ni les journées entières, ni les invitations « P - » (une présence chez un mandat n'occupe pas de
  // créneau précis), ni les créneaux réservés ne prennent du temps.
  const rdv = lecture.rdv.filter((e) => classerEvenement(e, prenom).genre === 'rdv');
  const jours: JourDeSemaine[] = [];
  for (const jour of joursOuvres(lundi)) {
    const presence = mandatDuJour(
      lecture.rdv,
      mandats.map((m) => ({ slug: m.slug, nomAgenda: m.nomAgenda ?? m.nom })),
      jour,
    );
    const choisi = (await lireJour(db, propre, jour))?.mandatChoisi ?? null;
    const espace = espaceDuJour(choisi, presence, mandats, propre);
    const off = estJourOff(lecture.rdv, jour, prenom);
    const passe = jour < aujourdhui;
    const [debut, fin] = [jour, decaler(jour, 1)].map((j) => zoned(j, '00:00', FUSEAU));
    jours.push({
      jour,
      espace,
      espaceNom: mandats.find((m) => m.slug === espace)?.nom ?? propre.nom,
      off,
      passe,
      libreMinutes: off || passe ? 0 : libreDuJour(jour, heures, rdv, maintenant),
      rdv: rdv
        .filter((e) => debut && fin && e.fin > debut && e.debut < fin)
        .map((e) => ({
          titre: e.titre,
          debut: e.debut.toISOString(),
          lien: `#/${lecture.espaces.get(e.id) ?? propre.slug}/fiche/rdv/${encodeURIComponent(e.id)}`,
        })),
      mails: { n: 0, minutes: 0 },
    });
  }
  const leJour = new Map(jours.map((j) => [j.jour, j]));

  const travail = await travailDuPerimetre(db, liste, decaler(lundi, 6));
  const mails = new Map<string, Map<string, number>>();
  const ordinaires: { t: TacheCandidate; echeance: Date; jour: string; prevue: string }[] = [];
  const minutesDe = (t: TacheCandidate) => classerTache(t).minutes;
  const estFixe = (t: TacheCandidate, prevue: string) => t.avecHeure && prevue >= aujourdhui;
  for (const t of travail.taches) {
    // L'agenda porte déjà les réunions et les déjeuners.
    if (!t.echeance || t.type === 'reunion' || t.type === 'dejeuner') continue;
    const prevue = jourDe(t.echeance, FUSEAU);
    const reel = prevue < premier ? premier : prevue;
    if (lundiDe(reel) !== lundi) continue;
    // Une date de week-end se traite au plus tard le vendredi.
    const jour = reel > vendredi ? vendredi : reel;
    if (!estMailGroupe(t, estFixe(t, prevue))) {
      ordinaires.push({ t, echeance: t.echeance, jour, prevue });
      continue;
    }
    // Préparé par Claude ou dans une campagne, un mail ne demande qu'une relecture.
    const relu = t.relance !== null || t.campagneId !== null;
    // Un congé ne demande rien : ses mails attendent le jour ouvert suivant.
    const ouvert = jours.find((j) => j.jour >= jour && !j.off)?.jour ?? jour;
    const duJour = mails.get(ouvert) ?? new Map<string, number>();
    const cle = `${t.slug}:${t.personneId ?? t.id}`;
    duJour.set(cle, Math.max(duJour.get(cle) ?? 0, relu ? DUREE_RELECTURE : minutesDe(t)));
    mails.set(ouvert, duJour);
  }
  for (const [jour, l] of mails) {
    const j = leJour.get(jour);
    if (j) j.mails = { n: l.size, minutes: [...l.values()].reduce((a, b) => a + b, 0) };
  }

  const places = proposee
    ? placerTaches({
        jours: jours.map((j) => ({
          jour: j.jour,
          ouvert: !j.off && !j.passe,
          libre: j.libreMinutes - j.mails.minutes,
        })),
        taches: ordinaires.map(({ t, echeance, jour, prevue }) => ({
          id: t.id,
          jour,
          echeance,
          minutes: minutesDe(t),
          fixe: estFixe(t, prevue),
        })),
      })
    : new Map<string, string>();
  const nomDe = (slug: string) => liste.find((i) => i.slug === slug)?.nom ?? slug;
  const presenter = (t: TacheCandidate): TacheDeSemaine => {
    const fiche = ficheDe(t);
    return {
      id: t.id,
      espace: t.slug,
      nom: nomDe(t.slug),
      titre: t.titre,
      minutes: minutesDe(t),
      jour: null,
      retard: false,
      ...(fiche ? { fiche } : {}),
    };
  };
  const vues = ordinaires
    .map(({ t, echeance, jour: effectif, prevue }) => {
      const jour = places.get(t.id) ?? effectif;
      return {
        ...presenter(t),
        jour,
        ...(jour === prevue ? {} : { prevue }),
        ...(estFixe(t, prevue) ? { heure: echeance.toISOString() } : {}),
        retard: prevue < aujourdhui,
      };
    })
    .sort(parJour);

  const { actions, pilotages } = await travailDesPlans(db, liste, lundi, aujourdhui);
  const occupe = (j: JourDeSemaine) =>
    vues.reduce((n, t) => n + (t.jour === j.jour ? t.minutes : 0), j.mails.minutes);
  const proposition = proposerSemaine({
    lundi,
    monActivite: propre.slug,
    jours: jours.map((j) => ({
      jour: j.jour,
      espace: j.espace,
      espaceNom: j.espaceNom,
      capaciteMinutes: placePourLesPlans(j.libreMinutes, occupe(j)),
    })),
    actions,
    pilotages,
    maintenant,
  });
  // Validée, la semaine ne garde des plans que ce que le pilote y a laissé de côté.
  const laissees = new Set(
    ligne?.valideeLe ? ligne.proposition.taches.filter((t) => !t.tacheId).map((t) => t.id) : [],
  );
  const desPlans = proposition.taches
    .filter((t) => proposee || laissees.has(t.id))
    .map((t): TacheDeSemaine => ({
      id: t.id,
      espace: t.mandat,
      nom: t.mandatNom,
      titre: t.titre,
      minutes: t.minutes,
      jour: proposee ? t.jour : null,
      retard: t.retard,
      plan: {
        actionId: t.actionId,
        ref: t.ref,
        fin: t.fin,
        ...(t.genre ? { genre: t.genre } : {}),
      },
    }));
  const deCote = proposee ? [] : await sansDate(db, liste, ligne.proposition.deCote ?? []);
  const semaine: SemaineDuCockpit = {
    lundi,
    statut: proposee ? 'proposee' : 'validee',
    agenda: lecture.etat,
    valideeLe: ligne?.valideeLe?.toISOString() ?? null,
    jours,
    taches: [...vues, ...desPlans, ...deCote.map(presenter)],
  };
  const parId = new Map([...ordinaires.map((o) => o.t), ...deCote].map((t) => [t.id, t]));
  return { semaine, liste, proposition, ligne, ordinaires: parId };
}
type Lecture = Awaited<ReturnType<typeof lire>>;

// Les tâches encore ouvertes et sans date parmi celles que le pilote a mises de côté.
async function sansDate(
  db: Executor,
  liste: Instance[],
  visees: DeCote,
): Promise<TacheCandidate[]> {
  const out: TacheCandidate[] = [];
  for (const { slug, id: instanceId } of liste) {
    const ids = visees.filter((v) => v.slug === slug).map((v) => v.id);
    if (ids.length === 0) continue;
    const lignes = await withInstance(db, instanceId, (tx) =>
      tx
        .select()
        .from(taches)
        .where(
          and(
            eq(taches.instanceId, currentInstance),
            inArray(taches.id, ids),
            isNull(taches.faitAt),
            isNull(taches.echeance),
          ),
        ),
    );
    out.push(
      ...lignes.map((t): TacheCandidate => ({
        ...t,
        slug,
        creeeLe: t.createdAt,
        personneId: t.contactId,
        campagneId: null,
        devisId: null,
        relance: null,
      })),
    );
  }
  return out;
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

async function ecrireSemaine(
  db: Executor,
  propre: Instance,
  lundi: string,
  valeurs: { proposition: PropositionSemaine; valideeLe?: Date },
) {
  return withInstance(db, propre.id, async (tx) => {
    await tx
      .insert(cockpitSemaines)
      .values({ instanceId: propre.id, lundi, ...valeurs })
      .onConflictDoUpdate({
        target: [cockpitSemaines.instanceId, cockpitSemaines.lundi],
        set: { ...valeurs, updatedAt: new Date() },
      });
  });
}

// `lundi` absent : la semaine du prochain jour travaillé.
export const semaineDuCockpit = async (
  db: Executor,
  propre: Instance,
  deps: CockpitDeps,
  lundi: string | undefined,
  maintenant: Date,
): Promise<SemaineDuCockpit> => (await lire(db, propre, deps, lundi, maintenant)).semaine;

// Ce que les choix du pilote écrivent. Une tâche cochée ailleurs entre-temps n'est plus là : son
// choix tombe. Une date inchangée ne s'écrit pas. Tout se vérifie avant la première écriture.
function changements({ semaine, proposition, ordinaires }: Lecture, choix: Choix[]) {
  const ouverts = new Set(semaine.jours.filter((j) => !j.off && !j.passe).map((j) => j.jour));
  const vues = new Map(semaine.taches.map((t) => [t.id, t]));
  const actions = new Map(proposition.taches.map((t) => [t.id, t]));
  const aCreer: { action: TacheProposee; jour: string; minutes: number }[] = [];
  const lot: {
    tache: TacheCandidate;
    patch: { echeance?: string | null; dureeMinutes?: number };
  }[] = [];
  for (const { id, jour, minutes } of choix) {
    const vue = vues.get(id);
    if (!vue) continue;
    const tache = ordinaires.get(id);
    const actuel = tache?.echeance ? jourDe(tache.echeance, FUSEAU) : null;
    const ferme = jour !== null && !ouverts.has(jour);
    // Restée où l'écran la montrait, une tâche garde sa date si elle tombe un jour de congé, ou si le
    // pilote en a fixé l'heure (un samedi se lit au vendredi).
    const inchange = jour === actuel || (jour === vue.jour && (ferme || vue.heure !== undefined));
    if (ferme && !inchange)
      throw new CockpitRefuse(
        `« ${vue.titre} » : ce jour est passé, en congé ou hors de la semaine. Choisissez-en un autre`,
      );
    const action = actions.get(id);
    if (tache) {
      const patch = {
        ...(inchange ? {} : { echeance: jour === null ? null : echeanceLe(jour, tache) }),
        ...(minutes === undefined ? {} : { dureeMinutes: minutes }),
      };
      if (Object.keys(patch).length > 0) lot.push({ tache, patch });
    } else if (action && jour !== null)
      aCreer.push({ action, jour, minutes: minutes ?? action.minutes });
  }
  return { aCreer, lot };
}

async function ecrire(
  db: Database,
  propre: Instance,
  deps: CockpitDeps,
  { liste }: Lecture,
  { aCreer, lot }: ReturnType<typeof changements>,
): Promise<Map<string, { tacheId: string; jour: string; minutes: number }>> {
  const creees = new Map<string, { tacheId: string; jour: string; minutes: number }>();
  for (const { action, jour, minutes } of aCreer) {
    const instance = liste.find((i) => i.slug === action.mandat);
    if (!instance) continue;
    const t = {
      titre: action.titre,
      echeance: zoned(jour, HEURE_ECHEANCE, FUSEAU).toISOString(),
      dureeMinutes: minutes,
    };
    const tacheId = action.actionId
      ? await tacheDeAction(db, instance, action.actionId, { ...t, ref: action.ref })
      : await tacheDePilotage(db, instance, {
          ...t,
          ...(action.indicateurId ? { indicateurId: action.indicateurId } : {}),
        });
    creees.set(action.id, { tacheId, jour, minutes });
  }
  await changerTaches(
    db,
    propre,
    deps,
    lot.map(({ tache: { slug, id }, patch }) => ({ slug, id, patch })),
  );
  return creees;
}
const misesDeCote = (lot: ReturnType<typeof changements>['lot']) =>
  lot.flatMap(({ tache: { slug, id }, patch }) => (patch.echeance === null ? [{ slug, id }] : []));

// Valide la semaine : les dates choisies s'écrivent, et chaque action placée devient une tâche
// interne de son mandat. Rejouable : une action qui a déjà sa tâche ouverte n'en reçoit pas une seconde.
export async function validerSemaine(
  db: Database,
  propre: Instance,
  deps: CockpitDeps,
  lundi: string,
  choix: Choix[],
  maintenant: Date,
): Promise<SemaineDuCockpit> {
  const lecture = await lire(db, propre, deps, lundi, maintenant);
  if (lecture.ligne?.valideeLe) throw new CockpitRefuse('Cette semaine est déjà validée');
  const aFaire = changements(lecture, choix);
  const creees = await ecrire(db, propre, deps, lecture, aFaire);
  await ecrireSemaine(db, propre, lundi, {
    proposition: {
      ...lecture.proposition,
      taches: lecture.proposition.taches.map((t) => ({
        ...t,
        jour: null,
        ...(creees.get(t.id) ?? {}),
      })),
      deCote: misesDeCote(aFaire.lot),
    },
    valideeLe: maintenant,
  });
  return semaineDuCockpit(db, propre, deps, lundi, maintenant);
}

// Un changement dans la semaine validée : `avant` rend sa date à la tâche si le pilote annule.
export async function changerSemaine(
  db: Database,
  propre: Instance,
  deps: CockpitDeps,
  c: { lundi: string; id: string; jour?: string | null | undefined; minutes?: number | undefined },
  maintenant: Date,
): Promise<{ semaine: SemaineDuCockpit; avant: DateDAvant[] }> {
  const lecture = await lire(db, propre, deps, c.lundi, maintenant);
  const { ligne, ordinaires, semaine } = lecture;
  if (!ligne?.valideeLe) throw new CockpitRefuse('Cette semaine n’est pas encore validée');
  const vue = semaine.taches.find((t) => t.id === c.id);
  if (!vue) throw new CockpitRefuse('Cette tâche n’est plus à faire');
  const echeance = ordinaires.get(c.id)?.echeance;
  const actuel = echeance ? jourDe(echeance, FUSEAU) : null;
  const aFaire = changements(lecture, [
    { id: c.id, jour: c.jour === undefined ? actuel : c.jour, minutes: c.minutes },
  ]);
  const creees = await ecrire(db, propre, deps, lecture, aFaire);
  const { proposition } = ligne;
  await ecrireSemaine(db, propre, c.lundi, {
    proposition: {
      ...proposition,
      taches: proposition.taches.map((t) => ({ ...t, ...(creees.get(t.id) ?? {}) })),
      // Remise dans la semaine, une tâche a de nouveau une date : la lecture ne la compte plus ici.
      deCote: [
        ...new Map(
          [...(proposition.deCote ?? []), ...misesDeCote(aFaire.lot)].map((t) => [t.id, t]),
        ).values(),
      ],
    },
  });
  return {
    semaine: await semaineDuCockpit(db, propre, deps, c.lundi, maintenant),
    avant: aFaire.lot.flatMap(({ tache: t, patch }) =>
      patch.echeance === undefined
        ? []
        : [
            {
              slug: t.slug,
              id: t.id,
              echeance: t.echeance?.toISOString() ?? null,
              choisie: t.echeanceChoisie,
            },
          ],
    ),
  };
}

export async function annulerSemaine(
  db: Database,
  propre: Instance,
  deps: CockpitDeps,
  { lundi, taches: avant }: { lundi: string; taches: DateDAvant[] },
  maintenant: Date,
): Promise<SemaineDuCockpit> {
  await rendreDates(db, propre, deps, avant);
  return semaineDuCockpit(db, propre, deps, lundi, maintenant);
}

// Une tâche de pilotage ou de mission n'est liée à aucune action : cocher le point de pilotage ne
// fait pas avancer une action que l'équipe du client tient. Mise de côté, donc sans date, elle est
// reprise au jour choisi plutôt que doublée.
async function tacheDePilotage(
  db: Executor,
  instance: Instance,
  t: { titre: string; echeance: string; dureeMinutes: number; indicateurId?: string },
): Promise<string> {
  const valeurs = {
    titre: t.titre,
    echeance: new Date(t.echeance),
    dureeMinutes: t.dureeMinutes,
    // Une tâche de mission porte l'indicateur : le cockpit y met le bouton « Confier ».
    ...(t.indicateurId ? { missionIndicateurId: t.indicateurId } : {}),
  };
  return withInstance(db, instance.id, async (tx) => {
    const [reprise] = await tx
      .select({ id: taches.id })
      .from(taches)
      .where(
        and(
          eq(taches.instanceId, currentInstance),
          t.indicateurId ? eq(taches.titre, t.titre) : like(taches.titre, `${TITRE_POINT}%`),
          eq(taches.interne, true),
          isNull(taches.planActionId),
          isNull(taches.faitAt),
          isNull(taches.echeance),
        ),
      );
    if (reprise) {
      await tx
        .update(taches)
        .set({ ...valeurs, avecHeure: false, updatedAt: new Date() })
        .where(and(eq(taches.instanceId, currentInstance), eq(taches.id, reprise.id)));
      return reprise.id;
    }
    const [ligne] = await tx
      .insert(taches)
      .values({
        ...valeurs,
        instanceId: currentInstance,
        canal: 'tache',
        type: 'tache',
        interne: true,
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
      const { semaine, proposition } = await lire(db, propre, deps, lundi, maintenant);
      // Agenda illisible : la minuterie réessaiera.
      if (semaine.agenda === 'erreur') continue;
      await ecrireSemaine(db, propre, lundi, { proposition });
      prepares += 1;
    } catch (erreur) {
      signaler(erreur, propre.slug);
    }
  }
  return prepares;
}

// La semaine que le cockpit doit rappeler de valider : celle en cours, puis la suivante, si une
// proposition existe et n'est pas validée. Rien à rappeler le week-end pour la semaine en cours.
export async function semaineAValider(
  db: Executor,
  propre: Instance,
  jour: string,
): Promise<string | null> {
  const weekEnd = jour > decaler(lundiDe(jour), 4);
  for (const lundi of [...(weekEnd ? [] : [lundiDe(jour)]), lundiProchain(jour)]) {
    const ligne = await lireSemaine(db, propre, lundi);
    if (ligne && !ligne.valideeLe) return lundi;
  }
  return null;
}
