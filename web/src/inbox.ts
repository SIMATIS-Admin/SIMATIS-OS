import { request, type ResultatLot, type SujetVue, type TypeSujet } from './api.js';

// Les gestes du nouvel écran Inbox. Un rangement se défait par son lot, tel qu'il était.
export type LigneARanger = { id: string } & (
  | { rangement: 'tache'; titre?: string; echeance?: string | null }
  | { rangement: 'attente'; jusqua: string }
  | { rangement: 'sans_suite' | 'fait' | 'garder' }
);
export type Correction = {
  titre?: string;
  type?: Exclude<TypeSujet, 'a_valider'>;
  contactId?: string | null;
  entrepriseId?: string | null;
  echeance?: string | null;
  suivi?: boolean;
  ouverte?: true;
  brouillon?: string | null;
  copiee?: boolean;
};

const envoyer = <T>(method: 'POST' | 'PATCH', slug: string, suite: string, corps: unknown) =>
  request<T>(`/api/i/${encodeURIComponent(slug)}/${suite}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(corps),
  });

// `slug` : l'espace ouvert. Mon activité range aussi les entrées de ses mandats.
export const rangerSujets = (slug: string, lignes: LigneARanger[]) =>
  envoyer<ResultatLot & { lot: string }>('POST', slug, 'inbox/ranger', { lignes });
export const remettreSujets = (slug: string, cible: { ids: string[] } | { lot: string }) =>
  envoyer<ResultatLot & { tachesGardees: number }>('POST', slug, 'inbox/remettre', cible);
// null : de retour tout de suite.
export const attendreSujets = (slug: string, ids: string[], jusqua: string | null) =>
  envoyer<ResultatLot>('POST', slug, 'inbox/attente', { ids, jusqua });
// Une correction se fait dans l'espace de l'entrée.
export const corrigerSujet = (s: SujetVue, correction: Correction) =>
  envoyer<SujetVue>(
    'PATCH',
    s.instance.slug,
    `sujets/${encodeURIComponent(s.id)}/corriger`,
    correction,
  );
