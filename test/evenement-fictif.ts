import { ecrivainIcs, type Depot } from '../src/agenda/ecriture.js';
import {
  ModifieAilleurs,
  type AgendaLu,
  type AgendaOuvert,
  type EvenementLu,
  type LectureAgenda,
  type ObjetLu,
} from '../src/agenda/types.js';

export const evenementFictif = (cle: string, plus: Partial<EvenementLu> = {}): EvenementLu => {
  const debut = plus.debut ?? new Date('2027-01-12T09:00:00Z');
  return {
    cle,
    uid: `${cle}@acme.example`,
    occurrence: '',
    titre: `Point ${cle}`,
    description: null,
    lieu: null,
    debut,
    fin: new Date(debut.getTime() + 3_600_000),
    journee: false,
    occupe: true,
    organisateur: null,
    invites: [],
    maReponse: null,
    lienVisio: null,
    lien: null,
    couleur: null,
    regle: null,
    rappelMin: null,
    idOs: null,
    version: '1',
    ...plus,
  };
};

export const agendaFictif = (cle: string, plus: Partial<AgendaLu> = {}): AgendaLu => ({
  cle,
  nom: `Agenda ${cle}`,
  couleur: '#1f3a68',
  droits: 'modification',
  principal: false,
  aMoi: true,
  genre: 'simple',
  ...plus,
});

// Un fournisseur dont l'essai change le contenu à la main.
export function fausseSource(fournisseur: AgendaOuvert['fournisseur'] = 'google') {
  // Ce que l'OS y a écrit, ou ce que l'essai y pose comme si un téléphone l'avait fait.
  const fichiers = new Map<string, ObjetLu>();
  let version = 0;
  // Le prochain retrait échoue : refusé, ou fait sans que la réponse arrive.
  const pannes = { retrait: null as 'refus' | 'reponse perdue' | null };
  const depot: Depot = {
    lire: (cle) => Promise.resolve(fichiers.get(cle) ?? null),
    poser(cle, ics, attendue) {
      if ((fichiers.get(cle)?.version ?? null) !== attendue)
        return Promise.reject(new ModifieAilleurs());
      const o = { cle, ics, version: `v${(version += 1)}` };
      fichiers.set(cle, o);
      return Promise.resolve(o);
    },
    retirer(cle, attendue) {
      if (fichiers.get(cle)?.version !== attendue) return Promise.reject(new ModifieAilleurs());
      const panne = pannes.retrait;
      pannes.retrait = null;
      if (panne !== 'refus') fichiers.delete(cle);
      return panne ? Promise.reject(new Error('Panne fictive')) : Promise.resolve();
    },
  };
  const contenu = new Map<string, LectureAgenda | Error>();
  const demandes: { agenda: string; repere: string | null; connus: string[] }[] = [];
  const etat = { agendas: [] as AgendaLu[] };
  const source: AgendaOuvert = {
    ...ecrivainIcs(depot),
    fournisseur,
    adresses: () => Promise.resolve(['moi@exemple.example']),
    agendas: () => Promise.resolve(etat.agendas),
    lire(agenda, { repere, connus }) {
      demandes.push({ agenda, repere, connus: [...connus.keys()].sort() });
      const l = contenu.get(agenda) ?? { evenements: [] };
      return l instanceof Error ? Promise.reject(l) : Promise.resolve(l);
    },
  };
  return { source, contenu, demandes, etat, fichiers, pannes };
}
