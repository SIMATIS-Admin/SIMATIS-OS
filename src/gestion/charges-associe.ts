import { and, gte, isNull, eq, lte } from 'drizzle-orm';
import type { Executor } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { ajouterJours } from './dates.js';
import { etatIkMois, lireConfigIk } from './ik.js';
import type { OccurrenceRevenu } from './revenus.js';
import { gestionIkTrajets } from './schema.js';
import { moisSuivant, type OccurrenceVue } from './service.js';
import type { Mouvement } from './tresorerie.js';

const dernierJourDuMois = (mois: string) => {
  const [a, m] = mois.split('-').map(Number) as [number, number];
  return `${mois}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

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

// Une dépense avancée par l'associé (loyer, péage, frais sur justificatif) lui est remboursée en fin de
// mois, TTC : c'est une sortie du compte de la société, que `mouvementsDepenses` ne compte pas. Celles
// d'avant le solde sont supposées déjà remboursées.
export function mouvementsRemboursementsDepenses(
  depenses: OccurrenceVue[],
  p: { soldeDate: string | null; aujourdhui: string; fin: string },
): Mouvement[] {
  const apres = p.soldeDate ?? ajouterJours(p.aujourdhui, -1);
  const mouvements: Mouvement[] = [];
  for (const o of depenses) {
    if (o.etat === 'ignoree' || o.payeur !== 'associe') continue;
    const date = dernierJourDuMois(o.date.slice(0, 7));
    if (date <= apres || date > p.fin) continue;
    mouvements.push({
      date,
      sens: 'sortie',
      libelle: `Remboursement à l'associé : ${o.libelle}`,
      montantCents: o.montantTtcCents,
      nature: 'depense',
      ref: `remboursement:depense:${o.cle}`,
      estime: true,
      note: "Remboursement à l'associé projeté en fin de mois",
    });
  }
  return mouvements;
}

// Les IK des trajets saisis, tant qu'elles ne sont pas remboursées, sortent en fin de mois (ou à la date
// du jour si ce mois est passé). Du 1er janvier de l'année précédente jusqu'à `fin` : le barème est annuel.
// Sans barème validé, `etatIkMois` ne donne aucun montant : rien n'est inventé.
export async function mouvementsRemboursementsIk(
  tx: Executor,
  p: { aujourdhui: string; fin: string },
): Promise<Mouvement[]> {
  // Depuis le 1er janvier de l'année précédente : en janvier, les IK de décembre restent dues.
  const debut = `${Number(p.aujourdhui.slice(0, 4)) - 1}-01-01`;
  const { vehicules } = await lireConfigIk(tx);
  if (vehicules.length === 0) return [];
  const trajets = await tx
    .select({ date: gestionIkTrajets.date, vehiculeId: gestionIkTrajets.vehiculeId })
    .from(gestionIkTrajets)
    .where(
      and(
        eq(gestionIkTrajets.instanceId, currentInstance),
        isNull(gestionIkTrajets.archiveeAt),
        gte(gestionIkTrajets.date, debut),
        lte(gestionIkTrajets.date, p.fin),
      ),
    );
  const mouvements: Mouvement[] = [];
  const faits = new Set<string>();
  for (const t of trajets) {
    const mois = t.date.slice(0, 7);
    const cle = `${mois}:${t.vehiculeId}`;
    if (faits.has(cle)) continue;
    faits.add(cle);
    const etat = await etatIkMois(tx, mois, t.vehiculeId);
    const dus = etat.lignes
      .filter((l) => l.statut !== 'rembourse' && l.indemniteCents != null)
      .reduce((somme, l) => somme + l.indemniteCents!, 0);
    if (dus <= 0) continue;
    const finMois = dernierJourDuMois(mois);
    const date = finMois > p.aujourdhui ? finMois : p.aujourdhui;
    if (date > p.fin) continue;
    mouvements.push({
      date,
      sens: 'sortie',
      libelle: `Remboursement des IK de ${mois}`,
      montantCents: dus,
      nature: 'depense',
      ref: `ik:remboursement:${mois}:${t.vehiculeId}`,
      estime: true,
      note:
        date !== finMois
          ? 'Échéance dépassée, comptée à la date du jour'
          : "IK à rembourser à l'associé en fin de mois",
    });
  }
  return mouvements;
}
