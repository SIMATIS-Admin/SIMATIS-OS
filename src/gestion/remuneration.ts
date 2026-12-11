import { z } from 'zod';
import { ajouterJours } from './dates.js';
import type { Mouvement } from './tresorerie.js';

// Rémunération du gérant (travailleur non salarié) : le net versé et les cotisations sociales sortent du
// compte de la société. Moteur pur. Les cotisations d'un gérant ne se calculent pas comme celles d'un
// salarié : on les lisse en pourcentage du net, avec un minimum annuel dû même à zéro rémunération.
const MOIS = /^\d{4}-(0[1-9]|1[0-2])$/;
const net = z.number().int().min(0).max(10_000_000);

export const remunerationSchema = z.object({
  actif: z.boolean(),
  // Net mensuel que Marc se verse, avant les paliers.
  netMensuelCents: net,
  // Cotisations en pourcentage du net.
  tauxCotisations: z.number().min(0).max(100),
  // Plancher annuel de cotisations, étalé sur douze mois.
  minimumAnnuelCents: z.number().int().min(0).max(10_000_000),
  // Changements de net à partir d'un mois donné (« dès juillet, 2 000 € »).
  paliers: z
    .array(z.object({ depuis: z.string().regex(MOIS), netMensuelCents: net }))
    .max(12)
    .default([]),
});
export type Remuneration = z.infer<typeof remunerationSchema>;

// Valeurs proposées dans le formulaire : une estimation à faire confirmer par le comptable, jamais
// appliquée sans que Marc l'enregistre.
export const REMUNERATION_PAR_DEFAUT: Remuneration = {
  actif: true,
  netMensuelCents: 0,
  tauxCotisations: 45,
  minimumAnnuelCents: 120_000,
  paliers: [],
};

export type DecompositionRemuneration = {
  netCents: number;
  urssafCents: number;
  // Net + cotisations : ce que la rémunération coûte à la société.
  coutCents: number;
};

// Le dernier palier échu (les mois se comparent comme du texte), sinon le net de base.
export function netDuMois(r: Remuneration, mois: string): number {
  const palier = r.paliers
    .filter((x) => x.depuis <= mois)
    .reduce<Remuneration['paliers'][number] | null>(
      (plusRecent, x) => (!plusRecent || x.depuis > plusRecent.depuis ? x : plusRecent),
      null,
    );
  return palier ? palier.netMensuelCents : r.netMensuelCents;
}

// Cotisations pour un net donné : le curseur du plan explore des nets que la rémunération enregistrée
// ne porte pas.
export function cotisationsPourNet(
  r: Pick<Remuneration, 'tauxCotisations' | 'minimumAnnuelCents'>,
  netCents: number,
): number {
  return Math.max(
    Math.round((netCents * r.tauxCotisations) / 100),
    Math.round(r.minimumAnnuelCents / 12),
  );
}

export const cotisationsDuMois = (r: Remuneration, mois: string): number =>
  cotisationsPourNet(r, netDuMois(r, mois));

export function decomposer(r: Remuneration, mois: string): DecompositionRemuneration {
  const netCents = netDuMois(r, mois);
  const urssafCents = cotisationsDuMois(r, mois);
  return { netCents, urssafCents, coutCents: netCents + urssafCents };
}

const mois = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
const indexMois = (jour: string) => Number(jour.slice(0, 4)) * 12 + Number(jour.slice(5, 7)) - 1;
const dernierJour = (m: string) => {
  const [a, mm] = m.split('-').map(Number) as [number, number];
  return ajouterJours(
    `${mm === 12 ? a + 1 : a}-${String(mm === 12 ? 1 : mm + 1).padStart(2, '0')}-01`,
    -1,
  );
};

// Net versé le dernier jour de chaque mois ; cotisations du mois dues le 15 du mois suivant (lissées,
// pas de régularisation). Seuls les flux postérieurs au solde (ou à hier, sans solde) et antérieurs à
// `fin` sont projetés : ce sont des hypothèses de calendrier, marquées estimées.
export function mouvementsRemuneration(
  r: Remuneration,
  p: { soldeDate: string | null; aujourdhui: string; fin: string },
): Mouvement[] {
  if (!r.actif) return [];
  const apres = p.soldeDate ?? ajouterJours(p.aujourdhui, -1);
  const dans = (date: string) => date > apres && date <= p.fin;
  const sorties: Mouvement[] = [];
  const debut = indexMois(apres) - 3;
  const finIdx = indexMois(p.fin);
  for (let i = debut; i <= finIdx; i++) {
    const m = mois(i);
    const d = decomposer(r, m);
    const paie = dernierJour(m);
    if (dans(paie))
      sorties.push({
        date: paie,
        sens: 'sortie',
        libelle: 'Rémunération (net versé)',
        montantCents: d.netCents,
        nature: 'depense',
        ref: `remuneration:net:${m}`,
        estime: true,
        note: 'Rémunération projetée',
      });
    const echeance = `${mois(i + 1)}-15`;
    if (!dans(echeance)) continue;
    sorties.push({
      date: echeance,
      sens: 'sortie',
      libelle: 'Cotisations URSSAF',
      montantCents: d.urssafCents,
      nature: 'depense',
      ref: `remuneration:urssaf:${m}`,
      estime: true,
      note: `Cotisations du gérant sur la rémunération projetée (${r.tauxCotisations} % du net, minimum annuel)`,
    });
  }
  return sorties;
}
