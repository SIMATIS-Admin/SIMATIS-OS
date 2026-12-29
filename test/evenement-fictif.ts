import type { AgendaLu, EvenementLu, LectureAgenda, SourceAgenda } from '../src/agenda/types.js';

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
export function fausseSource(fournisseur: SourceAgenda['fournisseur'] = 'google') {
  const contenu = new Map<string, LectureAgenda | Error>();
  const demandes: { agenda: string; repere: string | null; connus: string[] }[] = [];
  const etat = { agendas: [] as AgendaLu[] };
  const source: SourceAgenda = {
    fournisseur,
    adresses: () => Promise.resolve(['moi@exemple.example']),
    agendas: () => Promise.resolve(etat.agendas),
    lire(agenda, { repere, connus }) {
      demandes.push({ agenda, repere, connus: [...connus.keys()].sort() });
      const l = contenu.get(agenda) ?? { evenements: [] };
      return l instanceof Error ? Promise.reject(l) : Promise.resolve(l);
    },
  };
  return { source, contenu, demandes, etat };
}
