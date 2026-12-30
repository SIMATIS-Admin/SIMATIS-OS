import { bouton, echapper } from '../mail/gabarit.js';
import { jourDe } from '../pilotage/realisees.js';
import { rythmeDit } from '../visio/invitation.js';
import { PARIS } from './fuseau.js';
import { repetitionDe } from './ical.js';
import type { LigneEvenement } from './schema.js';
import type { MaReponse } from './types.js';

export type Horaire = Pick<LigneEvenement, 'debut' | 'fin' | 'journee' | 'lieu' | 'lienVisio'> &
  Partial<Pick<LigneEvenement, 'regle'>>;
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

// « , puis chaque semaine jusqu’au 24 juin 2027 »
function rythme(h: Horaire, serie: boolean): string {
  if (!serie) return '';
  const r = repetitionDe(h.regle ?? null);
  return `, ${r ? rythmeDit(r.rythme, r.jusquau) : 'puis les dates suivantes'}`;
}

function phrase({ avant, apres, serie }: Changement): string {
  const nom = serie ? 'Notre rendez-vous régulier' : 'Notre rendez-vous';
  const suite = serie ? ', et les suivants avec lui' : '';
  if (!avant)
    return `Je vous confirme ${nom.toLowerCase()} du ${quand(apres!)}${rythme(apres!, serie)}.`;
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
    ...(ou?.lienVisio ? [`Visio : ${lien(ou.lienVisio)}`] : []),
    'Bien à vous,',
  ];
  return { objet: objet(c), corps: lignes.map((l) => `<p>${l}</p>`).join('') };
}

const lien = (adresse: string) => `<a href="${echapper(adresse)}">${echapper(adresse)}</a>`;
function periode(h: Horaire): string {
  if (h.journee) {
    const [premier, dernier] = [jour(h.debut), jour(new Date(h.fin.getTime() - 1))];
    return premier === dernier ? premier : `du ${premier} au ${dernier}`;
  }
  const fin = jourDe(h.debut) === jourDe(h.fin) ? 'à' : `au ${jour(h.fin)},`;
  return `${jour(h.debut)}, ${heure(h.debut)} ${fin} ${heure(h.fin)}`;
}

// Le mail que Marc a relu, puis ce qui doit rester juste quoi qu'il ait écrit : la salle et la date.
export function corpsDuPilote(texte: string, { avant, apres, serie }: Changement): string {
  const h = (apres ?? avant)!;
  const paragraphes = texte
    .trim()
    .replace(/(\d) h(?: (\d\d))?(?!\p{L}|\d)/gu, (_, heure, minutes) =>
      minutes ? `${heure}\u00a0h\u00a0${minutes}` : `${heure}\u00a0h`,
    )
    .split(/\n\s*\n/)
    .map((p) => `<p>${echapper(p.trim()).replace(/\n/g, '<br>')}</p>`);
  const date = (periode(h) + rythme(h, serie)).replace(/^./, (l) => l.toUpperCase());
  return [
    ...paragraphes,
    ...(h.lienVisio ? [bouton('Rejoindre la visio', h.lienVisio)] : []),
    `<p>${date}${h.lienVisio ? `<br>${lien(h.lienVisio)}` : ''}</p>`,
  ].join('');
}

const REPONDU: Record<MaReponse, { objet: string; phrase: (quand: string) => string }> = {
  oui: { objet: 'Accepté', phrase: (q) => `C’est noté pour ${q}.` },
  peut_etre: {
    objet: 'À confirmer',
    phrase: (q) =>
      `Je ne sais pas encore si je serai disponible ${q}. Je vous le confirme dès que possible.`,
  },
  non: {
    objet: 'Refusé',
    phrase: (q) => `Je ne serai malheureusement pas disponible ${q}.`,
  },
};
// La réponse à une invitation, pour l'organisateur.
export function mailDeReponse(
  reponse: MaReponse,
  e: Horaire & { titre: string; serie: boolean },
  bonjour: string,
): { objet: string; corps: string } {
  const { objet, phrase } = REPONDU[reponse];
  const q = e.serie ? `nos rendez-vous à partir du ${quand(e)}` : `le ${quand(e)}`;
  const lignes = [bonjour, phrase(reponse !== 'oui' && e.serie ? `pour ${q}` : q), 'Bien à vous,'];
  return {
    objet: `${objet} : ${e.titre || 'votre invitation'}`,
    corps: lignes.map((l) => `<p>${l}</p>`).join(''),
  };
}
