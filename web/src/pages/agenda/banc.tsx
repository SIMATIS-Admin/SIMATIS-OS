import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, vi } from 'vitest';
import type { EvenementVu, FicheEvenement, QuestionAgenda } from '../../agenda.js';
import type { AgendaOs, SignatureProspection } from '../../api.js';
import { Agenda } from './Agenda.js';
import { oublierSaisies } from './useEdition.js';
import { BOREAL, ficheDe, MARC, periode, PIERRE, semaineTaches } from './essais.js';

// L'écran Agenda devant un serveur fictif, pour les essais.
export type Appel = { methode: string; chemin: string; corps: Record<string, unknown> };
type Reponse = { statut?: number; corps: unknown };
const NEUF = {
  appels: [] as Appel[],
  evenements: [] as EvenementVu[],
  agendas: [] as AgendaOs[],
  taches: semaineTaches(),
  fiche: {} as Partial<FicheEvenement>,
  questions: [] as QuestionAgenda[],
  signatures: [] as SignatureProspection[],
  repondre: (() => undefined) as (a: Appel) => Reponse | undefined,
  // Vrai : la réponse n'arrive jamais. Une promesse : elle attend.
  couper: (() => false) as (a: Appel) => boolean | Promise<unknown>,
  etroit: false,
};
export const banc = { ...NEUF };
export const CLAIRE = {
  adresse: 'claire@boreal.example',
  nom: 'Claire Dumont',
  entreprise: 'Boréal Fictive',
};
// La question qu'un geste a remplacée : l'annuler la fait revenir.
let remplacees = new Map<string, QuestionAgenda[]>();

const LUNDI = '2027-01-04';
export const SEMAINE = [4, 5, 6, 7, 8, 9, 10].map((j) => `2027-01-${String(j).padStart(2, '0')}`);
const LARGEUR = 100;

// Comme le vrai serveur : une question reste posée jusqu'à la réponse de Marc.
function tenirLesQuestions({ methode, chemin }: Appel, corps: unknown) {
  const [, jeton, reponse] = /^agenda\/gestes\/([\w-]+)\/([\w-]+)$/.exec(chemin) ?? [];
  if (jeton) {
    const revient = reponse === 'annuler' ? (remplacees.get(jeton) ?? []) : [];
    banc.questions = [...banc.questions.filter((q) => q.jeton !== jeton), ...revient];
    return;
  }
  if (methode === 'GET' || !chemin.startsWith('agenda/evenements')) return;
  const r = corps as { id: string; jeton: string; prevenir?: string[]; dansLOs?: boolean };
  const avant = banc.questions.filter((q) => q.id === r.id);
  remplacees.set(r.jeton, avant);
  banc.questions = banc.questions.filter((q) => !avant.includes(q));
  if (r.prevenir?.length)
    banc.questions.push({
      jeton: r.jeton,
      id: r.id,
      qui: r.prevenir,
      titre: 'Boréal Énergie',
      debut: '2027-01-07T13:00:00.000Z',
      fin: '2027-01-07T14:00:00.000Z',
      journee: false,
      supprime: false,
      dansLOs: r.dansLOs ?? false,
    });
}

async function serveur(url: string, init?: RequestInit): Promise<Response> {
  const a: Appel = {
    methode: init?.method ?? 'GET',
    chemin: url.replace('/api/i/simatis/', ''),
    corps: init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : {},
  };
  banc.appels.push(a);
  const coupe = banc.couper(a);
  if (coupe === true) throw new TypeError('Failed to fetch');
  if (coupe) await coupe;
  const { statut = 200, corps } = banc.repondre(a) ?? parDefaut(a, url);
  if (statut === 200) tenirLesQuestions(a, corps);
  return new Response(JSON.stringify(corps), { status: statut });
}
function parDefaut(a: Appel, url: string): Reponse {
  if (a.chemin.startsWith('agenda?'))
    return { corps: { ...periode(banc.evenements, banc.agendas), questions: banc.questions } };
  if (a.chemin.startsWith('taches?')) return { corps: banc.taches };
  if (a.chemin === 'agenda/invites') {
    const demandees = a.corps.adresses as string[];
    const connue = demandees.includes(CLAIRE.adresse);
    return {
      corps: {
        hote: 'Simatis',
        gens: demandees.map((adresse) =>
          adresse === CLAIRE.adresse
            ? { ...CLAIRE, prenom: 'Claire' }
            : { adresse, nom: null, prenom: null, entreprise: null },
        ),
        themes: connue ? ['Liste des clients', 'Date de la réunion'] : [],
      },
    };
  }
  if (a.chemin.startsWith('mails/personnes?')) return { corps: [CLAIRE] };
  if (a.chemin === 'prospection/signatures') return { corps: banc.signatures };
  if (a.chemin.endsWith('/prevenir'))
    return { corps: { id: 'mail-1', envoyerLe: new Date(Date.now() + 10_000).toISOString() } };
  if (url === '/api/preferences') return { corps: { favoris: [], options: {} } };
  const id = /^agenda\/evenements\/([\w-]+)$/.exec(a.chemin)?.[1];
  if (id && a.methode === 'GET') {
    const e = banc.evenements.find((x) => x.id === id);
    return e ? { corps: ficheDe(e, banc.fiche) } : { statut: 404, corps: { error: 'Absent.' } };
  }
  if (a.chemin.startsWith('agenda/evenements'))
    return { corps: { id: id ?? 'neuf', jeton: 'j1', prevenir: [] } };
  return { corps: {} };
}
// Une lecture n'est pas un envoi, même en POST.
export const envoyes = (methode: string) =>
  banc.appels.filter((a) => a.methode === methode && a.chemin !== 'agenda/invites');
export const periodes = () =>
  banc.appels.filter((a) => a.chemin.startsWith('agenda?')).map((a) => a.chemin.slice(7));

// Une grille de sept colonnes de 100 px, une minute par pixel.
function dessiner() {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const jours = [...document.querySelectorAll<HTMLElement>('[data-jour]')];
    const i = jours.indexOf(this);
    if (i >= 0) return new DOMRect(i * LARGEUR, 0, LARGEUR, 1440);
    if (this.classList.contains('agenda-grille')) return new DOMRect(0, 0, 700, 1440);
    return new DOMRect();
  });
}
export const point = (jour: string, minute: number) => ({
  button: 0,
  clientX: SEMAINE.indexOf(jour) * LARGEUR + 50,
  clientY: minute,
  pointerType: 'mouse',
});
export const glisser = (depuis: Element, a: [string, number], b: [string, number]) => {
  fireEvent.pointerDown(depuis, point(...a));
  fireEvent.pointerMove(window, point(...b));
  fireEvent.pointerUp(window, point(...b));
  // Le navigateur termine le geste par un clic.
  fireEvent.click(depuis, point(...b));
};
export const colonne = (jour: string) => document.querySelector(`[data-jour="${jour}"]`)!;
export const pave = (id: string) =>
  document.querySelector<HTMLElement>(`[data-evenement="${id}"]`)!;
// Le jour où l'écran montre ce rendez-vous.
export const jourMontre = (id: string) =>
  pave(id)?.closest('[data-jour]')?.getAttribute('data-jour');
export const champ = (nom: string | RegExp) => screen.getByLabelText<HTMLInputElement>(nom);
export const ecrire = (nom: string | RegExp, value: string) =>
  fireEvent.change(champ(nom), { target: { value } });
export const cliquer = (nom: string | RegExp, dans = screen as Pick<typeof screen, 'getByRole'>) =>
  fireEvent.click(dans.getByRole('button', { name: nom }));
export const touche = (key: string) => fireEvent.keyDown(document.body, { key });
// Le temps que les réponses arrivent, sans rien attendre de précis.
export const laisser = (ms = 40) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
export const ouvrir = async () => {
  render(<Agenda slug="simatis" />);
  await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
  await act(async () => {});
};

export function installer() {
  // Mercredi 6 janvier 2027, 9 h 30 à Paris.
  vi.useFakeTimers({ now: new Date('2027-01-06T08:30:00Z'), toFake: ['Date'] });
  localStorage.clear();
  oublierSaisies();
  remplacees = new Map();
  Object.assign(banc, NEUF, {
    appels: [],
    evenements: [BOREAL],
    agendas: [MARC, PIERRE],
    taches: semaineTaches(),
    questions: [],
  });
  vi.stubGlobal('fetch', vi.fn(serveur));
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: banc.etroit && q.includes('767') }));
  dessiner();
}
export function ranger() {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
}
export { LUNDI };
