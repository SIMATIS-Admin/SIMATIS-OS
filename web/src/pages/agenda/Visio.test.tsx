// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reunirNotes } from '../../../../src/visio/reunir.js';
import type { Direct, Sortie, Volet } from '../../visio/volet.js';
import { oublierVisio } from '../../visio/onglet.js';
import { Agenda } from '../Agenda.js';
import { banc, cliquer, installer, laisser, ranger, type Appel } from './banc.js';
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
  muetDepuis: null,
  redige: true,
  secondes: 65,
  texte: null,
};

let volet: Volet;
let direct: Direct | null;
let sortie: Sortie;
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
  sortie = { aRediger: true, enregistrement: null, redige: false };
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
      if (methode !== 'PATCH') return { corps: volet };
      const { notes, connues } = corps as { notes?: string; connues?: string[] };
      if (notes !== undefined)
        volet = { ...volet, notes: reunirNotes(connues ?? [], volet.notes, notes) };
      return { corps: { notes: volet.notes } };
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
  await screen.findByRole('heading', { name: 'Boréal Énergie' });
  expect(location.hash).toBe('#/simatis/agenda/visio/rdv-boreal');
  expect(screen.getByText(/Point d’étape/)).toBeTruthy();
});

it('sans onglet possible, le lien s’ouvre comme un lien', async () => {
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
  await waitFor(
    () =>
      expect(gardes()).toEqual([{ notes: 'Déjà noté. Relance prête.', connues: ['Déjà noté'] }]),
    {
      timeout: 3_000,
    },
  );
  expect(await screen.findByText('Notes gardées')).toBeTruthy();
});

it('quitter l’écran garde ce qui vient d’être écrit, sans attendre', async () => {
  await afficher();
  noter('Dernier mot');
  cleanup();
  await laisser();
  expect(gardes()).toMatchObject([{ notes: 'Dernier mot' }]);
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

it('une relecture partie avant la frappe n’efface pas les notes', async () => {
  await afficher();
  const [ancien, avant] = [volet, banc.repondre];
  const lecture = (a: Appel) => a.methode === 'GET' && a.chemin.endsWith('/volet');
  let arriver = () => {};
  const route = new Promise<void>((r) => (arriver = r));
  banc.couper = (a) => lecture(a) && route;
  banc.repondre = (a) => (lecture(a) ? { corps: ancien } : avant(a));
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
  noter('Déjà noté, et la suite');
  await waitFor(() => expect(volet.notes).toBe('Déjà noté, et la suite'), { timeout: 3_000 });
  await laisser();
  arriver();
  await laisser();
  expect(notes().value).toBe('Déjà noté, et la suite');
});

it('une page fermée pendant un envoi garde aussi ce qui était en route', async () => {
  await afficher();
  banc.couper = (a) => a.methode === 'PATCH' && new Promise(() => {});
  noter('Un long texte');
  await waitFor(() => expect(gardes()).toHaveLength(1), { timeout: 3_000 });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Quel budget ?' }));
  await laisser();
  cleanup();
  banc.couper = () => false;
  oublierNotes({ memoire: true });
  await afficher();
  expect(notes().value).toBe('Un long texte');
  await waitFor(() => expect(volet.notes).toBe('Un long texte'));
  expect(gardes().at(-1)).toMatchObject({ points: ['decideur', 'budget'] });
});

it('ce qui s’écrit en même temps sur un autre appareil se réunit, sans rien répéter', async () => {
  await afficher();
  volet = { ...volet, notes: 'Déjà noté\nDu téléphone' };
  let repondre = () => {};
  const route = new Promise<void>((r) => (repondre = r));
  banc.couper = (a) => a.methode === 'PATCH' && route;
  noter('Déjà noté\nDu Mac');
  await waitFor(() => expect(gardes()).toHaveLength(1), { timeout: 3_000 });
  // La frappe continue pendant l'envoi : le texte ne bouge pas sous les doigts.
  noter('Déjà noté\nDu Mac, encore');
  repondre();
  await laisser();
  expect(notes().value).toBe('Déjà noté\nDu Mac, encore');
  const reunies = 'Déjà noté\nDu téléphone\n\nDu Mac, encore';
  await waitFor(() => expect(volet.notes).toBe(reunies), { timeout: 3_000 });
  await waitFor(() => expect(notes().value).toBe(reunies));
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
  // Quitter les laisserait derrière soi.
  cliquer('Quitter');
  await screen.findByText(/Vos notes ne sont pas encore gardées/);
  expect(envoye('POST', '/quitter')).toEqual([]);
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

it('un Autis qui ne répond plus le dit, et se relance', async () => {
  direct = { ...DIRECT, pilotable: false, muetDepuis: 130 };
  await afficher();
  await screen.findByText('Autis ne répond plus depuis 2 min.');
  expect(screen.queryByText(/Autis enregistre/)).toBeNull();
  cliquer('Quitter');
  const question = await screen.findByRole('dialog');
  expect(question.textContent).toContain('vérifiez qu’il n’enregistre plus');
  cliquer('Rester', within(question));
  cliquer('Relancer l’enregistrement');
  expect(lances).toEqual(['visio-simatis://enregistrer?rdv=rdv-boreal']);
  expect(screen.getByText('Autis démarre…')).toBeTruthy();
  direct = { ...DIRECT, id: 's2', secondes: 3 };
  await screen.findByText(/Autis enregistre/, {}, { timeout: 5_000 });
});

it('un OS qui ne répond plus ne laisse pas croire que l’enregistrement est suivi', async () => {
  direct = DIRECT;
  await afficher();
  await screen.findByText(/Autis enregistre/);
  banc.couper = () => true;
  vi.setSystemTime(Date.now() + 20_000);
  await screen.findByText(/L’OS ne répond plus/, {}, { timeout: 4_000 });
  expect(screen.queryByText(/Autis enregistre/)).toBeNull();
  banc.couper = () => false;
  await screen.findByText(/Autis enregistre/, {}, { timeout: 5_000 });
});

it('le clavier garde sa place quand les boutons d’Autis changent', async () => {
  volet = { ...volet, accord: false };
  await afficher();
  const bouton = (name: string) => screen.getByRole('button', { name });
  const presser = (name: string) => {
    bouton(name).focus();
    fireEvent.click(bouton(name));
  };
  presser('Enregistrer avec Autis');
  expect(document.activeElement).toBe(bouton('Accord obtenu, enregistrer'));
  presser('Ne pas enregistrer');
  expect(document.activeElement).toBe(bouton('Enregistrer avec Autis'));
  presser('Enregistrer avec Autis');
  presser('Accord obtenu, enregistrer');
  // Dès que le bouton change, sans attendre : une touche pressée aussitôt doit trouver sa place.
  const places: (Element | null)[] = [];
  const veille = new MutationObserver(() => {
    if (screen.queryByText(/Autis enregistre/)) places.push(document.activeElement);
  });
  veille.observe(document.body, { childList: true, subtree: true });
  direct = DIRECT;
  await screen.findByText(/Autis enregistre/, {}, { timeout: 5_000 });
  veille.disconnect();
  expect(places[0]).toBe(bouton('Mettre en pause'));
  expect(document.activeElement).toBe(bouton('Mettre en pause'));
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
  sortie = { aRediger: false, enregistrement: 'arrete', redige: true };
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

it('un arrêt déjà demandé ne se redemande pas en quittant', async () => {
  direct = { ...DIRECT, pilotable: false, commande: 'arreter' };
  sortie = { aRediger: false, enregistrement: 'arrete', redige: true };
  await afficher();
  await screen.findByText('Arrêt…');
  cliquer('Quitter');
  await screen.findByText(/Claude écrit le compte rendu\./);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('n’annonce pas un compte rendu qui ne viendra pas', async () => {
  direct = { ...DIRECT, redige: false };
  sortie = { aRediger: false, enregistrement: 'arrete', redige: false };
  await afficher();
  await screen.findByText(/Autis enregistre/);
  cliquer('Quitter');
  const question = await screen.findByRole('dialog');
  expect(question.textContent).toContain('trop court');
  cliquer('Quitter', within(question));
  await screen.findByText(/le compte rendu reste à écrire/);
  cleanup();
  volet = { ...volet, compteRendu: true };
  await afficher();
  await screen.findByText(/Autis enregistre/);
  cliquer('Quitter');
  expect((await screen.findByRole('dialog')).textContent).toContain(
    'Votre compte rendu est déjà écrit',
  );
});

it('parti ailleurs pendant la fermeture, Marc y reste', async () => {
  await afficher();
  let repondre = () => {};
  const route = new Promise<void>((r) => (repondre = r));
  banc.couper = (a) => a.chemin.endsWith('/quitter') && route;
  cliquer('Quitter');
  await laisser();
  location.hash = '#/simatis/agenda/ouvrir/jour-2027-01-20';
  await laisser();
  repondre();
  await laisser();
  expect(location.hash).toBe('#/simatis/agenda/ouvrir/jour-2027-01-20');
});

it('l’annonce de sortie ne revient pas', async () => {
  await afficher();
  cliquer('Quitter');
  await screen.findByText(/Compte rendu à écrire/);
  location.hash = '#/simatis/agenda/ouvrir/taches';
  await laisser();
  expect(screen.queryByText(/Compte rendu à écrire/)).toBeNull();
  location.hash = '#/simatis/agenda';
  await laisser();
  expect(screen.queryByText(/Compte rendu à écrire/)).toBeNull();
});

it('un enregistrement qui continue se dit, et ne s’efface pas', async () => {
  direct = { ...DIRECT, pilotable: false };
  sortie = { aRediger: false, enregistrement: 'continue', redige: true };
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
