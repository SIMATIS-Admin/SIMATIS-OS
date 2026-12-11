import { and, eq, gte, isNull, lte } from 'drizzle-orm';
import type { Executor } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { lireConfigIk } from './ik.js';
import {
  ajusterLigne,
  cascade,
  ikTrajetsTypes,
  type Ajustement,
  type Cascade,
  type LigneCascade,
  type Plan,
} from './plan.js';
import {
  cotisationsPourNet,
  netDuMois,
  REMUNERATION_PAR_DEFAUT,
  type Remuneration,
} from './remuneration.js';
import { placerDepense, versementsDe, type Placement } from './plan-placement.js';
import { projeterAnnee, type ProjectionAnnee } from './plan-projection.js';
import { occurrencesRevenus } from './revenus.js';
import { gestionIkTrajets } from './schema.js';
import { occurrencesDepenses } from './service.js';
import { lireReglages, recetteRetenue } from './tresorerie.js';

export type PlanComplet = {
  plan: Plan;
  remuneration: Remuneration | null;
  // Valeurs proposées par le formulaire tant que rien n'est enregistré : une estimation à faire confirmer.
  remunerationParDefaut: Remuneration;
  lieux: { id: string; nom: string; distanceKm: number }[];
  // Le premier véhicule non archivé : celui des trajets types.
  vehicule: { id: string; libelle: string } | null;
  // Un barème validé existe pour l'année du plan et ce véhicule.
  baremeValide: boolean;
};

const dernierJour = (mois: string) => {
  const [a, m] = mois.split('-').map(Number) as [number, number];
  return `${mois}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, '0')}`;
};
const euros = (cents: number) =>
  `${(cents / 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} €`;
const somme = <T>(l: T[], f: (x: T) => number) => l.reduce((t, x) => t + f(x), 0);
// Nombre de mois entre deux mois `YYYY-MM` : positif quand `b` vient après `a`.
const ecartMois = (a: string, b: string) =>
  (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5)) - Number(a.slice(5));

async function contexteIk(tx: Executor, annee: number) {
  const config = await lireConfigIk(tx);
  const vehicule =
    [...config.vehicules].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0] ?? null;
  // Les barèmes arrivent triés du plus récent au plus ancien : le premier validé est le bon. Celui de
  // l'année paraît souvent au printemps : d'ici là, le dernier barème validé sert, et l'écran le dit.
  const valides = vehicule
    ? config.baremes.filter((b) => b.categorie === vehicule.categorie && b.valideLe != null)
    : [];
  const bareme = valides.find((b) => b.annee === annee) ?? valides[0] ?? null;
  return {
    config,
    vehicule,
    tranches: bareme?.tranches ?? null,
    anneeBareme: bareme?.annee ?? null,
  };
}

export async function lirePlanComplet(tx: Executor): Promise<PlanComplet> {
  const reglages = await lireReglages(tx);
  const { config, vehicule, tranches } = await contexteIk(tx, reglages.plan.annee);
  return {
    plan: reglages.plan,
    remuneration: reglages.remuneration,
    remunerationParDefaut: REMUNERATION_PAR_DEFAUT,
    lieux: config.lieux.map((l) => ({ id: l.id, nom: l.nom, distanceKm: l.distanceKm })),
    vehicule: vehicule ? { id: vehicule.id, libelle: vehicule.libelle } : null,
    baremeValide: tranches != null,
  };
}

// Ce que Marc règle au curseur sans l'enregistrer : chaque champ remplace celui de la rémunération.
export type RemunerationEssayee = {
  netCents?: number;
  tauxCotisations?: number;
  minimumAnnuelCents?: number;
  actif?: boolean;
};

// La cascade d'un mois : recettes et dépenses réelles, auxquelles s'ajoutent les hypothèses du plan
// (abonnements « si je signe », trajets types). Un mois qui a des trajets réels n'ajoute aucun trajet
// type, et le cumul annuel du barème compte les kilomètres types des mois précédents sans trajet réel.
export async function calculerCascade(
  tx: Executor,
  p: {
    mois: string;
    encaisseForceCents?: number;
    essai?: RemunerationEssayee;
    // Un plan essayé à l'écran remplace le plan enregistré, sans l'écraser.
    plan?: Plan;
    // Lignes de Gestion ou du plan que Marc exclut ou change pour simuler.
    ajustements?: Ajustement[];
  },
): Promise<Cascade> {
  const { mois } = p;
  const reglages = await lireReglages(tx);
  const { remuneration } = reglages;
  const plan = p.plan ?? reglages.plan;
  const ajustements = p.ajustements ?? [];
  const ligne = (l: Omit<LigneCascade, 'montantInitialCents' | 'ajuste'>) =>
    ajusterLigne(l, ajustements);
  const annee = Number(mois.slice(0, 4));
  const numeroMois = Number(mois.slice(5));
  const avertissements: string[] = [];

  const recettes = (await occurrencesRevenus(tx, `${mois}-01`, dernierJour(mois))).filter(
    (o) => o.date.startsWith(mois) && recetteRetenue(o, reglages.scenarios.central.certitudes),
  );
  const depenses = (await occurrencesDepenses(tx, `${mois}-01`, dernierJour(mois))).filter(
    (o) => o.etat !== 'ignoree' && o.cle.split('|')[1]!.startsWith(mois),
  );
  const societe = depenses.filter((o) => o.payeur === 'societe');
  const sansTva = societe.filter((o) => o.tvaCents == null).length;
  if (sansTva)
    avertissements.push(
      `${sansTva} dépense(s) de la société sans TVA renseignée : comptée(s) toutes taxes comprises.`,
    );
  const lignesRecettes = recettes.map((o) =>
    ligne({
      cle: `revenu:${o.revenuId}`,
      libelle: o.libelle,
      detail: o.recurrente ? `${o.type}, récurrente` : o.type,
      nature: null,
      montantCents: o.montantHtCents,
      origine: {
        kind: 'revenu',
        id: o.revenuId,
        type: o.type,
        recurrente: o.recurrente,
        tvaCents: null,
      },
    }),
  );
  const lignesFraisSociete = societe.map((o) =>
    ligne({
      cle: `depense:${o.depenseId}`,
      libelle: o.libelle,
      detail:
        o.tvaCents == null ? 'sans TVA renseignée, comptée toutes taxes comprises' : o.categorie,
      nature: null,
      montantCents: o.montantTtcCents - (o.tvaCents ?? 0),
      origine: {
        kind: 'depense',
        id: o.depenseId,
        type: o.categorie,
        recurrente: o.recurrente,
        tvaCents: o.tvaCents,
      },
    }),
  );
  const lignesAvances = depenses
    .filter((o) => o.payeur === 'associe')
    .map((o) =>
      ligne({
        cle: `depense:${o.depenseId}`,
        libelle: o.libelle,
        detail: 'avancé par vous, remboursé toutes taxes comprises',
        nature: 'avance',
        montantCents: o.montantTtcCents,
        origine: {
          kind: 'depense',
          id: o.depenseId,
          type: o.categorie,
          recurrente: o.recurrente,
          tvaCents: o.tvaCents,
        },
      }),
    );

  const { config, vehicule, tranches, anneeBareme } = await contexteIk(tx, annee);
  const lieux = new Map(config.lieux.map((l) => [l.id, l]));
  const typesActifs = (m: string) => plan.trajets.filter((x) => x.depuis <= m);
  const trajetsReels = vehicule
    ? await tx
        .select({ date: gestionIkTrajets.date, km: gestionIkTrajets.kmAllerRetour })
        .from(gestionIkTrajets)
        .where(
          and(
            eq(gestionIkTrajets.instanceId, currentInstance),
            isNull(gestionIkTrajets.archiveeAt),
            eq(gestionIkTrajets.vehiculeId, vehicule.id),
            gte(gestionIkTrajets.date, `${annee}-01-01`),
            lte(gestionIkTrajets.date, dernierJour(mois)),
          ),
        )
        .orderBy(gestionIkTrajets.date)
    : [];
  const kmReelsParMois = new Map<string, number>();
  for (const t of trajetsReels)
    kmReelsParMois.set(t.date.slice(0, 7), (kmReelsParMois.get(t.date.slice(0, 7)) ?? 0) + t.km);
  const kmTypes = (m: string) =>
    somme(typesActifs(m), (x) => (lieux.get(x.lieuId)?.distanceKm ?? 0) * x.allersRetoursParMois);
  let kmAvant = 0;
  for (let i = 1; i < numeroMois; i++) {
    const m = `${annee}-${String(i).padStart(2, '0')}`;
    kmAvant += kmReelsParMois.get(m) ?? kmTypes(m);
  }

  const reelsCeMois = trajetsReels.filter((t) => t.date.startsWith(mois));
  const typesCeMois = typesActifs(mois);
  const lieuxManquants = typesCeMois.filter((x) => !lieux.has(x.lieuId));
  if (lieuxManquants.length && reelsCeMois.length === 0)
    avertissements.push('Lieu introuvable pour un trajet type du plan : trajet ignoré.');
  const lignesPlanRecettes: LigneCascade[] = [];
  const lignesIk: LigneCascade[] = [];
  const lignesPeages: LigneCascade[] = [];
  const planLigne = (
    cle: string,
    libelle: string,
    detail: string | null,
    montantCents: number,
    nature: LigneCascade['nature'],
  ) => ligne({ cle, libelle, detail, nature, montantCents, origine: null });
  if (reelsCeMois.length > 0) {
    const kmReels = reelsCeMois.map((t) => t.km);
    lignesIk.push(
      planLigne(
        'plan:ik:reels',
        'IK : trajets saisis',
        `${reelsCeMois.length} trajet(s), ${somme(kmReels, (k) => k)} km${tranches ? '' : ' (pas de barème validé)'}`,
        tranches
          ? ikTrajetsTypes(
              tranches,
              kmAvant,
              kmReels.map((km) => ({ km, nb: 1 })),
            )
          : 0,
        'ik',
      ),
    );
  } else {
    let cumul = kmAvant;
    typesCeMois.forEach((x, i) => {
      const lieu = lieux.get(x.lieuId);
      if (!lieu) return;
      const km = lieu.distanceKm;
      const trajets = `${x.allersRetoursParMois} aller-retour${x.allersRetoursParMois > 1 ? 's' : ''}`;
      lignesIk.push(
        planLigne(
          `plan:ik:${i}`,
          `IK : ${lieu.nom}`,
          `${trajets} × ${km} km = ${km * x.allersRetoursParMois} km${tranches ? '' : ' (pas de barème validé)'}`,
          tranches ? ikTrajetsTypes(tranches, cumul, [{ km, nb: x.allersRetoursParMois }]) : 0,
          'ik',
        ),
      );
      cumul += km * x.allersRetoursParMois;
      if (x.peageCents > 0)
        lignesPeages.push(
          planLigne(
            `plan:peage:${i}`,
            `Péages : ${lieu.nom}`,
            `${trajets} × ${euros(x.peageCents)}`,
            x.peageCents * x.allersRetoursParMois,
            'peage',
          ),
        );
      if (x.refactureHtCents > 0)
        lignesPlanRecettes.push(
          planLigne(
            `plan:forfait:${i}`,
            `Forfait de déplacement : ${lieu.nom}`,
            `${trajets} × ${euros(x.refactureHtCents)}`,
            x.refactureHtCents * x.allersRetoursParMois,
            null,
          ),
        );
    });
  }
  if ((reelsCeMois.length > 0 || typesCeMois.length > 0) && !tranches)
    avertissements.push('Aucun véhicule ou pas de barème validé : IK non estimées.');
  if (tranches && anneeBareme !== annee && (reelsCeMois.length > 0 || typesCeMois.length > 0))
    avertissements.push(
      `Pas de barème validé pour ${annee} : le barème ${anneeBareme} sert d'estimation.`,
    );

  const lignesAbonnements = plan.abonnements
    .filter((a) => a.depuis <= mois)
    .map((a) =>
      planLigne(
        `plan:abonnement:${a.id}`,
        a.libelle,
        'hypothèse du plan',
        a.montantMensuelHtCents,
        null,
      ),
    );

  // Les dépenses à placer : un versement par mois, du mois choisi au dernier versement. Tant qu'une dépense
  // n'est pas placée, elle ne pèse sur aucun mois.
  const lignesDepensesPlan = plan.depensesAPlacer.flatMap((d) => {
    if (!d.moisPremier) return [];
    const rang = ecartMois(d.moisPremier, mois);
    if (rang < 0 || rang >= d.versements) return [];
    return [
      planLigne(
        `plan:depense:${d.id}`,
        d.libelle,
        d.versements === 1
          ? 'dépense à placer, payée en une fois'
          : `dépense à placer, versement ${rang + 1} sur ${d.versements}`,
        versementsDe(d.montantHtCents, d.versements)[rang]!,
        null,
      ),
    ];
  });

  // Sans rémunération enregistrée ni essai, le gérant ne se verse rien.
  const essai = p.essai ?? {};
  const aUnEssai = Object.values(essai).some((v) => v !== undefined);
  const base = remuneration ?? (aUnEssai ? REMUNERATION_PAR_DEFAUT : null);
  let netCents = 0;
  let urssafCents = 0;
  if (base && (essai.actif ?? base.actif)) {
    const r = {
      ...base,
      tauxCotisations: essai.tauxCotisations ?? base.tauxCotisations,
      minimumAnnuelCents: essai.minimumAnnuelCents ?? base.minimumAnnuelCents,
    };
    netCents = essai.netCents ?? netDuMois(r, mois);
    urssafCents = cotisationsPourNet(r, netCents);
  }

  avertissements.push(
    'Pipe non compté : les abonnements « si je signe » le remplacent ; billets refacturés des trajets réels non comptés.',
  );
  const recettesDetail = [...lignesRecettes, ...lignesAbonnements, ...lignesPlanRecettes];
  const rembourses = [...lignesIk, ...lignesPeages, ...lignesAvances];
  const parNature = (n: LigneCascade['nature']) =>
    somme(
      rembourses.filter((l) => l.nature === n),
      (l) => l.montantCents,
    );
  return cascade({
    mois,
    encaisseCalculeHtCents: somme(recettesDetail, (l) => l.montantCents),
    encaisseForceCents: p.encaisseForceCents ?? null,
    fraisSocieteHtCents: somme(
      [...lignesFraisSociete, ...lignesDepensesPlan],
      (l) => l.montantCents,
    ),
    ikCents: parNature('ik'),
    peagesPrevusCents: parNature('peage'),
    fraisAvancesCents: parNature('avance'),
    netCents,
    urssafCents,
    avertissements,
    detail: {
      recettes: recettesDetail,
      fraisSociete: [...lignesFraisSociete, ...lignesDepensesPlan],
      fraisRembourses: rembourses,
    },
  });
}

// Les douze mois de l'année du plan, chacun calculé comme la cascade du mois : les recettes et dépenses
// enregistrées, les hypothèses du plan (essayées à l'écran ou enregistrées) et la rémunération réglée. Les
// simulations de lignes d'un mois ne sortent pas de ce mois.
export async function calculerProjection(
  tx: Executor,
  p: { essai?: RemunerationEssayee; plan?: Plan } = {},
): Promise<
  ProjectionAnnee & { annee: number; seuilCents: number | null; avertissements: string[] }
> {
  const reglages = await lireReglages(tx);
  const plan = p.plan ?? reglages.plan;
  const cascades: Cascade[] = [];
  for (let i = 1; i <= 12; i++)
    cascades.push(
      await calculerCascade(tx, {
        mois: `${plan.annee}-${String(i).padStart(2, '0')}`,
        essai: p.essai,
        plan,
      }),
    );
  // Le seuil en montant est repris tel quel ; le seuil « besoin en fonds de roulement » dépend de la
  // date du jour et reste l'affaire de l'onglet Trésorerie.
  const seuilCents = reglages.seuilMode === 'montant' ? reglages.seuilCents : null;
  const avertissements = [...new Set(cascades.flatMap((c) => c.avertissements))];
  if (reglages.seuilMode === 'bfr')
    avertissements.push(
      "Seuil d'alerte calculé sur le besoin en fonds de roulement : il se lit dans l'onglet Trésorerie.",
    );
  if (plan.tresorerieDepartCents == null)
    avertissements.push(
      'Trésorerie au 1er janvier non renseignée : aucune trésorerie n’est affirmée.',
    );
  avertissements.push(
    'Trésorerie estimée hors décalages de TVA et de paiement : elle ne remplace pas l’onglet Trésorerie.',
  );
  avertissements.push(
    'Les mensualités d’emprunt sont comptées entières : la part de capital n’est pas une charge, le résultat est sous-estimé.',
  );
  return {
    annee: plan.annee,
    seuilCents,
    avertissements,
    ...projeterAnnee(cascades, {
      tresorerieDepartCents: plan.tresorerieDepartCents,
      rembourserAssocie: plan.rembourserAssocie,
      seuilCents,
    }),
  };
}

// Pour chaque dépense à placer, les mois où elle peut commencer et ce que devient la trésorerie. Chaque
// dépense est jugée sur la projection de l'année SANS elle (mais avec les autres dépenses déjà placées) : le
// mois qu'elle a déjà reçu ne change pas son verdict.
export async function calculerPlacements(
  tx: Executor,
  p: { essai?: RemunerationEssayee; plan?: Plan } = {},
): Promise<{ annee: number; placements: Placement[] }> {
  const reglages = await lireReglages(tx);
  const plan = p.plan ?? reglages.plan;
  const seuilCents = reglages.seuilMode === 'montant' ? reglages.seuilCents : null;
  const placements: Placement[] = [];
  for (const d of plan.depensesAPlacer) {
    const sans: Plan = {
      ...plan,
      depensesAPlacer: plan.depensesAPlacer.map((x) =>
        x.id === d.id ? { ...x, moisPremier: null } : x,
      ),
    };
    const base = await calculerProjection(tx, { essai: p.essai, plan: sans });
    placements.push(
      placerDepense(base.mois, {
        depenseId: d.id,
        versementsCents: versementsDe(d.montantHtCents, d.versements),
        seuilCents,
      }),
    );
  }
  return { annee: plan.annee, placements };
}
