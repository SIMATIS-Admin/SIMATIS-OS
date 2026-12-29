// Ce que dit le Cockpit d'un client : la phrase en tête, et les mots de chaque action du plan.
import type { ActionDuPlan, CockpitClient } from '../../api.js';
import { jourParis } from '../taches/creneaux.js';
import { nomCourt } from './journee.js';
import { titreLigne, type LigneCockpit, type Lot } from './lots.js';
import { arrondir, duree, heureLisible, jourEnLettres } from './outils.js';
import type { Phrase } from './phrase.js';

export const lienDuPlan = (slug: string, plan: string) => `#/${slug}/plan-action/ouvrir/${plan}`;

// Chez un client, son nom n'apprend rien : seul compte l'objet du rendez-vous.
export const objetDuRdv = (titre: string) => {
  const { nom, motif } = nomCourt(titre);
  return motif ?? (nom === titre.replace(/\s+/g, ' ').trim() ? nom : 'Rendez-vous');
};

// On ne presse que le client, et seulement quand l'action n'avance plus.
export const aRelancer = (a: ActionDuPlan) =>
  a.qui?.camp === 'client' && (a.retard > 0 || a.bloquee);
export const texteRelancer = (a: ActionDuPlan) =>
  a.qui?.prenom ? `Relancer ${a.qui.prenom}` : 'Relancer';

const leJour = (jour: string) => jourEnLettres(jour, { day: 'numeric', month: 'long' });

export const detailAction = ({ qui, fin }: ActionDuPlan) =>
  `${qui ? (qui.camp === 'pilote' ? 'Vous' : qui.nom) : 'Sans responsable'}, ${
    fin ? `pour le ${leJour(fin)}` : 'sans date'
  }`;

export const messageDeRelance = ({ qui, titre, fin }: ActionDuPlan) =>
  [
    qui?.prenom ? `Bonjour ${qui.prenom},` : 'Bonjour,',
    `Nous avions prévu «\u00a0${titre}\u00a0»${fin ? ` pour le ${leJour(fin)}` : ''}. Où en êtes-vous\u00a0?`,
    'Si quelque chose vous bloque, dites-le-moi et nous regardons ensemble.',
    'Bonne journée,',
  ].join('\n\n');

// Un instant (rendez-vous) ou un jour (jalon) : l'heure aujourd'hui, la date ensuite.
export const quandDate = (date: string, aujourdhui: string) => {
  const entier = date.length === 10;
  const jour = entier ? date : jourParis(date);
  if (jour === aujourdhui) return entier ? "aujourd'hui" : heureLisible(date);
  return jourEnLettres(jour, { weekday: 'short', day: 'numeric', month: 'short' });
};

type Sujet = { titre: string; seul: string | null; ensuite: string; bouton: Phrase['bouton'] };

// La phrase : le premier sujet qui attend, et le deuxième dessous. Le bouton ouvre le premier.
export function phraseDuClient({
  slug,
  nom,
  maintenant,
  rdv,
  plan,
  lots,
  lignes,
  aPreparer,
}: {
  slug: string;
  nom: string;
  maintenant: number;
  rdv: CockpitClient['rdv'];
  plan: CockpitClient['plan'];
  lots: Lot[];
  lignes: LigneCockpit[];
  // Relances que Claude doit encore écrire.
  aPreparer: number;
}): Phrase {
  const sujets: Sujet[] = [];

  const prochain = rdv.find((r) => Date.parse(r.fin) > maintenant);
  if (prochain) {
    const objet = objetDuRdv(prochain.titre);
    const titre =
      Date.parse(prochain.debut) <= maintenant
        ? `${objet}, jusqu'à ${heureLisible(prochain.fin)}`
        : `${objet} à ${heureLisible(prochain.debut)}`;
    sujets.push({
      titre,
      seul: null,
      ensuite: `${titre}.`,
      bouton: prochain.lien
        ? { texte: 'Ouvrir la fiche', geste: { genre: 'lien', lien: prochain.lien } }
        : null,
    });
  }

  if (plan && plan.retards > 0) {
    const titre =
      plan.retards > 1
        ? `${plan.retards} actions du plan ont pris du retard`
        : 'Une action du plan a pris du retard';
    const seule = plan.retards === 1 ? plan.actions.find((a) => a.retard > 0) : undefined;
    sujets.push({
      titre,
      seul: seule ? `« ${seule.titre} », ${detailAction(seule)}.` : null,
      ensuite: `${titre}.`,
      bouton:
        seule && aRelancer(seule)
          ? { texte: texteRelancer(seule), geste: { genre: 'action', id: seule.id } }
          : {
              texte: 'Voir le plan',
              geste: { genre: 'lien', lien: lienDuPlan(slug, plan.id) },
            },
    });
  }

  const [lot, ...autres] = lots;
  if (lot) {
    const total = lots.reduce((n, l) => n + l.minutes, 0);
    sujets.push({
      titre: lot.titre,
      seul: autres.length > 0 ? `Tout valider prend ${duree(arrondir(total))} environ.` : null,
      ensuite:
        autres.length === 0
          ? `${lot.titre}.`
          : `${lot.titre}, et ${autres.length > 1 ? `${autres.length} autres choses` : 'une autre chose'} à valider.`,
      bouton: { texte: 'Commencer', geste: { genre: 'lot', lot } },
    });
  }

  const taches = lignes.reduce((n, l) => n + (l.genre === 'mails' ? l.taches.length : 1), 0);
  if (taches > 0) {
    // Sans personne liée, un groupe de mails n'ouvre rien : ses tâches se traitent une à une.
    const premiere = lignes.find((l) => l.genre !== 'mails' || l.mail !== 'autre');
    sujets.push({
      titre: taches > 1 ? `${taches} tâches vous attendent` : 'Une tâche vous attend',
      seul: premiere
        ? `${taches > 1 ? 'Commencez par ' : ''}« ${titreLigne(premiere)} », ${duree(premiere.minutes)}.`
        : null,
      ensuite: `${taches > 1 ? `${taches} tâches` : 'Une tâche'} à faire aujourd'hui.`,
      bouton: premiere ? { texte: 'Commencer', geste: { genre: 'ligne', ligne: premiere } } : null,
    });
  }

  const [premier, deuxieme] = sujets;
  if (premier)
    return {
      titre: premier.titre,
      sous: deuxieme ? deuxieme.ensuite : premier.seul,
      bouton: premier.bouton,
    };
  return {
    titre: `Rien ne vous attend chez ${nom}`,
    sous:
      aPreparer > 0
        ? `Claude doit encore préparer ${aPreparer > 1 ? `${aPreparer} relances` : 'une relance'}.`
        : null,
    bouton: null,
  };
}
