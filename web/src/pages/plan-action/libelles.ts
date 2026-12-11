import type {
  CampPlan,
  NaturePlan,
  PlanActeurLigne,
  PlanResponsabiliteLigne,
  RolePlan,
  StatutActionPlan,
  StatutPlan,
  TypeJalonPlan,
} from '../../api.js';

export const STATUTS_PLAN: Record<StatutPlan, string> = {
  brouillon: 'Brouillon',
  valide: 'Validé',
  envoye: 'Envoyé (figé)',
  actif: 'Actif',
  clos: 'Clos',
};
// Les statuts que chaque nature de plan peut prendre (le serveur contrôle aussi les passages).
export const STATUTS_PAR_NATURE: Record<NaturePlan, StatutPlan[]> = {
  commercial: ['brouillon', 'valide', 'envoye'],
  formel: ['brouillon', 'valide', 'actif', 'clos'],
};
export const MESSAGE_FIGE = 'Le plan commercial est envoyé : ce qui a été vendu ne change plus.';
export const NATURES_PLAN: Record<NaturePlan, string> = {
  commercial: 'Plan commercial',
  formel: 'Plan formel',
};
export const STATUTS_ACTION: Record<StatutActionPlan, string> = {
  a_venir: 'À venir',
  en_cours: 'En cours',
  faite: 'Faite',
  bloquee: 'Bloquée',
  abandonnee: 'Abandonnée',
};
export const CAMPS: Record<CampPlan, string> = {
  simatis: 'SIMATIS',
  client: 'Client',
  tiers: 'Tiers',
};
export const ROLES: Record<RolePlan, string> = {
  R: 'R : réalise',
  A: 'A : décide',
  C: 'C : consulté',
  I: 'I : informé',
};
export const TYPES_JALON: Record<TypeJalonPlan, string> = {
  jalon: 'Jalon',
  revue: 'Revue',
  bilan: 'Bilan',
  decision: 'Décision',
};

export const PRIVE = 'Privé — jamais partagé avec le client';

const ORDRE_ROLE: RolePlan[] = ['R', 'A', 'C', 'I'];
const jourCourt = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

// « R : Consultant SIMATIS · A : Dirigeant Fictif » ; une période s'écrit à la suite quand il y en a une.
export function resumeResponsables(
  responsabilites: PlanResponsabiliteLigne[],
  acteurs: PlanActeurLigne[],
): string {
  return [...responsabilites]
    .sort(
      (a, b) =>
        ORDRE_ROLE.indexOf(a.role) - ORDRE_ROLE.indexOf(b.role) ||
        (a.du ?? '').localeCompare(b.du ?? ''),
    )
    .map((r) => {
      const nom = acteurs.find((a) => a.id === r.acteurId)?.libelle ?? 'Acteur supprimé';
      const periode =
        r.du || r.au
          ? ` (${r.du ? `du ${jourCourt(r.du)}` : ''}${r.du && r.au ? ' ' : ''}${r.au ? `au ${jourCourt(r.au)}` : ''})`
          : '';
      return `${r.role} : ${nom}${periode}`;
    })
    .join(' · ');
}
