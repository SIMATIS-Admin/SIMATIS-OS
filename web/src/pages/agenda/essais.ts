import type { EvenementVu, FicheEvenement, PeriodeAgenda } from '../../agenda.js';
import type { AgendaOs, SemaineTaches, TacheVue } from '../../api.js';

// Données fictives des essais de l'écran.
export const agendaFictif = (id: string, plus: Partial<AgendaOs> = {}): AgendaOs => ({
  id,
  fournisseur: 'google',
  sorte: 'moi',
  nom: id,
  nomOrigine: null,
  couleur: null,
  droits: 'modification',
  principal: false,
  affiche: true,
  suivi: false,
  genre: 'simple',
  erreur: null,
  site: null,
  attente: false,
  supprimable: false,
  ...plus,
});
export const MARC = agendaFictif('marc', { nom: 'Marc', principal: true, suivi: true });
export const PIERRE = agendaFictif('pierre', {
  nom: 'Pierre',
  sorte: 'relie',
  couleur: '#656a17',
});

export const evenement = (id: string, plus: Partial<EvenementVu> = {}): EvenementVu => ({
  id,
  rdvId: `rdv-${id}`,
  agendaId: 'marc',
  aussi: [],
  titre: `Rendez-vous ${id}`,
  client: null,
  motif: null,
  debut: '2027-01-06T10:00:00.000Z',
  fin: '2027-01-06T11:00:00.000Z',
  journee: false,
  lieu: null,
  lienVisio: null,
  serie: false,
  reserve: false,
  occupe: true,
  statut: 'rdv',
  maReponse: null,
  invites: null,
  modifiable: true,
  organise: true,
  version: `v-${id}`,
  ...plus,
});
export const BOREAL = evenement('boreal', {
  titre: 'V - Boréal Énergie x SIMATIS - Point d’étape',
  client: { nom: 'Boréal Énergie', fond: '#1f62b0' },
  motif: 'Point d’étape',
  lienVisio: 'https://visio.exemple.example/salle',
  invites: { total: 1, oui: 1, non: 0 },
});
export const ficheDe = (e: EvenementVu, plus: Partial<FicheEvenement> = {}): FicheEvenement => ({
  ...e,
  agenda: { id: 'marc', nom: 'Marc', sorte: 'moi', fournisseur: 'google' },
  description: null,
  organisateur: null,
  participants: [],
  repetition: null,
  rappelMin: null,
  lien: null,
  liens: { contacts: [], entreprises: [], affaires: [] },
  compteRendu: false,
  aConvertir: false,
  ...plus,
});

export const tache = (id: string, plus: Partial<TacheVue> = {}): TacheVue => ({
  id,
  titre: `Tâche ${id}`,
  notes: null,
  canal: 'tache',
  type: 'tache',
  avecHeure: false,
  dureeMinutes: null,
  occupe: false,
  echeance: null,
  fait: false,
  origine: 'os',
  contact: null,
  opportunite: null,
  ...plus,
});
export const periode = (
  evenements: EvenementVu[],
  agendas: AgendaOs[] = [MARC, PIERRE],
): PeriodeAgenda => ({
  etat: 'ok',
  releveLe: '2027-01-06T09:00:00.000Z',
  agendas,
  evenements,
  questions: [],
});
export const semaineTaches = (plus: Partial<SemaineTaches> = {}): SemaineTaches => ({
  taches: [],
  enRetard: [],
  sansEcheance: [],
  rdv: [],
  rdvEtat: 'ok',
  hubspot: false,
  ecrit: true,
  instances: [{ slug: 'simatis', nom: 'SIMATIS', couleur: null }],
  ...plus,
});
