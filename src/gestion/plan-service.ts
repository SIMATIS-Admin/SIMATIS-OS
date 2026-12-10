import { and, eq, gte, isNull, lte } from 'drizzle-orm';
import type { Executor } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { lireConfigIk } from './ik.js';
import { cascade, ikTrajetsTypes, type Cascade, type Plan } from './plan.js';
import {
  cotisationsPourNet,
  netDuMois,
  REMUNERATION_PAR_DEFAUT,
  type Remuneration,
} from './remuneration.js';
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
const somme = <T>(l: T[], f: (x: T) => number) => l.reduce((t, x) => t + f(x), 0);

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
  p: { mois: string; encaisseForceCents?: number; essai?: RemunerationEssayee },
): Promise<Cascade> {
  const { mois } = p;
  const reglages = await lireReglages(tx);
  const { plan, remuneration } = reglages;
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
  const fraisAvancesCents = somme(
    depenses.filter((o) => o.payeur === 'associe'),
    (o) => o.montantTtcCents,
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
  let ikCents = 0;
  let peagesPrevusCents = 0;
  let billetsCents = 0;
  if (reelsCeMois.length > 0) {
    if (tranches)
      ikCents = ikTrajetsTypes(
        tranches,
        kmAvant,
        reelsCeMois.map((t) => ({ km: t.km, nb: 1 })),
      );
  } else {
    const connus = typesCeMois.filter((x) => lieux.has(x.lieuId));
    peagesPrevusCents = somme(connus, (x) => x.peageCents * x.allersRetoursParMois);
    billetsCents = somme(connus, (x) => x.refactureHtCents * x.allersRetoursParMois);
    if (tranches)
      ikCents = ikTrajetsTypes(
        tranches,
        kmAvant,
        connus.map((x) => ({ km: lieux.get(x.lieuId)!.distanceKm, nb: x.allersRetoursParMois })),
      );
  }
  if (tranches && anneeBareme !== annee && (reelsCeMois.length > 0 || typesCeMois.length > 0))
    avertissements.push(
      `Pas de barème validé pour ${annee} : le barème ${anneeBareme} sert d'estimation.`,
    );
  if ((reelsCeMois.length > 0 || typesCeMois.length > 0) && !tranches)
    avertissements.push('Aucun véhicule ou pas de barème validé : IK non estimées.');

  const abonnementsCents = somme(
    plan.abonnements.filter((a) => a.depuis <= mois),
    (a) => a.montantMensuelHtCents,
  );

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
  return cascade({
    mois,
    encaisseCalculeHtCents:
      somme(recettes, (o) => o.montantHtCents) + abonnementsCents + billetsCents,
    encaisseForceCents: p.encaisseForceCents ?? null,
    fraisSocieteHtCents: somme(societe, (o) => o.montantTtcCents - (o.tvaCents ?? 0)),
    ikCents,
    peagesPrevusCents,
    fraisAvancesCents,
    netCents,
    urssafCents,
    avertissements,
  });
}
