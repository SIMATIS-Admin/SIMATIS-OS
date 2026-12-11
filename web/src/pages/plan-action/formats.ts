import type { SuiviPlan } from '../../api.js';

// « AAAA-MM-JJ » devient « JJ/MM/AAAA » sans passer par un fuseau : un jour de planning n'a pas d'heure.
export const jour = (iso: string) => iso.split('-').reverse().join('/');
export const retard = (n: number) => `${n} jour${n > 1 ? 's' : ''} de retard`;
export const avancement = (av: SuiviPlan['avancement']) =>
  `${av.faites} action${av.faites > 1 ? 's' : ''} faite${av.faites > 1 ? 's' : ''} sur ${av.total} (${av.pourcentage} %)`;
