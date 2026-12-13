// Assemblage du cockpit de Mon activité : lit les sources (agenda, tâches et sujets du périmètre,
// publications, objectif, mesures), place le programme du jour et l'enregistre. L'agenda Google
// n'est jamais écrit : seule la lecture des événements (`rendezVous`) y touche.
import { and, eq, gte, isNull, lt, lte, or } from 'drizzle-orm';
import type { GoogleOptions } from '../connecteurs/google/google.js';
import { zoned } from '../connecteurs/google/creneaux.js';
import { connexions } from '../connexions/schema.js';
import type { ConnexionDeps } from '../connexions/service.js';
import { taches } from '../crm/schema.js';
import { updateTache } from '../crm/taches.js';
import type { Database, Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import { sujets } from '../inbox/schema.js';
import { instances, type Instance } from '../instances/schema.js';
import { listInstances, perimetre } from '../instances/service.js';
import { logEvent } from '../journal/service.js';
import { marketingPublications } from '../marketing/schema.js';
import { rendezVous } from '../pilotage/brief.js';
import { decaler, jourDe } from '../pilotage/realisees.js';
import { ecrireJour, lireJour } from './jours.js';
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
import {
  construireProgramme,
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

export type CockpitDeps = ConnexionDeps & GoogleOptions;

export class CockpitRefuse extends Error {}

export type MandatCockpit = { slug: string; nom: string; nomAgenda: string | null };

export type JourDuCockpit = {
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

// Tâches ouvertes échues au plus tard ce jour (comme le Brief) et sujets à traiter de chaque espace
// du périmètre. Chaque espace est lu dans son propre contexte d'instance (isolation par RLS).
async function travailDuPerimetre(db: Executor, liste: Instance[], jour: string) {
  const finJour = zoned(decaler(jour, 1), '00:00', FUSEAU);
  const lignesTaches: EntreesProgramme['taches'] = [];
  const lignesSujets: EntreesProgramme['sujets'] = [];
  for (const instance of liste) {
    await withInstance(db, instance.id, async (tx) => {
      const t = await tx
        .select({
          id: taches.id,
          titre: taches.titre,
          type: taches.type,
          echeance: taches.echeance,
          dureeMinutes: taches.dureeMinutes,
          planActionId: taches.planActionId,
          missionIndicateurId: taches.missionIndicateurId,
        })
        .from(taches)
        .where(
          and(
            eq(taches.instanceId, currentInstance),
            isNull(taches.faitAt),
            lte(taches.echeance, finJour),
          ),
        );
      const s = await tx
        .select({ id: sujets.id, titre: sujets.titre })
        .from(sujets)
        .where(and(eq(sujets.instanceId, currentInstance), eq(sujets.statut, 'a_traiter')));
      lignesTaches.push(
        ...t.map(({ planActionId, missionIndicateurId, ...x }) => ({
          ...x,
          slug: instance.slug,
          ...(planActionId ? { planifiee: true } : {}),
          ...(missionIndicateurId ? { mission: true } : {}),
        })),
      );
      lignesSujets.push(...s.map((x) => ({ ...x, slug: instance.slug })));
    });
  }
  return { taches: lignesTaches, sujets: lignesSujets };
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

  const lecture = await rendezVous(
    propre,
    agenda,
    deps,
    zoned(jour, '00:00', FUSEAU),
    zoned(decaler(jour, 1), '00:00', FUSEAU),
    deps.fetch ? { fetch: deps.fetch } : {},
  );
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

  const mois = jour.slice(0, 7);
  return {
    entrees,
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
  seancesFaites: CleSeance[],
): JourDuCockpit => ({
  programme,
  presence: a.presence,
  agenda: a.agenda,
  ouJenSuis: a.ouJenSuis,
  seancesFaites,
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
    return reponse(a, programme, ligne.seancesFaites);
  }
  if (!enregistrable(a) || aVenir(jour, maintenant)) {
    return reponse(a, frais, ligne?.seancesFaites ?? []);
  }
  const ecrit = await ecrireJour(db, propre, jour, { programme: frais });
  return reponse(a, frais, ecrit.seancesFaites);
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
    return reponse(a, programme, ligne?.seancesFaites ?? []);
  }
  const ecrit = await ecrireJour(db, propre, jour, { programme });
  return reponse(a, programme, ecrit.seancesFaites);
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
): Promise<{ seancesFaites: CleSeance[] }> {
  const ligne = await lireJour(db, propre, jour);
  const actuelles = ligne?.seancesFaites ?? [];
  const seancesFaites = fait
    ? CLES_SEANCE.filter((c) => c === cle || actuelles.includes(c))
    : actuelles.filter((c) => c !== cle);
  const ecrit = await ecrireJour(db, propre, jour, { seancesFaites });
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

// Premier jour ouvré après `jour` (samedi et dimanche sautés ; les jours fériés ne sont pas connus).
export function jourOuvreSuivant(jour: string): string {
  let suivant = decaler(jour, 1);
  while (!ouvre(suivant)) suivant = decaler(suivant, 1);
  return suivant;
}

// Reporte une tâche au prochain jour ouvré, à midi, dans l'OS seul : la date du CRM n'est pas
// touchée (c'est un choix de planning de Marc, pas une décision du client). La tâche sort du
// programme du jour à la lecture suivante.
export async function reporterTache(
  db: Executor,
  propre: Instance,
  deps: CockpitDeps,
  entree: { jour: string; slug: string; id: string },
  maintenant: Date,
): Promise<JourDuCockpit> {
  const instance = (await perimetre(db, propre)).find((i) => i.slug === entree.slug);
  if (!instance) throw new CockpitRefuse("Cet espace n'est pas dans votre périmètre");
  const echeance = zoned(jourOuvreSuivant(entree.jour), '12:00', FUSEAU).toISOString();
  const fait = await updateTache(db, instance, entree.id, { echeance, localSeul: true }, deps);
  if (!fait) throw new CockpitRefuse('Tâche introuvable dans cet espace');
  return jourDuCockpit(db, propre, deps, entree.jour, maintenant);
}
