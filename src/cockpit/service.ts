// Assemblage du cockpit de Mon activité : lit les sources (agenda, tâches et sujets du périmètre,
// publications, objectif, mesures), place le programme du jour et l'enregistre. L'agenda Google
// n'est jamais écrit : seule la lecture des événements (`rendezVous`) y touche.
import { and, eq, gte, isNull, lt, or, sql } from 'drizzle-orm';
import type { GoogleOptions } from '../connecteurs/google/google.js';
import { zoned } from '../connecteurs/google/creneaux.js';
import { connexions } from '../connexions/schema.js';
import type { ConnexionDeps } from '../connexions/service.js';
import { devis } from '../conversion/schema.js';
import { opportunites, taches } from '../crm/schema.js';
import { updateTache } from '../crm/taches.js';
import type { Database, Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import { sujets } from '../inbox/schema.js';
import { aDecider } from '../inbox/service.js';
import { instances, type Instance } from '../instances/schema.js';
import { listInstances, perimetre } from '../instances/service.js';
import { logEvent } from '../journal/service.js';
import { marketingPublications } from '../marketing/schema.js';
import { mailsARepondre } from '../messages/lecture.js';
import { decaler, jourDe } from '../pilotage/realisees.js';
import { prospectionBrouillons, prospectionCampagnes } from '../prospection/schema.js';
import { relancesDeLEspace } from '../routines/relances-cockpit.js';
import { agendaDuPilote } from './agenda-pilote.js';
import { compterEntrees, type AttenteCockpit, type EntreeOuverte } from './attente.js';
import { classerEvenement, estJourOff, HORIZON_JOURS, prochainJourTravaille } from './agenda.js';
import { ecrireJour, lireJour, type JourCockpit } from './jours.js';
import { affairesRecurrentes, compterEntonnoir, quotaSalesnav, rythmeReel } from './mesures.js';
import {
  calculerRythme,
  fusionnerTauxEstimes,
  mandatsActifs,
  objectifEffectif,
  tauxEffectifs,
  type EtapeObjectif,
  type ObjectifActivite,
  type TauxPropose,
  type Rythme,
  type TauxEffectif,
} from './objectif.js';
import { mandatDuJour, type Presence } from './presence.js';
import { periodesDuTemps, repartirTemps, type TacheDuTemps, type TempsCockpit } from './temps.js';
import { combien, trier } from './anciennes.js';
import { trierCandidats, type Candidat, type TacheCandidate } from './selection.js';
import {
  construireProgramme,
  SEANCES,
  seancesDuJour,
  type CleSeance,
  type Element,
  type EntreesProgramme,
  type Programme,
} from './programme.js';

const FUSEAU = 'Europe/Paris';
const JOUR_MS = 86_400_000;
// Valeur de `mandatChoisi` qui force Mon activité, quel que soit l'agenda.
export const MON_ACTIVITE = 'mon-activite';
export const CLES_SEANCE: CleSeance[] = ['mails', 'salesnav', 'marketing'];
const HEURE_PREPARATION = '07:45';
// Fenêtres de mesure : les taux sur six mois, la part mails / SalesNav sur quatre semaines.
const JOURS_TAUX = 180;
const JOURS_PART = 28;
// Sous cette part du rythme nécessaire, la semaine est en retard : la prospection passe devant.
const SEUIL_RETARD = 0.5;
// Semaine glissante : une semaine calendaire mettrait chaque lundi en retard (0 contact à l'aube).
const JOURS_SEMAINE = 7;

// `prenom` : celui du pilote dans les titres de son agenda (« B - Marc »), propre au déploiement.
export type CockpitDeps = ConnexionDeps & GoogleOptions & { prenom?: string };
export const prenomDuPilote = (deps: CockpitDeps) => deps.prenom ?? 'Marc';

export class CockpitRefuse extends Error {}

export type MandatCockpit = { slug: string; nom: string; nomAgenda: string | null };

export type ElementFait = {
  id: string;
  genre: Candidat['genre'];
  sourceId: string;
  espace: string;
  titre: string;
  faitAt: string;
};

// Ce que l'écran affiche : les cartes possibles, triées, et de quoi calculer le temps disponible.
export type SelectionDuJour = {
  candidats: Candidat[];
  enCours: (Candidat & { depuis: string }) | null;
  // Les plus récents d'abord.
  faits: ElementFait[];
  // Rendez-vous et créneaux réservés du jour, dans l'ordre. Un rendez-vous mène à sa fiche.
  agenda: { titre: string; debut: string; fin: string; reserve: boolean; lien: string | null }[];
  heures: { debut: string; fin: string };
  off: boolean;
  // Jour ouvré vers lequel « reporter » envoie une tâche (jours off sautés).
  reporterAu: string;
  // Espaces où Claude prépare les relances : combien à la fois, et s'il est en train de le faire.
  relances: Record<string, { max: number; preparation: 'demandee' | 'en_cours' | null }>;
};

export type JourDuCockpit = {
  selection: SelectionDuJour;
  attente: AttenteCockpit;
  // Tâches qui se trient en une fois, plutôt qu'une par une dans la liste du jour.
  anciennes: number;
  programme: Programme;
  presence: Presence;
  agenda: 'ok' | 'non_configure' | 'erreur';
  ouJenSuis: {
    rythme: Rythme | null;
    raison?: string;
    reel: Awaited<ReturnType<typeof rythmeReel>>;
    actifs: ReturnType<typeof mandatsActifs>;
    objectifMensuel: number;
    exceptionnelsDuMois: number;
    taux: TauxEffectif[];
    temps: TempsCockpit;
  };
  seancesFaites: CleSeance[];
  mandats: MandatCockpit[];
  // Choix forcé par le pilote (`mon-activite` ou un slug de mandat) ; null = l'agenda décide.
  mandatChoisi: string | null;
};

const ouvre = (jour: string) => {
  const w = new Date(`${jour}T12:00:00Z`).getUTCDay();
  return w >= 1 && w <= 5;
};

export function mandatsDe(liste: Instance[]): MandatCockpit[] {
  return liste
    .filter((i) => i.type === 'mandat')
    .map((i) => ({ slug: i.slug, nom: i.nom, nomAgenda: i.config.agenda?.nom ?? null }));
}

// Espace du jour : le choix du pilote d'abord (un mandat qui a quitté le périmètre est ignoré),
// sinon la présence lue dans l'agenda, sinon Mon activité.
export function espaceDuJour(
  choisi: string | null,
  presence: Presence,
  mandats: MandatCockpit[],
  propre: Instance,
): string {
  if (choisi === MON_ACTIVITE) return propre.slug;
  if (choisi && mandats.some((m) => m.slug === choisi)) return choisi;
  return presence.slug ?? propre.slug;
}

// Un mail de campagne rédigé, que le pilote n'a pas encore relu.
const mailARelire = sql`${prospectionCampagnes.id} = ${prospectionBrouillons.campagneId}
    and ${prospectionBrouillons.etat} in ('pret', 'a_verifier')
    and ${prospectionCampagnes.statut} = 'relecture'`;

// La campagne en relecture qui porte le mail de la tâche ; la plus récente s'il y en a deux.
const campagneARelire = sql<string | null>`(
  select ${prospectionBrouillons.campagneId}
  from ${prospectionBrouillons}
  join ${prospectionCampagnes} on ${mailARelire}
  where ${prospectionBrouillons.tacheId} = ${taches.id}
  order by ${prospectionBrouillons.createdAt} desc
  limit 1
)`;

// Le devis que le pilote est en train d'écrire pour l'affaire de la tâche.
const devisEnBrouillon = sql<string | null>`(
  select ${devis.id}
  from ${devis}
  where ${devis.opportuniteId} = ${taches.opportuniteId}
    and ${devis.instanceId} = ${currentInstance}
    and ${devis.statut} = 'brouillon'
  order by ${devis.createdAt} desc
  limit 1
)`;

// Tâches ouvertes échues au plus tard ce jour (comme le Brief) et sujets à traiter de chaque espace
// du périmètre. Chaque espace est lu dans son propre contexte d'instance (isolation par RLS).
export async function travailDuPerimetre(db: Executor, liste: Instance[], jour: string) {
  const debutJour = zoned(jour, '00:00', FUSEAU);
  const finJour = zoned(decaler(jour, 1), '00:00', FUSEAU);
  const lignesTaches: TacheCandidate[] = [];
  const lignesSujets: (EntreesProgramme['sujets'][number] & { echeance: Date | null })[] = [];
  const entrees: EntreeOuverte[] = [];
  const campagnes: AttenteCockpit['campagnes'] = [];
  const faits: ElementFait[] = [];
  const relances: SelectionDuJour['relances'] = {};
  for (const instance of liste) {
    await withInstance(db, instance.id, async (tx) => {
      const { pretes, attendues, routine } = await relancesDeLEspace(tx, instance, jour);
      if (routine) relances[instance.slug] = routine;
      const t = await tx
        .select({
          id: taches.id,
          titre: taches.titre,
          type: taches.type,
          echeance: taches.echeance,
          creeeLe: taches.createdAt,
          dureeMinutes: taches.dureeMinutes,
          planActionId: taches.planActionId,
          missionIndicateurId: taches.missionIndicateurId,
          avecHeure: taches.avecHeure,
          echeanceChoisie: taches.echeanceChoisie,
          contactId: taches.contactId,
          opportuniteId: taches.opportuniteId,
          entrepriseId: taches.entrepriseId,
          notes: taches.notes,
          personneId: sql<string | null>`coalesce(${taches.contactId}, ${opportunites.contactId})`,
          campagneId: campagneARelire,
          devisId: devisEnBrouillon,
        })
        .from(taches)
        .leftJoin(
          opportunites,
          and(
            eq(opportunites.id, taches.opportuniteId),
            eq(opportunites.instanceId, currentInstance),
          ),
        )
        .where(
          and(
            eq(taches.instanceId, currentInstance),
            isNull(taches.faitAt),
            lt(taches.echeance, finJour),
          ),
        );
      const s = await tx
        .select({
          id: sujets.id,
          titre: sujets.titre,
          echeance: sujets.echeance,
          type: sujets.type,
          origine: sujets.origine,
          proposee: sql<boolean>`coalesce(${sujets.tri}->>'etat' = 'propose', false)`,
        })
        .from(sujets)
        .where(and(eq(sujets.instanceId, currentInstance), aDecider));
      entrees.push(...s);
      const aRelire = await tx
        .select({ id: prospectionCampagnes.id, n: sql<number>`count(*)::int` })
        .from(prospectionCampagnes)
        .innerJoin(prospectionBrouillons, mailARelire)
        .where(eq(prospectionCampagnes.instanceId, currentInstance))
        .groupBy(prospectionCampagnes.id)
        .orderBy(prospectionCampagnes.createdAt);
      campagnes.push(...aRelire.map((c) => ({ ...c, espace: instance.slug })));
      const tachesFaites = await tx
        .select({ id: taches.id, titre: taches.titre, faitAt: taches.faitAt })
        .from(taches)
        .where(
          and(
            eq(taches.instanceId, currentInstance),
            gte(taches.faitAt, debutJour),
            lt(taches.faitAt, finJour),
          ),
        );
      // Les sujets refermés par une routine ne sont pas le travail du pilote.
      const sujetsTraites = await tx
        .select({ id: sujets.id, titre: sujets.titre, faitAt: sujets.traiteAt })
        .from(sujets)
        .where(
          and(
            eq(sujets.instanceId, currentInstance),
            eq(sujets.statut, 'traite'),
            eq(sujets.traitePar, 'pilote'),
            gte(sujets.traiteAt, debutJour),
            lt(sujets.traiteAt, finJour),
          ),
        );
      const fait = (
        genre: 'tache' | 'sujet',
        x: { id: string; titre: string; faitAt: Date | null },
      ) =>
        x.faitAt && {
          id: `${genre}:${x.id}`,
          genre,
          sourceId: x.id,
          espace: instance.slug,
          titre: x.titre,
          faitAt: x.faitAt.toISOString(),
        };
      for (const f of [
        ...tachesFaites.map((x) => fait('tache', x)),
        ...sujetsTraites.map((x) => fait('sujet', x)),
      ])
        if (f) faits.push(f);
      lignesTaches.push(
        ...t.map(({ planActionId, missionIndicateurId, ...x }): TacheCandidate => ({
          ...x,
          slug: instance.slug,
          relance: pretes.has(x.id) ? 'prete' : attendues.has(x.id) ? 'attendue' : null,
          personneId: pretes.get(x.id) ?? attendues.get(x.id) ?? x.personneId,
          ...(planActionId ? { planifiee: true } : {}),
          ...(missionIndicateurId ? { mission: true } : {}),
        })),
      );
      lignesSujets.push(
        ...s
          // Une proposition se valide ou s'écarte dans l'Inbox : elle n'a pas de case à cocher.
          .filter((x) => x.type !== 'a_valider')
          .map(({ id, titre, echeance }) => ({ id, titre, echeance, slug: instance.slug })),
      );
    });
  }
  return { taches: lignesTaches, sujets: lignesSujets, entrees, campagnes, faits, relances };
}

// Le temps prévu et réalisé de la semaine et du mois du jour, par espace du périmètre. Une seule
// lecture couvre les deux périodes : les tâches échues ou cochées entre le début du plus ancien et
// la fin du plus récent.
async function tempsDuPerimetre(
  db: Executor,
  liste: Instance[],
  jour: string,
): Promise<TempsCockpit> {
  const { semaine, mois } = periodesDuTemps(jour);
  const debut = new Date(Math.min(semaine.periode.debut.getTime(), mois.periode.debut.getTime()));
  const fin = new Date(Math.max(semaine.periode.fin.getTime(), mois.periode.fin.getTime()));
  const lignes: TacheDuTemps[] = [];
  for (const instance of liste) {
    await withInstance(db, instance.id, async (tx) => {
      const t = await tx
        .select({
          type: taches.type,
          dureeMinutes: taches.dureeMinutes,
          echeance: taches.echeance,
          faitAt: taches.faitAt,
        })
        .from(taches)
        .where(
          and(
            eq(taches.instanceId, currentInstance),
            or(
              and(gte(taches.echeance, debut), lt(taches.echeance, fin)),
              and(gte(taches.faitAt, debut), lt(taches.faitAt, fin)),
            ),
          ),
        );
      lignes.push(...t.map((x) => ({ ...x, slug: instance.slug })));
    });
  }
  const espaces = liste.map((i) => ({ slug: i.slug, nom: i.nom }));
  return {
    semaine: {
      debut: semaine.debut,
      fin: semaine.fin,
      espaces: repartirTemps(lignes, espaces, semaine.periode),
    },
    mois: {
      debut: mois.debut,
      fin: mois.fin,
      espaces: repartirTemps(lignes, espaces, mois.periode),
    },
  };
}

export async function lectureLocale(db: Executor, propre: Instance, jour: string) {
  return withInstance(db, propre.id, async (tx) => {
    const [agenda] = await tx
      .select({ fournisseur: connexions.fournisseur, reglages: connexions.reglages })
      .from(connexions)
      .where(and(eq(connexions.instanceId, currentInstance), eq(connexions.kind, 'agenda')));
    const publications = await tx
      .select({ id: marketingPublications.id })
      .from(marketingPublications)
      .where(
        and(
          eq(marketingPublications.instanceId, currentInstance),
          eq(marketingPublications.jour, jour),
          isNull(marketingPublications.valideeLe),
          isNull(marketingPublications.publieeLe),
        ),
      );
    return { agenda, publicationsAArbitrer: publications.length };
  });
}

// L'agenda du jour, et au-delà pour connaître les jours off vers lesquels ne rien reporter.
export const lireAgenda = (
  db: Executor,
  propre: Instance,
  liste: Instance[],
  agenda: Parameters<typeof agendaDuPilote>[3],
  deps: CockpitDeps,
  jour: string,
) =>
  agendaDuPilote(
    db,
    propre,
    liste,
    agenda,
    deps,
    zoned(jour, '00:00', FUSEAU),
    zoned(decaler(jour, HORIZON_JOURS), '00:00', FUSEAU),
  );

// Tout ce qu'il faut pour placer le programme d'un jour, et ce que l'écran affiche à côté.
async function assembler(
  db: Executor,
  propre: Instance,
  deps: CockpitDeps,
  jour: string,
  maintenant: Date,
  mandatChoisi: string | null,
) {
  const liste = await perimetre(db, propre);
  const mandats = mandatsDe(liste);
  const objectif = objectifEffectif(propre.config.objectif);
  const { agenda, publicationsAArbitrer } = await lectureLocale(db, propre, jour);

  const lecture = await lireAgenda(db, propre, liste, agenda, deps, jour);
  // Sans nom réglé, le nom de l'espace sert de nom dans l'agenda.
  const presence = mandatDuJour(
    lecture.rdv,
    liste
      .filter((i) => i.type === 'mandat')
      .map((i) => ({ slug: i.slug, nomAgenda: i.config.agenda?.nom ?? i.nom })),
    jour,
  );
  const espace = espaceDuJour(mandatChoisi, presence, mandats, propre);

  // Les 7 jours qui finissent avec le jour demandé (à maintenant si c'est aujourd'hui). La même
  // fenêtre sert au drapeau de retard et au réel affiché dans « Où j'en suis » : l'écran et le
  // placement disent la même chose.
  const finJour = zoned(decaler(jour, 1), '00:00', FUSEAU);
  const finSemaine =
    jour === jourDe(maintenant, FUSEAU) && maintenant < finJour ? maintenant : finJour;
  const semaine = await rythmeReel(
    db,
    propre,
    new Date(finSemaine.getTime() - JOURS_SEMAINE * JOUR_MS),
    finSemaine,
  );
  const quatreSemaines = await rythmeReel(
    db,
    propre,
    new Date(maintenant.getTime() - JOURS_PART * JOUR_MS),
    maintenant,
  );
  const actifs = mandatsActifs(await affairesRecurrentes(db, propre), jour);
  const taux = tauxEffectifs(
    objectif,
    await compterEntonnoir(
      db,
      propre,
      objectif,
      new Date(maintenant.getTime() - JOURS_TAUX * JOUR_MS),
      maintenant,
    ),
  );
  const calcul = calculerRythme(objectif, actifs, taux, jour);

  // Retard : les contacts réels des 7 derniers jours sous la moitié du rythme hebdomadaire nécessaire.
  const contactsSemaine = semaine.mails + semaine.demandes;
  const enRetard =
    calcul.rythme !== null && contactsSemaine < SEUIL_RETARD * calcul.rythme.parSemaine.contact;
  const totalPart = quatreSemaines.mails + quatreSemaines.demandes;
  const seances = seancesDuJour(calcul.rythme, {
    joursOuvres: 5,
    partMails: totalPart > 0 ? quatreSemaines.mails / totalPart : 0.5,
    quotaSalesnav: await quotaSalesnav(db, propre),
    publicationsAArbitrer,
    tempsUnitaire: objectif.tempsUnitaire,
    jourChezMandat: espace !== propre.slug,
    enRetard,
    slug: propre.slug,
  });

  const travail = await travailDuPerimetre(db, liste, jour);
  const attente: AttenteCockpit = {
    inbox: compterEntrees(travail.entrees),
    mails: await withInstance(db, propre.id, (tx) => mailsARepondre(tx, maintenant)),
    campagnes: travail.campagnes,
  };
  const entrees: EntreesProgramme = {
    jour,
    maintenant,
    heures: objectif.heures,
    espaceDuJour: espace,
    slugMonActivite: propre.slug,
    evenements: lecture.rdv,
    taches: travail.taches,
    sujets: travail.sujets,
    seances,
  };

  const prenom = prenomDuPilote(deps);
  const debutJour = zoned(jour, '00:00', FUSEAU);
  const agendaDuJour = lecture.rdv
    .map((e) => ({ e, ...classerEvenement(e, prenom) }))
    .filter(
      ({ e, genre }) =>
        (genre === 'rdv' || genre === 'reserve') && e.fin > debutJour && e.debut < finJour,
    )
    .sort((x, y) => x.e.debut.getTime() - y.e.debut.getTime());
  const base = {
    agenda: agendaDuJour.map(({ e, genre }) => ({
      titre: e.titre,
      debut: e.debut.toISOString(),
      fin: e.fin.toISOString(),
      reserve: genre === 'reserve',
      lien:
        genre === 'reserve'
          ? null
          : `#/${lecture.espaces.get(e.id) ?? propre.slug}/fiche/rdv/${encodeURIComponent(e.id)}`,
    })),
    heures: {
      debut: zoned(jour, objectif.heures.debut, FUSEAU).toISOString(),
      fin: zoned(jour, objectif.heures.fin, FUSEAU).toISOString(),
    },
    off: estJourOff(lecture.rdv, jour, prenom),
    reporterAu: prochainJourTravaille(jour, lecture.rdv, prenom),
    relances: travail.relances,
  };
  const candidatsDe = (faites: CleSeance[]) =>
    trierCandidats({
      jour,
      espaceDuJour: espace,
      slugMonActivite: propre.slug,
      theme:
        agendaDuJour.find(({ e, theme }) => theme && e.debut <= maintenant && maintenant < e.fin)
          ?.theme ?? null,
      taches: travail.taches,
      sujets: travail.sujets,
      seances: seances.filter((s) => !faites.includes(s.cle)),
    });
  // Dépend de la ligne enregistrée du jour : la carte en cours et les séances déjà cochées.
  const selection = (
    ligne: Pick<JourCockpit, 'enCours' | 'seancesFaites' | 'seancesFaitesAt'> | null,
  ): SelectionDuJour => {
    const candidats = candidatsDe(ligne?.seancesFaites ?? []);
    const commencee = ligne?.enCours ?? null;
    // Cochée ou supprimée ailleurs, la carte n'est plus candidate : elle n'est plus en cours.
    const carte = commencee && candidats.find((c) => c.id === commencee.id);
    const seancesCochees = (ligne?.seancesFaites ?? []).map((cle): ElementFait => ({
      id: `seance:${propre.slug}:${cle}`,
      genre: 'seance',
      sourceId: cle,
      espace: propre.slug,
      titre: SEANCES[cle].titre,
      // Séance cochée avant que l'heure ne soit enregistrée : rangée en début de journée.
      faitAt: ligne?.seancesFaitesAt[cle] ?? debutJour.toISOString(),
    }));
    return {
      ...base,
      candidats: candidats.filter((c) => c !== carte),
      enCours: carte && commencee ? { ...carte, depuis: commencee.depuis } : null,
      faits: [...travail.faits, ...seancesCochees].sort((x, y) => y.faitAt.localeCompare(x.faitAt)),
    };
  };

  const mois = jour.slice(0, 7);
  return {
    entrees,
    selection,
    attente,
    anciennes: combien(trier(travail.taches, travail.relances, jour)),
    mandatChoisi,
    presence,
    agenda: lecture.etat,
    mandats,
    ouJenSuis: {
      rythme: calcul.rythme,
      ...(calcul.rythme === null ? { raison: calcul.raison } : {}),
      reel: semaine,
      actifs,
      objectifMensuel: objectif.mensuel,
      exceptionnelsDuMois: objectif.exceptionnels
        .filter((e) => e.mois === mois)
        .reduce((s, e) => s + e.montant, 0),
      taux,
      temps: await tempsDuPerimetre(db, liste, jour),
    },
  };
}

type Assemblage = Awaited<ReturnType<typeof assembler>>;

const reponse = (
  a: Assemblage,
  programme: Programme,
  ligne: JourCockpit | null,
): JourDuCockpit => ({
  selection: a.selection(ligne),
  attente: a.attente,
  anciennes: a.anciennes,
  programme,
  presence: a.presence,
  agenda: a.agenda,
  ouJenSuis: a.ouJenSuis,
  seancesFaites: ligne?.seancesFaites ?? [],
  mandats: a.mandats,
  mandatChoisi: a.mandatChoisi,
});

// Éléments venus d'une tâche ou d'un sujet : ils sortent du programme une fois faits ou traités.
const travailCrm = (e: Element) => e.source.type === 'tache' || e.source.type === 'sujet';

// Le programme enregistré, sans les tâches faites ni les sujets traités depuis son calcul : le
// calcul frais ne lit que ce qui est encore ouvert. Rendez-vous, séances et blocs restent tels
// quels (la durée d'un bloc reste celle de l'enregistrement). Filtré à la lecture, jamais réécrit.
function sansTravailFini(enregistre: Programme, frais: Programme): Programme {
  const ouverts = new Set(
    [...frais.elements, ...frais.debordement, ...frais.aPlacer].filter(travailCrm).map((e) => e.id),
  );
  const garder = (e: Element) => !travailCrm(e) || ouverts.has(e.id);
  return {
    ...enregistre,
    elements: enregistre.elements.filter(garder),
    aPlacer: enregistre.aPlacer.filter(garder),
    debordement: enregistre.debordement.filter(garder),
  };
}

// Tâches et sujets arrivés depuis le calcul du programme enregistré : ils vont dans « À placer »
// sans déplacer ce qui est prévu. Le placement frais sert seulement à les classer (tâche ou action).
function nouveaux(enregistre: Programme, frais: Programme) {
  const connus = new Set(
    [...enregistre.elements, ...enregistre.debordement, ...enregistre.aPlacer].map((e) => e.id),
  );
  return [...frais.elements, ...frais.debordement]
    .filter(
      (e) =>
        (e.source.type === 'tache' || e.source.type === 'sujet') &&
        (e.genre === 'tache' || e.genre === 'action') &&
        !connus.has(e.id),
    )
    .map((e) => ({ ...e, debut: null }));
}

// Un programme bâti pendant que l'agenda est en erreur n'a pas les rendez-vous : il est montré
// (avec l'avertissement) mais jamais enregistré, pour que l'appel suivant relise Google. Un agenda
// non connecté est un état stable : ce programme-là s'enregistre.
const enregistrable = (a: Assemblage) => a.agenda !== 'erreur';
// Un jour à venir n'est jamais enregistré à la lecture : la préparation du matin de ce jour-là
// trouverait un programme déjà là et ne le referait pas avec les données du jour.
const aVenir = (jour: string, maintenant: Date) => jour > jourDe(maintenant, FUSEAU);

// Le programme enregistré du jour, calculé et enregistré s'il manque.
export async function jourDuCockpit(
  db: Executor,
  propre: Instance,
  deps: CockpitDeps,
  jour: string,
  maintenant: Date,
): Promise<JourDuCockpit> {
  const ligne = await lireJour(db, propre, jour);
  const a = await assembler(db, propre, deps, jour, maintenant, ligne?.mandatChoisi ?? null);
  const frais = construireProgramme(a.entrees);
  if (ligne?.programme) {
    const restant = sansTravailFini(ligne.programme, frais);
    const programme = {
      ...restant,
      aPlacer: [...restant.aPlacer, ...nouveaux(ligne.programme, frais)],
    };
    return reponse(a, programme, ligne);
  }
  if (!enregistrable(a) || aVenir(jour, maintenant)) {
    return reponse(a, frais, ligne);
  }
  const ecrit = await ecrireJour(db, propre, jour, { programme: frais });
  return reponse(a, frais, ecrit);
}

// Recalcule le programme à partir de `maintenant` (rien n'est placé avant) et l'enregistre, sauf
// agenda en erreur : l'enregistré reste alors tel quel. `oublierSiErreur` retire l'enregistré dans
// ce cas, quand il ne correspond plus au choix du pilote (espace du jour changé).
export async function reorganiser(
  db: Executor,
  propre: Instance,
  deps: CockpitDeps,
  jour: string,
  maintenant: Date,
  oublierSiErreur = false,
): Promise<JourDuCockpit> {
  const ligne = await lireJour(db, propre, jour);
  const a = await assembler(db, propre, deps, jour, maintenant, ligne?.mandatChoisi ?? null);
  const programme = construireProgramme(a.entrees);
  if (!enregistrable(a)) {
    if (oublierSiErreur && ligne?.programme)
      await ecrireJour(db, propre, jour, { programme: null });
    return reponse(a, programme, ligne);
  }
  const ecrit = await ecrireJour(db, propre, jour, { programme });
  return reponse(a, programme, ecrit);
}

// Force l'espace du jour (`mon-activite` pour Mon activité, null pour revenir à l'agenda) puis
// recalcule le programme.
export async function choisirMandat(
  db: Executor,
  propre: Instance,
  deps: CockpitDeps,
  jour: string,
  slug: string | null,
  maintenant: Date,
): Promise<JourDuCockpit> {
  let choix = slug;
  if (choix === propre.slug) choix = MON_ACTIVITE;
  if (choix !== null && choix !== MON_ACTIVITE) {
    const mandats = mandatsDe(await perimetre(db, propre));
    if (!mandats.some((m) => m.slug === choix)) {
      throw new CockpitRefuse('Ce mandat ne fait pas partie de Mon activité.');
    }
  }
  await ecrireJour(db, propre, jour, { mandatChoisi: choix });
  return reorganiser(db, propre, deps, jour, maintenant, true);
}

// Coche ou décoche une séance. Seule la liste des séances faites change : le programme et sa date
// de calcul restent ceux de l'enregistrement.
export async function marquerSeance(
  db: Executor,
  propre: Instance,
  jour: string,
  cle: CleSeance,
  fait: boolean,
  maintenant: Date,
): Promise<{ seancesFaites: CleSeance[] }> {
  const ligne = await lireJour(db, propre, jour);
  const actuelles = ligne?.seancesFaites ?? [];
  const seancesFaites = fait
    ? CLES_SEANCE.filter((c) => c === cle || actuelles.includes(c))
    : actuelles.filter((c) => c !== cle);
  const seancesFaitesAt = { ...ligne?.seancesFaitesAt };
  if (!fait) delete seancesFaitesAt[cle];
  else seancesFaitesAt[cle] ??= maintenant.toISOString();
  const ecrit = await ecrireJour(db, propre, jour, { seancesFaites, seancesFaitesAt });
  return { seancesFaites: ecrit.seancesFaites };
}

export const lireObjectif = (propre: Instance): ObjectifActivite =>
  objectifEffectif(propre.config.objectif);

export async function ecrireObjectif(
  db: Executor,
  propre: Instance,
  objectif: ObjectifActivite,
): Promise<ObjectifActivite> {
  return withInstance(db, propre.id, async (tx) => {
    // Config relue sous verrou : les autres clés de la config (modules, pipeline…) écrites entre-temps
    // ne sont pas écrasées par la copie chargée au début de la requête. `config.objectif`, lui, est
    // remplacé en entier : des taux proposés par Claude entre-temps sont écrasés par ce réglage.
    const [actuelle] = await tx
      .select({ config: instances.config })
      .from(instances)
      .where(eq(instances.id, propre.id))
      .for('update');
    await tx
      .update(instances)
      .set({ config: { ...actuelle?.config, objectif }, updatedAt: new Date() })
      .where(eq(instances.id, propre.id));
    await logEvent(tx, { acteur: 'pilote', action: "Cockpit : objectif d'activité modifié" });
    return objectifEffectif(objectif);
  });
}

// Taux du secteur proposés par la routine « Taux de l'entonnoir ». Même verrou que `ecrireObjectif`,
// et la config relue sous ce verrou : un réglage enregistré au même moment par le pilote n'est pas
// perdu. Seuls les taux changent ; les autres clés de l'objectif et de la config restent telles quelles.
export async function proposerTauxEstimes(
  tx: Tx,
  propre: Instance,
  proposes: TauxPropose[],
  acteur: string,
): Promise<{ taux: ObjectifActivite['taux']; ignores: EtapeObjectif[] }> {
  const [actuelle] = await tx
    .select({ config: instances.config })
    .from(instances)
    .where(eq(instances.id, propre.id))
    .for('update');
  const config = actuelle?.config ?? {};
  const stocke = config.objectif ?? {};
  const r = fusionnerTauxEstimes(stocke.taux ?? [], proposes);
  await tx
    .update(instances)
    .set({ config: { ...config, objectif: { ...stocke, taux: r.taux } }, updatedAt: new Date() })
    .where(eq(instances.id, propre.id));
  await logEvent(tx, { acteur, action: "Cockpit : taux de l'entonnoir estimés par Claude" });
  return r;
}

// Ce que la routine lit avant d'estimer : taux actuels, mesures et activité des 180 derniers jours,
// rythme nécessaire en nombres. Le modèle peut lire et appeler le web : il ne reçoit ni nom, ni
// montant en euros (objectif, panier, récurrent), ni la `source` des taux, texte venu du web qui ne
// doit pas lui revenir.
export async function contexteObjectif(tx: Tx, propre: Instance, maintenant: Date) {
  const objectif = objectifEffectif(propre.config.objectif);
  const jour = jourDe(maintenant, FUSEAU);
  const depuis = new Date(maintenant.getTime() - JOURS_TAUX * JOUR_MS);
  const mesures = await compterEntonnoir(tx, propre, objectif, depuis, maintenant);
  const actifs = mandatsActifs(await affairesRecurrentes(tx, propre), jour);
  const taux = tauxEffectifs(objectif, mesures);
  const calcul = calculerRythme(objectif, actifs, taux, jour);
  return {
    jours: JOURS_TAUX,
    reglages: {
      dureeMoyenneMois: objectif.dureeMoyenneMois,
      taux: objectif.taux.map(({ de, valeur, origine }) => ({ de, valeur, origine })),
      etapesReglees: {
        rdv: objectif.etapes.rdv !== null,
        proposition: objectif.etapes.proposition !== null,
      },
    },
    mesures,
    activite: await rythmeReel(tx, propre, depuis, maintenant),
    mandatsActifs: actifs.nombre,
    // Sans `source` : texte venu du web, il ne doit pas revenir au modèle.
    tauxEffectifs: taux.map(({ de, valeur, origine }) => ({ de, valeur, origine })),
    rythme: calcul.rythme
      ? { parSemaine: calcul.rythme.parSemaine, entretien: calcul.rythme.entretien }
      : null,
    ...(calcul.rythme === null ? { raison: calcul.raison } : {}),
  };
}

// Nom de chaque mandat dans les invitations « P - » de l'agenda. Même précédent que `lierMandat` :
// la table des instances n'est pas cloisonnée par RLS, la connexion applicative y écrit la config
// d'un mandat depuis une route de Mon activité. Un nom vide retire le réglage.
export async function ecrireNomsAgenda(
  db: Database,
  propre: Instance,
  noms: { slug: string; nom: string }[],
): Promise<MandatCockpit[]> {
  const autorises = new Set(mandatsDe(await perimetre(db, propre)).map((m) => m.slug));
  const refuse = noms.find((n) => !autorises.has(n.slug));
  if (refuse) throw new CockpitRefuse(`${refuse.slug} ne fait pas partie de Mon activité.`);
  await db.transaction(async (tx) => {
    for (const { slug, nom } of noms) {
      const [cible] = await tx
        .select()
        .from(instances)
        .where(
          and(
            eq(instances.slug, slug),
            eq(instances.type, 'mandat'),
            eq(instances.statut, 'actif'),
          ),
        )
        .for('update');
      if (!cible) throw new CockpitRefuse(`${slug} ne fait pas partie de Mon activité.`);
      const config = { ...cible.config };
      delete config.agenda;
      if (nom.trim()) config.agenda = { nom: nom.trim() };
      await tx
        .update(instances)
        .set({ config, updatedAt: new Date() })
        .where(eq(instances.id, cible.id));
    }
    await withInstance(tx, propre.id, (itx) =>
      logEvent(itx, { acteur: 'pilote', action: "Cockpit : noms des mandats dans l'agenda" }),
    );
  });
  return mandatsDe(await perimetre(db, propre));
}

// Passage du matin : chaque jour ouvré à partir de 7 h 45 (Paris), le programme du jour de chaque
// instance propre est calculé s'il n'existe pas encore. Rejouable à volonté : un jour déjà
// préparé (par ce passage ou par l'ouverture du cockpit) n'est pas recalculé. Renvoie le nombre de
// programmes préparés. Agenda en erreur : rien n'est enregistré, le passage suivant (une minute
// plus tard) réessaie. Une instance en échec est signalée sans arrêter les autres.
export async function preparerJourneesDuMatin(
  db: Database,
  deps: CockpitDeps,
  maintenant: Date,
  signaler: (erreur: unknown, slug: string) => void = () => undefined,
): Promise<number> {
  const jour = jourDe(maintenant, FUSEAU);
  if (!ouvre(jour)) return 0;
  if (maintenant < zoned(jour, HEURE_PREPARATION, FUSEAU)) return 0;
  let prepares = 0;
  for (const propre of (await listInstances(db)).filter((i) => i.type === 'propre')) {
    try {
      const ligne = await lireJour(db, propre, jour);
      if (ligne?.programme) continue;
      const r = await jourDuCockpit(db, propre, deps, jour, maintenant);
      if (r.agenda !== 'erreur') prepares += 1;
    } catch (erreur) {
      signaler(erreur, propre.slug);
    }
  }
  return prepares;
}

// Met une carte en cours, ou la remet à faire (`id` null). Une seule à la fois : la précédente
// retourne d'elle-même dans les candidats.
export async function mettreEnCours(
  db: Executor,
  propre: Instance,
  deps: CockpitDeps,
  entree: { jour: string; id: string | null },
  maintenant: Date,
): Promise<JourDuCockpit> {
  const avant = (await lireJour(db, propre, entree.jour))?.enCours ?? null;
  // Déjà commencée (double clic, autre écran) : son heure de début ne change pas.
  if (entree.id !== (avant?.id ?? null)) {
    await ecrireJour(db, propre, entree.jour, {
      enCours: entree.id === null ? null : { id: entree.id, depuis: maintenant.toISOString() },
    });
  }
  const lu = await jourDuCockpit(db, propre, deps, entree.jour, maintenant);
  if (entree.id !== null && lu.selection.enCours?.id !== entree.id) {
    await ecrireJour(db, propre, entree.jour, { enCours: avant });
    throw new CockpitRefuse("Cette carte n'est plus à faire : rechargez la page.");
  }
  return lu;
}

export type TacheVisee = { slug: string; id: string };

// Change la date ou la durée de tâches du périmètre dans l'OS seul : c'est un choix de planning du
// pilote, pas une décision du client. Tout ou rien.
export async function changerTaches(
  db: Database,
  propre: Instance,
  deps: CockpitDeps,
  lot: (TacheVisee & { patch: Parameters<typeof updateTache>[3] })[],
): Promise<void> {
  const liste = await perimetre(db, propre);
  await db.transaction(async (tx) => {
    for (const { slug, id, patch } of lot) {
      const instance = liste.find((i) => i.slug === slug);
      if (!instance) throw new CockpitRefuse("Cet espace n'est pas dans votre périmètre");
      const fait = await updateTache(tx, instance, id, { ...patch, localSeul: true }, deps);
      if (!fait) throw new CockpitRefuse('Tâche introuvable dans cet espace');
    }
  });
}

export async function changerDuree(
  db: Database,
  propre: Instance,
  deps: CockpitDeps,
  entree: TacheVisee & { jour: string; minutes: number },
  maintenant: Date,
): Promise<JourDuCockpit> {
  await changerTaches(db, propre, deps, [
    { slug: entree.slug, id: entree.id, patch: { dureeMinutes: entree.minutes } },
  ]);
  return jourDuCockpit(db, propre, deps, entree.jour, maintenant);
}

// L'heure de Paris d'une date (« 09:30 »).
const heureDe = (date: Date) =>
  new Intl.DateTimeFormat('fr-FR', {
    timeZone: FUSEAU,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);

// Une tâche déplacée garde son heure si le pilote en a fixé une, sinon elle est échue à midi.
export const echeanceLe = (jour: string, t: { echeance: Date | null; avecHeure: boolean }) =>
  zoned(jour, t.avecHeure && t.echeance ? heureDe(t.echeance) : '12:00', FUSEAU).toISOString();

// Reporte des tâches au prochain jour travaillé, dans l'OS seul. La date du CRM n'est pas touchée. Elles sortent du jour à la lecture suivante.
export async function reporterTaches(
  db: Database,
  propre: Instance,
  deps: CockpitDeps,
  entree: { jour: string; taches: TacheVisee[] },
  maintenant: Date,
): Promise<JourDuCockpit> {
  const liste = await perimetre(db, propre);
  const { agenda } = await lectureLocale(db, propre, entree.jour);
  const { rdv } = await lireAgenda(db, propre, liste, agenda, deps, entree.jour);
  const cible = prochainJourTravaille(entree.jour, rdv, prenomDuPilote(deps));
  const lot = [];
  for (const { slug, id } of entree.taches) {
    const instance = liste.find((i) => i.slug === slug);
    const [tache] = instance
      ? await withInstance(db, instance.id, (tx) =>
          tx
            .select({ echeance: taches.echeance, avecHeure: taches.avecHeure })
            .from(taches)
            .where(and(eq(taches.instanceId, currentInstance), eq(taches.id, id))),
        )
      : [];
    const echeance = echeanceLe(cible, tache ?? { echeance: null, avecHeure: false });
    lot.push({ slug, id, patch: { echeance } });
  }
  await changerTaches(db, propre, deps, lot);
  return jourDuCockpit(db, propre, deps, entree.jour, maintenant);
}

// Rend aux tâches déplacées leur date d'avant, et à la synchro du CRM celles qu'elle suivait.
// Une date vide : la tâche était de côté.
export type DateDAvant = TacheVisee & { echeance: string | null; choisie: boolean };
export const rendreDates = (
  db: Database,
  propre: Instance,
  deps: CockpitDeps,
  avant: DateDAvant[],
) =>
  changerTaches(
    db,
    propre,
    deps,
    avant.map(({ slug, id, echeance, choisie }) => ({
      slug,
      id,
      patch: { echeance, echeanceChoisie: choisie },
    })),
  );

export async function annulerReport(
  db: Database,
  propre: Instance,
  deps: CockpitDeps,
  entree: { jour: string; taches: DateDAvant[] },
  maintenant: Date,
): Promise<JourDuCockpit> {
  await rendreDates(db, propre, deps, entree.taches);
  return jourDuCockpit(db, propre, deps, entree.jour, maintenant);
}
