// Objectif d'activité de Mon activité et rythme de prospection qui en découle. Fonctions pures :
// ni base ni réseau, pour que le calcul reste testable et que le cockpit n'affiche jamais un
// nombre absurde (Infinity, NaN) quand le réglage est incomplet.

// L'entonnoir tient en cinq étapes fixes ; quatre taux de passage (de chaque étape à la suivante).
export const ETAPES_OBJECTIF = ['contact', 'reponse', 'rdv', 'proposition', 'signe'] as const;
export type EtapeObjectif = (typeof ETAPES_OBJECTIF)[number];

export type OrigineTaux = 'estime' | 'saisi' | 'mesure';

// Longueur maximale de la source d'un taux estimé : la même pour l'outil de la routine et pour
// l'écran des réglages, qui renvoie la source telle qu'il l'a lue (sinon chaque enregistrement
// d'une longue estimation serait refusé).
export const SOURCE_TAUX_MAX = 1000;

export type ObjectifActivite = {
  // Récurrent mensuel visé, en euros. Seul le récurrent des mandats compte : les rentrées
  // exceptionnelles s'affichent à côté (`exceptionnels`) sans jamais entrer dans le rythme.
  mensuel: number;
  // AAAA-MM-JJ.
  dateCible: string;
  dureeMoyenneMois: number;
  // Panier mensuel utilisé tant qu'aucun mandat actif n'en donne un.
  panierDefaut: number;
  // « mesure » n'est jamais stocké : il se calcule (`tauxEffectifs`).
  taux: { de: EtapeObjectif; valeur: number; origine: 'estime' | 'saisi'; source?: string }[];
  // Étape du pipeline de Mon activité qui compte pour un rendez-vous / une proposition.
  etapes: { rdv: string | null; proposition: string | null };
  // Minutes par unité de travail de prospection.
  tempsUnitaire: { mail: number; demande: number; publication: number };
  heures: { debut: string; fin: string };
  // mois : AAAA-MM.
  exceptionnels: { mois: string; montant: number; libelle: string }[];
};

export const OBJECTIF_DEFAUT: ObjectifActivite = {
  mensuel: 0,
  dateCible: '',
  dureeMoyenneMois: 12,
  panierDefaut: 0,
  taux: [],
  etapes: { rdv: null, proposition: null },
  tempsUnitaire: { mail: 6, demande: 3, publication: 10 },
  heures: { debut: '08:30', fin: '18:00' },
  exceptionnels: [],
};

// Réglage stocké (partiel) complété par les défauts, clé par clé pour les objets imbriqués : un
// simple `{ ...défaut, ...config }` perdrait `tempsUnitaire.demande` dès que seul `mail` est saisi.
// Les listes (taux, exceptionnels) sont prises telles quelles quand elles existent.
export function objectifEffectif(config: Partial<ObjectifActivite> | undefined): ObjectifActivite {
  const c = config ?? {};
  return {
    ...OBJECTIF_DEFAUT,
    ...c,
    taux: c.taux ?? [],
    exceptionnels: c.exceptionnels ?? [],
    etapes: { ...OBJECTIF_DEFAUT.etapes, ...c.etapes },
    tempsUnitaire: { ...OBJECTIF_DEFAUT.tempsUnitaire, ...c.tempsUnitaire },
    heures: { ...OBJECTIF_DEFAUT.heures, ...c.heures },
  };
}

// Étapes de départ qui portent un taux : `signe` est la dernière, elle n'a pas de suivante.
export const ETAPES_TAUX = ['contact', 'reponse', 'rdv', 'proposition'] as const;

export type TauxPropose = { de: EtapeObjectif; valeur: number; source: string };

// Taux du secteur proposés par Claude, fusionnés dans le réglage : un taux saisi par le pilote est
// gardé tel quel (son choix prime sur une estimation), les autres deviennent `estime` avec leur
// source pour que l'écran dise d'où vient le chiffre.
export function fusionnerTauxEstimes(
  actuels: ObjectifActivite['taux'],
  proposes: TauxPropose[],
): { taux: ObjectifActivite['taux']; ignores: EtapeObjectif[] } {
  const saisi = (de: EtapeObjectif) => actuels.some((t) => t.de === de && t.origine === 'saisi');
  const taux = ETAPES_OBJECTIF.flatMap((de): ObjectifActivite['taux'] => {
    const actuel = actuels.find((t) => t.de === de);
    const p = proposes.find((x) => x.de === de);
    if (!p || saisi(de)) return actuel ? [actuel] : [];
    return [{ de, valeur: p.valeur, origine: 'estime', source: p.source }];
  });
  return { taux, ignores: proposes.filter((p) => saisi(p.de)).map((p) => p.de) };
}

export type AffaireRecurrente = {
  montant: number | null;
  debutEngagement: string | null;
  dureeEngagementMois: number;
};

const SEMAINES_PAR_AN = 52;
const MOIS_PAR_AN = 12;
// Une étape doit avoir au moins ce nombre d'éléments au départ (sur 180 jours) pour que son
// taux soit mesuré : en dessous, un seul passage ferait basculer le taux.
const SEUIL_MESURE = 10;

const decouper = (jour: string) => {
  const [a, m, j] = jour.split('-').map(Number);
  return { a: a ?? 0, m: m ?? 0, j: j ?? 0 };
};

const jourValide = (jour: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(jour) && !Number.isNaN(Date.parse(`${jour}T12:00:00Z`));

// Ajoute des mois en gardant le jour du mois, borné au dernier jour du mois d'arrivée (31 août + 6
// mois = 28 février) : `Date` déborderait sur mars.
function ajouterMois(jour: string, n: number): string {
  const { a, m, j } = decouper(jour);
  const index = a * 12 + (m - 1) + n;
  const annee = Math.floor(index / 12);
  const mois = (index % 12) + 1;
  const dernier = new Date(Date.UTC(annee, mois, 0)).getUTCDate();
  const pad = (v: number) => String(v).padStart(2, '0');
  return `${annee}-${pad(mois)}-${pad(Math.min(j, dernier))}`;
}

// Mois entiers écoulés entre deux jours (3 mois du 10 janvier au 9 mai).
function moisEntiers(de: string, a: string): number {
  const x = decouper(de);
  const y = decouper(a);
  const mois = (y.a - x.a) * 12 + (y.m - x.m);
  return y.j < x.j ? mois - 1 : mois;
}

// Mandats en cours un jour donné : l'engagement court de son début (inclus) jusqu'à début + durée
// (exclu). Une affaire sans montant ou sans début ne se compte pas : elle fausserait le panier.
export function mandatsActifs(
  affaires: AffaireRecurrente[],
  jour: string,
): { nombre: number; recurrentMensuel: number; panier: number | null } {
  let nombre = 0;
  let recurrentMensuel = 0;
  for (const a of affaires) {
    if (a.montant === null || a.montant <= 0 || a.debutEngagement === null) continue;
    if (!jourValide(a.debutEngagement)) continue;
    const fin = ajouterMois(a.debutEngagement, a.dureeEngagementMois);
    if (jour < a.debutEngagement || jour >= fin) continue;
    nombre += 1;
    recurrentMensuel += a.montant;
  }
  return { nombre, recurrentMensuel, panier: nombre > 0 ? recurrentMensuel / nombre : null };
}

// `source` : d'où vient un taux estimé (texte venu du web), pour que le pilote le voie à l'écran.
export type TauxEffectif = {
  de: EtapeObjectif;
  valeur: number;
  origine: OrigineTaux;
  source?: string;
};

// Taux de chaque étape : mesuré dès que l'étape de départ a assez d'éléments, sinon la valeur
// saisie ou, à défaut, l'estimation. Une étape sans taux réglé ni mesure est absente du résultat.
export function tauxEffectifs(
  objectif: ObjectifActivite,
  mesures: Partial<Record<EtapeObjectif, { depart: number; arrivee: number }>>,
): TauxEffectif[] {
  const mesure = (de: EtapeObjectif): TauxEffectif | null => {
    const m = mesures[de];
    if (!m || m.depart < SEUIL_MESURE) return null;
    // Plafonné à 1 : l'arrivée compte parfois des éléments qui ne viennent pas du départ.
    return { de, valeur: Math.min(1, m.arrivee / m.depart), origine: 'mesure' };
  };
  const regles = objectif.taux.map(
    (t): TauxEffectif =>
      mesure(t.de) ?? {
        de: t.de,
        valeur: t.valeur,
        origine: t.origine,
        ...(t.source ? { source: t.source } : {}),
      },
  );
  const sansReglage = ETAPES_OBJECTIF.filter((e) => !objectif.taux.some((t) => t.de === e))
    .map(mesure)
    .filter((t): t is TauxEffectif => t !== null);
  return [...regles, ...sansReglage];
}

export type Rythme = {
  mandatsNecessaires: number;
  manque: number;
  // Mandats à signer par mois : le manque réparti jusqu'à la date cible + le remplacement de ceux
  // qui s'arrêtent. Sans manque, il ne reste que ce remplacement : le niveau d'entretien.
  signaturesParMois: number;
  parSemaine: Record<EtapeObjectif, number>;
  entretien: boolean;
};

export function calculerRythme(
  objectif: ObjectifActivite,
  actifs: ReturnType<typeof mandatsActifs>,
  taux: TauxEffectif[],
  jour: string,
): { rythme: Rythme } | { rythme: null; raison: string } {
  const panier = actifs.panier ?? objectif.panierDefaut;
  if (!(panier > 0)) {
    return { rythme: null, raison: 'Panier moyen inconnu : saisissez-le dans les réglages.' };
  }
  if (!(objectif.mensuel > 0)) {
    return {
      rythme: null,
      raison: 'Objectif mensuel non défini : saisissez-le dans les réglages.',
    };
  }
  if (!(objectif.dureeMoyenneMois > 0)) {
    return {
      rythme: null,
      raison: "Durée moyenne d'un mandat à 0 : saisissez-la dans les réglages.",
    };
  }

  // Marge de 1e-9 : 9000 / 3000 ne doit pas devenir 4 par un reste de virgule flottante.
  const mandatsNecessaires = Math.ceil(objectif.mensuel / panier - 1e-9);
  const manque = Math.max(0, mandatsNecessaires - actifs.nombre);

  // La date cible ne sert que s'il reste du manque à répartir. Passée, elle laisse 1 mois : le
  // manque tombe d'un coup plutôt que de diviser par zéro.
  let moisRestants = 1;
  if (manque > 0) {
    if (!jourValide(objectif.dateCible)) {
      return { rythme: null, raison: 'Date cible inconnue : saisissez-la dans les réglages.' };
    }
    moisRestants = Math.max(1, moisEntiers(jour, objectif.dateCible));
  }

  const signaturesParMois = manque / moisRestants + actifs.nombre / objectif.dureeMoyenneMois;

  // Étape par étape, à rebours : chaque étape doit fournir la suivante au taux de passage réglé.
  const parSemaine = {
    contact: 0,
    reponse: 0,
    rdv: 0,
    proposition: 0,
    signe: (signaturesParMois * MOIS_PAR_AN) / SEMAINES_PAR_AN,
  } satisfies Record<EtapeObjectif, number>;
  const aRebours = ETAPES_OBJECTIF.slice(0, -1).reverse();
  let suivante: EtapeObjectif = 'signe';
  for (const etape of aRebours) {
    const t = taux.find((x) => x.de === etape);
    if (!t) {
      return {
        rythme: null,
        raison: `Taux de passage « ${etape} » inconnu : saisissez-le dans les réglages.`,
      };
    }
    if (!(t.valeur > 0) || !Number.isFinite(t.valeur)) {
      return {
        rythme: null,
        raison: `Taux de passage « ${etape} » à 0 : saisissez une valeur dans les réglages.`,
      };
    }
    parSemaine[etape] = parSemaine[suivante] / t.valeur;
    suivante = etape;
  }

  return {
    rythme: {
      mandatsNecessaires,
      manque,
      signaturesParMois,
      parSemaine,
      entretien: manque === 0,
    },
  };
}
