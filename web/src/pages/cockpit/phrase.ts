// La phrase en tête du Cockpit : le temps qu'il reste, ce qu'on peut en faire, et ce qu'ouvre
// « Commencer ». Le bouton fait toujours ce que la phrase annonce.
import type { CreneauCockpit } from '../../api.js';
import { nomCourt } from './journee.js';
import { titreLigne, type LigneCockpit, type Lot } from './lots.js';
import { arrondir, duree, heureLisible } from './outils.js';
import { fenetreDeTemps, MINUTE } from './temps.js';

const PROCHE = 15;
// De quoi finir et se connecter avant le rendez-vous.
const MARGE = 3;
// En dessous, entamer quelque chose de plus long ne vaut pas la peine.
const ENTAMER = 10;

export type Geste =
  | { genre: 'lot'; lot: Lot }
  | { genre: 'ligne'; ligne: LigneCockpit }
  // Une action du plan d'un client, à relancer.
  | { genre: 'action'; id: string }
  | { genre: 'lien'; lien: string };
export type Phrase = {
  titre: string;
  sous: string | null;
  bouton: { texte: string; geste: Geste } | null;
  // Plus rien à faire ni à préparer, et plus aucun rendez-vous.
  termine?: true;
};
export type EntreesPhrase = {
  agenda: CreneauCockpit[];
  agendaLu: boolean;
  maintenant: number;
  lots: Lot[];
  priorites: LigneCockpit[];
  // Relances que Claude doit encore écrire.
  aPreparer: number;
  // Choses faites aujourd'hui.
  faits: number;
  // Une tâche est en cours : son bandeau tient lieu de bouton.
  enCours: boolean;
};

// « 40 minutes », « 2 h 20 ».
const enToutes = (exactes: number) => {
  const minutes = arrondir(exactes);
  return minutes < 60 ? `${minutes} minute${minutes > 1 ? 's' : ''}` : duree(minutes);
};
const nomDe = (r: CreneauCockpit) => nomCourt(r.titre).nom;

export function phrase({
  agenda,
  agendaLu,
  maintenant,
  lots,
  priorites,
  aPreparer,
  faits,
  enCours,
}: EntreesPhrase): Phrase {
  const temps = fenetreDeTemps(agendaLu ? agenda : [], maintenant);
  const { enRdv, enchaine, prochain, minutes } = temps;
  const vide = lots.length === 0 && priorites.length === 0 && !enCours;

  if (vide && agendaLu && !enRdv && !prochain && aPreparer === 0)
    return {
      titre: faits > 0 ? "C'est terminé pour aujourd'hui" : "Rien ne vous attend aujourd'hui",
      sous: faits > 0 ? (faits > 1 ? `${faits} choses faites.` : 'Une chose faite.') : null,
      bouton: null,
      termine: true,
    };

  const titre = (() => {
    if (!agendaLu) return 'Votre journée';
    if (enRdv) return `${nomDe(enRdv)}, jusqu'à ${heureLisible(enRdv.fin)}`;
    if (prochain && minutes !== null)
      return minutes > PROCHE
        ? `${enToutes(minutes)} devant vous avant ${nomDe(prochain)}`
        : `${nomDe(prochain)} dans ${enToutes(minutes)}`;
    return `${agenda.some((r) => !r.reserve) ? 'Plus de' : 'Aucun'} rendez-vous aujourd'hui`;
  })();
  if (enCours) return { titre, sous: null, bouton: null };

  const fiche = (r: CreneauCockpit | null): Phrase['bouton'] =>
    r?.lien ? { texte: 'Ouvrir la fiche', geste: { genre: 'lien', lien: r.lien } } : null;
  if (enRdv)
    return {
      titre,
      sous: enchaine
        ? `Ensuite, ${nomDe(enchaine)}. Libre à partir de ${heureLisible(temps.libreA)}.`
        : minutes === null
          ? "Ensuite, plus de rendez-vous aujourd'hui."
          : `Ensuite, ${enToutes(minutes)} devant vous.`,
      bouton: fiche(enRdv),
    };

  const commencer = (sous: string, geste: Geste): Phrase => ({
    titre,
    sous,
    bouton: { texte: 'Commencer', geste },
  });
  const libre = minutes === null ? Infinity : minutes - MARGE;
  // Sans personne liée, un groupe de mails n'ouvre rien : ses tâches se traitent une à une.
  const ouvrables = priorites.filter((l) => l.genre !== 'mails' || l.mail !== 'autre');
  const tient = (x: { minutes: number }) => x.minutes <= libre;
  const cite = (l: LigneCockpit) => `« ${titreLigne(l)} »`;

  for (const l of ouvrables)
    if (l.genre !== 'mails' && l.urgence === 'heure' && l.echeance && tient(l))
      if (Date.parse(l.echeance) - maintenant <= PROCHE * MINUTE)
        return commencer(`À ${heureLisible(l.echeance)} : ${cite(l)}.`, {
          genre: 'ligne',
          ligne: l,
        });

  const entier = lots.find(tient);
  if (entier) {
    const total = lots.reduce((n, l) => n + l.minutes, 0);
    return commencer(
      lots.length > 1 && total <= libre
        ? `Tout valider prend ${enToutes(total)} environ, en commençant par ${entier.titre}.`
        : `Commencez par ${entier.titre}, ${duree(arrondir(entier.minutes))} environ.`,
      { genre: 'lot', lot: entier },
    );
  }
  const [lot] = lots;
  if (lot && libre >= ENTAMER)
    return commencer(`Le temps d'avancer sur ${lot.titre}.`, { genre: 'lot', lot });

  const ligne = ouvrables.find(tient);
  if (ligne)
    return commencer(`Commencez par ${cite(ligne)}, ${duree(ligne.minutes)} environ.`, {
      genre: 'ligne',
      ligne,
    });
  const [longue] = ouvrables;
  if (longue && libre >= ENTAMER)
    return commencer(`Le temps d'avancer sur ${cite(longue)}.`, { genre: 'ligne', ligne: longue });

  const [reste] = priorites;
  const sous = (() => {
    if (reste)
      return ouvrables.length > 0 || libre < ENTAMER
        ? 'Trop court pour commencer autre chose.'
        : `Il vous reste ${cite(reste)}.`;
    if (lots.length > 0) return 'Trop court pour commencer autre chose.';
    if (aPreparer > 0)
      return `Il ne reste ${aPreparer > 1 ? `que ${aPreparer} relances` : "qu'une relance"} à préparer par Claude.`;
    return prochain ? "Plus rien à faire d'ici là." : 'Plus rien à faire dans vos listes.';
  })();
  return { titre, sous, bouton: fiche(prochain) };
}
