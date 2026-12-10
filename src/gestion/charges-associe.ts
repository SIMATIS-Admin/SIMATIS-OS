import { ajouterJours } from './dates.js';
import type { OccurrenceRevenu } from './revenus.js';
import { moisSuivant, type OccurrenceVue } from './service.js';
import type { Mouvement } from './tresorerie.js';

// Ce que la trésorerie doit encore sortir en plus des dépenses : la TVA à reverser, et ce que la
// société rembourse à Marc (frais avancés, IK). Moteur pur, sauf les IK (lecture en base).

// Déclaration mensuelle : la TVA d'un mois se règle le 20 du suivant. Hypothèse de calendrier, à
// confirmer avec le comptable.
export const JOUR_PAIEMENT_TVA = 20;

// TVA du mois : collectée (recettes déjà retenues par l'appelant, mois de leur date) moins déductible
// (dépenses de la société, mois de leur échéance d'origine : même attribution que le suivi de TVA). Une
// ligne sans TVA renseignée compte pour zéro et est dénombrée. Un mois en crédit ne sort rien.
export function mouvementsTva(
  recettes: OccurrenceRevenu[],
  depenses: OccurrenceVue[],
  p: { soldeDate: string | null; aujourdhui: string; fin: string },
): { mouvements: Mouvement[]; sansTva: number } {
  const parMois = new Map<string, { collectee: number; deductible: number; sansTva: number }>();
  const du = (mois: string) => {
    const l = parMois.get(mois) ?? { collectee: 0, deductible: 0, sansTva: 0 };
    parMois.set(mois, l);
    return l;
  };
  for (const o of recettes) {
    if (o.etat === 'ignoree') continue;
    const l = du(o.date.slice(0, 7));
    if (o.tvaCents == null) l.sansTva += 1;
    else l.collectee += o.tvaCents;
  }
  for (const o of depenses) {
    if (o.etat === 'ignoree' || o.payeur !== 'societe') continue;
    const l = du(o.cle.split('|')[1]!.slice(0, 7));
    if (o.tvaCents == null) l.sansTva += 1;
    else l.deductible += o.tvaCents;
  }
  const apres = p.soldeDate ?? ajouterJours(p.aujourdhui, -1);
  const mouvements: Mouvement[] = [];
  let sansTva = 0;
  for (const [mois, l] of [...parMois].sort(([a], [b]) => a.localeCompare(b))) {
    const date = `${moisSuivant(mois)}-${String(JOUR_PAIEMENT_TVA).padStart(2, '0')}`;
    if (date <= apres || date > p.fin) continue;
    sansTva += l.sansTva;
    const due = l.collectee - l.deductible;
    if (due <= 0) continue;
    mouvements.push({
      date,
      sens: 'sortie',
      libelle: 'TVA à reverser',
      montantCents: due,
      nature: 'depense',
      ref: `tva:${mois}`,
      estime: true,
      note: 'TVA du mois, estimation (exigibilité à confirmer avec le comptable)',
    });
  }
  return { mouvements, sansTva };
}
