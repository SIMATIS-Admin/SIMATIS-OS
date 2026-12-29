// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Direct, Volet } from '../../visio/volet.js';
import { oublierVisio } from '../../visio/onglet.js';
import { Agenda } from '../Agenda.js';
import { banc, cliquer, installer, laisser, ranger } from './banc.js';
import { BOREAL } from './essais.js';
import { oublierNotes } from './useNotes.js';

const LIEN = 'https://kmeet.infomaniak.com/salle-fictive';
const VOLET: Volet = {
  id: 'rdv-boreal',
  titre: 'V - Boréal Énergie x SIMATIS - Point d’étape',
  client: 'Boréal Énergie',
  motif: 'Point d’étape',
  debut: '2027-01-06T10:00:00.000Z',
  fin: '2027-01-06T11:00:00.000Z',
  lien: LIEN,
  aborder: [
    { id: 'budget', texte: 'Quel budget ?', fait: false },
    { id: 'decideur', texte: 'Qui décide ?', fait: true },
  ],
  notes: 'Déjà noté',
  accord: true,
  compteRendu: false,
};
const DIRECT: Direct = {
  id: 's1',
  statut: 'en_cours',
  enPause: false,
  pilotable: true,
  commande: null,
  secondes: 65,
  texte: null,
};

let volet: Volet;
let direct: Direct | null;
let sortie: { aRediger: boolean; enregistrement: 'arrete' | 'continue' | null };
let onglet: { closed: boolean; opener: unknown; location: { href: string }; close: () => void };
let coupe: boolean;
let lances: string[];

const APPAREIL = navigator.userAgent;
const appareil = (userAgent: string, doigts = 0) => {
  Object.defineProperty(navigator, 'userAgent', { value: userAgent, configurable: true });
  Object.defineProperty(navigator, 'maxTouchPoints', { value: doigts, configurable: true });
};
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';

// Comme l'application : l'adresse choisit l'écran.
function Page() {
  const lire = () => /agenda\/(\w+)\/([^/?#]+)/.exec(location.hash);
  const [adresse, setAdresse] = useState(lire);
  useEffect(() => {
    const suivre = () => setAdresse(lire());
    window.addEventListener('hashchange', suivre);
    return () => window.removeEventListener('hashchange', suivre);
  }, []);
  const id = adresse?.[2] && decodeURIComponent(adresse[2]);
  return (
    <Agenda
      slug="simatis"
      ouvrir={adresse?.[1] === 'ouvrir' ? id : undefined}
      visio={adresse?.[1] === 'visio' ? id : undefined}
      lancer={(url) => lances.push(url)}
    />
  );
}
const afficher = async (adresse = '#/simatis/agenda/visio/rdv-boreal') => {
  location.hash = adresse;
  render(<Page />);
  await laisser();
};
const notes = () => screen.getByLabelText<HTMLTextAreaElement>('Mes notes');
const noter = (value: string) => fireEvent.change(notes(), { target: { value } });
const gardes = () =>
  banc.appels
    .filter((a) => a.methode === 'PATCH' && a.chemin.endsWith('/volet'))
    .map((a) => a.corps);
const envoye = (methode: string, fin: string) =>
  banc.appels.filter((a) => a.methode === methode && a.chemin.endsWith(fin));

beforeEach(() => {
  installer();
  oublierNotes();
  oublierVisio();
  banc.evenements = [{ ...BOREAL, rdvId: 'rdv-boreal', lienVisio: LIEN }];
  volet = VOLET;
  direct = null;
  coupe = false;
  lances = [];
  sortie = { aRediger: true, enregistrement: null };
  onglet = {
    closed: false,
    opener: window,
    location: { href: '' },
    close: () => {
      onglet.closed = true;
    },
  };
  vi.stubGlobal(
    'open',
    vi.fn(() => onglet),
  );
  appareil(MAC);
  banc.couper = (a) => coupe && a.methode !== 'GET';
  banc.repondre = ({ methode, chemin, corps }) => {
    if (!chemin.startsWith('visio/rendez-vous/rdv-boreal/')) return undefined;
    if (chemin.endsWith('/volet')) {
      if (methode === 'PATCH') volet = { ...volet, ...(corps as Partial<Volet>) };
      return { corps: methode === 'PATCH' ? { ok: true } : volet };
    }
    if (chemin.endsWith('/direct')) return { corps: { direct } };
    if (chemin.endsWith('/commande')) {
      direct = direct && { ...direct, commande: corps.commande as Direct['commande'] };
      return { corps: { direct } };
    }
    return { corps: methode === 'POST' ? sortie : { ok: true } };
  };
});
afterEach(() => {
  ranger();
  appareil(APPAREIL);
  location.hash = '';
});

it('« Rejoindre » ouvre la visio dans son onglet, et le volet dans l’OS', async () => {
  vi.setSystemTime(new Date('2027-01-06T09:58:00Z'));
  await afficher('#/simatis/agenda');
  fireEvent.click(screen.getByRole('link', { name: 'Rejoindre' }));
  expect(onglet.location.href).toBe(LIEN);
  // La page de la visio ne garde aucune prise sur l'OS.
  expect(onglet.opener).toBeNull();
  await screen.findByRole('heading', { name: 'Boréal Énergie' });
  expect(location.hash).toBe('#/simatis/agenda/visio/rdv-boreal');
  expect(screen.getByText(/Point d’étape/)).toBeTruthy();
});

it('sans onglet possible, ou au doigt, le lien s’ouvre comme un lien', async () => {
  vi.setSystemTime(new Date('2027-01-06T09:58:00Z'));
  vi.stubGlobal(
    'open',
    vi.fn(() => null),
  );
  await afficher('#/simatis/agenda');
  const lien = screen.getByRole('link', { name: 'Rejoindre' });
  // Vrai : le navigateur suit le lien.
  expect(fireEvent.click(lien)).toBe(true);
  await screen.findByRole('heading', { name: 'Boréal Énergie' });
});

it('les points s’y cochent, et le restent', async () => {
  await afficher();
  const budget = () => screen.getByRole<HTMLInputElement>('checkbox', { name: 'Quel budget ?' });
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Qui décide ?' }).checked).toBe(
    true,
  );
  fireEvent.click(budget());
  expect(budget().checked).toBe(true);
  await waitFor(() => expect(gardes()).toEqual([{ points: ['decideur', 'budget'] }]));
});

it('les notes sont gardées au fil de la frappe', async () => {
  await afficher();
  expect(notes().value).toBe('Déjà noté');
  noter('Déjà noté. Relance prête.');
  expect(gardes()).toEqual([]);
  await waitFor(() => expect(gardes()).toEqual([{ notes: 'Déjà noté. Relance prête.' }]), {
    timeout: 3_000,
  });
  expect(await screen.findByText('Notes gardées')).toBeTruthy();
});

it('quitter l’écran garde ce qui vient d’être écrit, sans attendre', async () => {
  await afficher();
  noter('Dernier mot');
  cleanup();
  await laisser();
  expect(gardes()).toEqual([{ notes: 'Dernier mot' }]);
});

it('une coupure ne perd rien, même si la page est rechargée', async () => {
  await afficher();
  coupe = true;
  noter('Écrit dans un tunnel');
  cleanup();
  await laisser();
  coupe = false;
  // Comme après un rechargement : il ne reste que ce que le navigateur a gardé.
  oublierNotes({ memoire: true });
  await afficher();
  expect(notes().value).toBe('Écrit dans un tunnel');
  await waitFor(() => expect(volet.notes).toBe('Écrit dans un tunnel'));
});

it('des notes écrites ailleurs pendant la coupure ne sont pas écrasées', async () => {
  await afficher();
  coupe = true;
  noter('Écrit ici');
  cleanup();
  await laisser();
  coupe = false;
  volet = { ...volet, notes: 'Écrit au téléphone' };
  oublierNotes({ memoire: true });
  await afficher();
  expect(notes().value).toBe('Écrit au téléphone\n\nÉcrit ici');
});

it('des notes refusées le disent, et restent à l’écran', async () => {
  const avant = banc.repondre;
  banc.repondre = (a) =>
    a.methode === 'PATCH' && a.chemin.endsWith('/volet')
      ? { statut: 400, corps: { error: 'Ces notes sont trop longues.' } }
      : avant(a);
  await afficher();
  noter('Trop long');
  expect((await screen.findByRole('alert', {}, { timeout: 3_000 })).textContent).toContain(
    'Ces notes sont trop longues.',
  );
  expect(notes().value).toBe('Trop long');
});

it('le texte s’écrit en direct quand Autis enregistre', async () => {
  await afficher();
  expect(screen.getByText('Lancez l’enregistrement pour voir le texte s’écrire.')).toBeTruthy();
  direct = { ...DIRECT, texte: 'Moi : On fait le point ?\nAutres : Oui, volontiers.' };
  const texte = await screen.findByRole('log', {}, { timeout: 5_000 });
  await waitFor(() => expect(texte.textContent).toContain('Oui, volontiers.'));
  expect(within(texte).getByText('Moi')).toBeTruthy();
  expect(screen.getByText(/Autis enregistre/).textContent).toContain('1:05');
});

it('« Enregistrer » lance Autis sur ce rendez-vous', async () => {
  await afficher();
  cliquer('Enregistrer avec Autis');
  expect(lances).toEqual(['visio-simatis://enregistrer?rdv=rdv-boreal']);
  expect(screen.getByText('Autis démarre…')).toBeTruthy();
  direct = DIRECT;
  await screen.findByText(/Autis enregistre/, {}, { timeout: 5_000 });
});

it('sans accord demandé dans l’invitation, l’OS rappelle de le demander à voix haute', async () => {
  volet = { ...volet, accord: false };
  await afficher();
  cliquer('Enregistrer avec Autis');
  expect(lances).toEqual([]);
  expect(screen.getByRole('alert').textContent).toContain('Demandez son accord à voix haute.');
  cliquer('Ne pas enregistrer');
  expect(screen.queryByRole('alert')).toBeNull();
  cliquer('Enregistrer avec Autis');
  cliquer('Accord obtenu, enregistrer');
  expect(lances).toHaveLength(1);
});

it('au téléphone, il renvoie au Mac', async () => {
  appareil('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5);
  await afficher();
  expect(screen.queryByRole('button', { name: 'Enregistrer avec Autis' })).toBeNull();
  expect(screen.getByText('Pour enregistrer, ouvrez la visio sur votre Mac.')).toBeTruthy();
});

it('la pause attend qu’Autis réponde', async () => {
  direct = DIRECT;
  await afficher();
  cliquer('Mettre en pause');
  await screen.findByText('Mise en pause…');
  expect(envoye('POST', '/commande').map((a) => a.corps)).toEqual([{ commande: 'pause' }]);
  expect(screen.queryByText(/En pause/)).toBeNull();
  direct = { ...DIRECT, enPause: true };
  await screen.findByText(/En pause/, {}, { timeout: 5_000 });
  cliquer('Reprendre l’enregistrement');
  await screen.findByText('Reprise…');
});

it('un Autis qui ne se pilote pas d’ici s’arrête depuis la barre de menus', async () => {
  direct = { ...DIRECT, pilotable: false };
  await afficher();
  expect(screen.queryByRole('button', { name: 'Mettre en pause' })).toBeNull();
  expect(screen.getByText(/dans la barre de menus/)).toBeTruthy();
});

it('pendant l’arrêt, il ne renvoie pas à la barre de menus', async () => {
  // Autis finit d'envoyer le son : il ne donne plus signe.
  direct = { ...DIRECT, pilotable: false, commande: 'arreter' };
  await afficher();
  expect(screen.getByText('Arrêt…')).toBeTruthy();
  expect(screen.queryByText(/dans la barre de menus/)).toBeNull();
});

it('quitter sans enregistrement laisse le compte rendu à écrire, et se reprend', async () => {
  vi.setSystemTime(new Date('2027-01-06T09:58:00Z'));
  await afficher('#/simatis/agenda');
  fireEvent.click(screen.getByRole('link', { name: 'Rejoindre' }));
  await screen.findByRole('heading', { name: 'Boréal Énergie' });
  cliquer('Quitter');
  expect(
    await screen.findByText(
      'Vous avez quitté la visio. Compte rendu à écrire, vos notes sont gardées.',
    ),
  ).toBeTruthy();
  expect(onglet.closed).toBe(true);
  expect(location.hash).toBe('#/simatis/agenda');
  onglet = { ...onglet, closed: false, location: { href: '' } };
  cliquer('Revenir');
  await screen.findByRole('heading', { name: 'Boréal Énergie' });
  expect(envoye('DELETE', '/quitter')).toHaveLength(1);
  expect(onglet.location.href).toBe(LIEN);
});

it('quitter pendant l’enregistrement demande, puis l’arrête', async () => {
  direct = DIRECT;
  sortie = { aRediger: false, enregistrement: 'arrete' };
  await afficher();
  await screen.findByText(/Autis enregistre/);
  cliquer('Quitter');
  const question = await screen.findByRole('dialog', { name: 'Quitter la visio ?' });
  expect(question.textContent).toContain('L’enregistrement s’arrête.');
  cliquer('Rester', within(question));
  expect(envoye('POST', '/quitter')).toEqual([]);
  cliquer('Quitter');
  cliquer('Quitter et rédiger');
  // L'onglet n'a pas été ouvert d'ici : Marc doit le fermer.
  expect(
    await screen.findByText('Claude écrit le compte rendu. Fermez aussi l’onglet de la visio.'),
  ).toBeTruthy();
});

it('un enregistrement qui continue se dit, et ne s’efface pas', async () => {
  direct = { ...DIRECT, pilotable: false };
  sortie = { aRediger: false, enregistrement: 'continue' };
  await afficher();
  await screen.findByText(/dans la barre de menus/);
  cliquer('Quitter');
  cliquer('Quitter', within(await screen.findByRole('dialog')));
  expect((await screen.findByRole('alert')).textContent).toContain(
    'L’enregistrement continue : arrêtez-le depuis Autis, dans la barre de menus.',
  );
});

it('quitter garde d’abord les dernières notes', async () => {
  await afficher();
  noter('Tout dernier mot');
  cliquer('Quitter');
  await screen.findByText(/vos notes sont gardées/);
  const ordre = banc.appels
    .filter((a) => a.methode !== 'GET')
    .map((a) => a.chemin.split('/').at(-1));
  expect(ordre).toEqual(['volet', 'quitter']);
});

it('quitter sans réseau le dit, et l’écran reste', async () => {
  await afficher();
  coupe = true;
  cliquer('Quitter');
  expect((await screen.findByRole('alert')).textContent).toContain('L’OS ne répond pas');
  expect(notes()).toBeTruthy();
});

it('un rendez-vous disparu ramène à l’agenda', async () => {
  banc.repondre = () => ({
    statut: 404,
    corps: { error: 'Ce rendez-vous n’est plus dans l’agenda.' },
  });
  await afficher();
  expect(screen.getByText('Ce rendez-vous n’est plus dans l’agenda.')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Revenir à l’agenda' })).toBeTruthy();
});

it('ses notes prises ailleurs arrivent en revenant sur la page', async () => {
  await afficher();
  volet = { ...volet, notes: 'Écrit au téléphone' };
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
  await waitFor(() => expect(notes().value).toBe('Écrit au téléphone'));
});
