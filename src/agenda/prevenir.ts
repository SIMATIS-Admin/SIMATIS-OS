import { echapper } from '../mail/gabarit.js';
import { jourDe } from '../pilotage/realisees.js';
import { PARIS } from './fuseau.js';
import type { LigneEvenement } from './schema.js';

export type Horaire = Pick<LigneEvenement, 'debut' | 'fin' | 'journee' | 'lieu' | 'lienVisio'>;
// `avant` null : nouveau rendez-vous. `apres` null : annulé.
export type Changement = { avant: Horaire | null; apres: Horaire | null; serie: boolean };

const heure = (d: Date) => {
  const [h, m] = d
    .toLocaleTimeString('fr-FR', { hour: 'numeric', minute: '2-digit', timeZone: PARIS })
    .split(':');
  return `${Number(h)} h${m === '00' ? '' : ` ${m}`}`;
};
const jour = (d: Date) =>
  d
    .toLocaleDateString('fr-FR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      timeZone: PARIS,
    })
    .replace(/ 1 /, ' 1er ');
const quand = (h: Horaire) => (h.journee ? jour(h.debut) : `${jour(h.debut)} à ${heure(h.debut)}`);

function phrase({ avant, apres, serie }: Changement): string {
  const nom = serie ? 'Notre rendez-vous régulier' : 'Notre rendez-vous';
  const suite = serie ? ', et les suivants avec lui' : '';
  if (!avant) return `Je vous confirme notre rendez-vous du ${quand(apres!)}.`;
  const lui = `${nom} du ${quand(avant)}`;
  if (!apres) return `${lui} est annulé${suite}.`;
  const memeJour = jourDe(avant.debut) === jourDe(apres.debut);
  if (memeJour && avant.journee && apres.journee) {
    // La fin est exclue : le dernier jour est celui d'avant.
    const dernier = jour(new Date(apres.fin.getTime() - 1));
    return dernier === jour(apres.debut)
      ? `${lui} ne durera qu’une journée${suite}.`
      : `${lui} durera jusqu’au ${dernier}${suite}.`;
  }
  if (!memeJour || avant.journee || apres.journee)
    return `${lui} est déplacé au ${quand(apres)}${suite}.`;
  if (avant.debut.getTime() === apres.debut.getTime())
    return jourDe(apres.debut) === jourDe(apres.fin)
      ? `${lui} se terminera à ${heure(apres.fin)}${suite}.`
      : `${lui} se terminera le ${jour(apres.fin)} à ${heure(apres.fin)}${suite}.`;
  const sens = apres.debut < avant.debut ? 'avancé' : 'repoussé';
  return `${lui} est ${sens} à ${heure(apres.debut)} le même jour${suite}.`;
}

function objet({ avant, apres }: Changement): string {
  if (!avant) return `Rendez-vous du ${quand(apres!)}`;
  if (!apres) return `Rendez-vous du ${quand(avant)} annulé`;
  return avant.debut.getTime() === apres.debut.getTime()
    ? `Rendez-vous du ${quand(avant)} : nouvelle ${apres.journee ? 'date' : 'heure'} de fin`
    : `Rendez-vous déplacé au ${quand(apres)}`;
}

// Le changement seul. Le titre de l'agenda, écrit pour Marc, n'y est pas.
export function mailDe(c: Changement, bonjour: string): { objet: string; corps: string } {
  const ou = c.avant ? null : c.apres;
  const lignes = [
    bonjour,
    phrase(c),
    ...(ou?.lieu ? [`Lieu : ${echapper(ou.lieu)}`] : []),
    ...(ou?.lienVisio
      ? [`Visio : <a href="${echapper(ou.lienVisio)}">${echapper(ou.lienVisio)}</a>`]
      : []),
    'Bien à vous,',
  ];
  return { objet: objet(c), corps: lignes.map((l) => `<p>${l}</p>`).join('') };
}
