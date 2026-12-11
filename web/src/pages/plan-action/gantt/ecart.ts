import type { DateContratPlan, PlanActionDetail, PlanComplet } from '../../../api.js';
import { jourIndex } from './calcul.js';

export type EcartAction = {
  actionId: string;
  ref: string;
  titre: string;
  // Jours calendaires : positif = repoussé par rapport à la référence, négatif = avancé.
  debutJours: number;
  finJours: number;
  reference: { debut: string; fin: string };
};

export type EcartPlan = {
  decalees: EcartAction[];
  ajoutees: PlanActionDetail[];
  retirees: number;
  identique: boolean;
};

// Le plan d'aujourd'hui comparé à la version de référence. Une action placée d'un seul côté n'est
// pas un décalage : il n'y a rien à comparer.
export function ecartReference(actuel: PlanComplet, reference: PlanComplet | null): EcartPlan {
  if (!reference) return { decalees: [], ajoutees: [], retirees: 0, identique: true };
  const avant = new Map(reference.actions.map((a) => [a.id, a]));
  const decalees: EcartAction[] = [];
  const ajoutees: PlanActionDetail[] = [];
  for (const a of actuel.actions) {
    const ref = avant.get(a.id);
    if (!ref) {
      ajoutees.push(a);
      continue;
    }
    if (!a.debut || !a.fin || !ref.debut || !ref.fin) continue;
    const debutJours = jourIndex(a.debut) - jourIndex(ref.debut);
    const finJours = jourIndex(a.fin) - jourIndex(ref.fin);
    if (debutJours === 0 && finJours === 0) continue;
    decalees.push({
      actionId: a.id,
      ref: a.ref,
      titre: a.titre,
      debutJours,
      finJours,
      reference: { debut: ref.debut, fin: ref.fin },
    });
  }
  const presentes = new Set(actuel.actions.map((a) => a.id));
  const retirees = reference.actions.filter((a) => !presentes.has(a.id)).length;
  return {
    decalees,
    ajoutees,
    retirees,
    identique: decalees.length === 0 && ajoutees.length === 0 && retirees === 0,
  };
}

export type Depassement = { dateId: string; actionId: string; ref: string; jours: number };

const TERMINEES = ['faite', 'abandonnee'];

// Une action liée à une date du contrat qui finit après cette date et qui n'est pas terminée.
export function depassementsContrat(actuel: PlanComplet, dates: DateContratPlan[]): Depassement[] {
  const resultat: Depassement[] = [];
  for (const d of dates) {
    const a = d.actionId ? actuel.actions.find((x) => x.id === d.actionId) : undefined;
    if (!a?.fin || TERMINEES.includes(a.statut)) continue;
    const jours = jourIndex(a.fin) - jourIndex(d.date);
    if (jours > 0) resultat.push({ dateId: d.id, actionId: a.id, ref: a.ref, jours });
  }
  return resultat;
}
