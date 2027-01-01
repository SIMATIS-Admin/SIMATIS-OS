// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Autis } from './Autis.js';
import { BibliothequeAutis } from './bibliotheque.js';
import type { Stockage } from './stockage.js';
import type { Brouillon } from './types.js';

const PHRASE = 'Imotep à toi, je suis Autis, le Scribe qui scribe tout';
const { etat, repondre, dire, ecoutes, demarrer } = vi.hoisted(() => ({
  etat: vi.fn(),
  repondre: vi.fn(),
  dire: vi.fn(),
  ecoutes: [] as { annuler: () => void }[],
  demarrer: vi.fn(),
}));
vi.mock('./scribe/serveur.js', () => ({
  serveurScribe: {
    etat,
    dire,
    transcrire: vi.fn(),
    sauverCles: vi.fn(),
    async *repondre(...a: unknown[]) {
      yield* repondre(...a) as object[];
      await Promise.resolve();
    },
  },
}));
vi.mock('./scribe/voix.js', () => ({
  LecteurVoix: class {
    debloquer = vi.fn();
    couper = vi.fn();
    lire = () => Promise.resolve();
  },
}));
vi.mock('./scribe/ecoute.js', () => ({
  EcouteScribe: class {
    demarrer = () => Promise.resolve();
    resultat = new Promise(() => {});
    terminer = vi.fn();
    annuler = vi.fn();
    niveau = () => 0.5;
    constructor() {
      ecoutes.push(this);
    }
  },
}));
vi.mock('./microphone.js', () => ({
  MicrophoneAutis: class {
    demarrer = demarrer;
    arreter = () => Promise.resolve();
    niveau = () => 0.5;
  },
}));
const PRET = {
  revision: 0,
  disponibles: { mistral: true, anthropic: true },
  voix: [
    { id: 'voice_3161', nom: 'Baptiste' },
    { id: 'voice_589', nom: 'Lea' },
  ],
  voixDefaut: 'voice_3161',
  cerveau: true,
};
beforeEach(() => {
  ecoutes.length = 0;
  localStorage.clear();
  etat.mockReset().mockResolvedValue(PRET);
  dire.mockReset().mockResolvedValue(new Blob(['mp3']));
  demarrer.mockReset().mockResolvedValue(undefined);
  repondre
    .mockReset()
    .mockReturnValue([
      { sources: [{ chemin: 'brain/phare.md', titre: 'Le phare' }] },
      { texte: 'Le phare ouvre le matin.' },
      { fin: true },
    ]);
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});
const note = (id: string, titre: string, plus: Partial<Brouillon> = {}): Brouillon => ({
  id,
  titre,
  texte: `Texte de ${titre}`,
  revision: 1,
  creeLe: '2026-12-20T09:30:00.000Z',
  modifieLe: '2026-12-20T09:30:00.000Z',
  archive: false,
  termine: true,
  morceaux: [],
  envoi: null,
  ...plus,
});
const PROJETS = 'c7216363-b54c-48af-a312-144c96586684';
const son = { rang: 0, etat: 'pret' as const, texte: 'Texte' };
function carnet(cadre = '') {
  window.history.replaceState(null, '', cadre ? `/?cadre=${cadre}` : '/');
  const stockage: Stockage = {
    notes: vi.fn().mockResolvedValue([]),
    sauver: vi.fn().mockResolvedValue(undefined),
    audio: vi.fn().mockResolvedValue([]),
    piece: vi.fn().mockResolvedValue(undefined),
    retirer: vi.fn().mockResolvedValue(undefined),
    supprimer: vi.fn().mockResolvedValue(undefined),
  };
  const b = new BibliothequeAutis(stockage, () => {});
  vi.spyOn(b, 'charger').mockResolvedValue();
  vi.spyOn(b, 'synchroniser').mockResolvedValue();
  b.connecte = true;
  b.serveur = { transcription: true, cerveau: true };
  b.dossiers = { revision: 1, dossiers: [{ id: PROJETS, nom: 'Projets', parentId: null }] };
  for (const n of [
    note('son', 'Idée enregistrée', { morceaux: [son], dossierId: PROJETS }),
    note('visio', 'Visio fictive', { sourceVisio: { empreinte: 'x' } }),
    note('note', 'Échange gardé'),
    note('vieux', 'Ancienne prise', { morceaux: [son], archive: true }),
  ])
    b.notes.set(n.id, n);
  return b;
}
const bouton = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const rubrique = (nom: string) =>
  fireEvent.click(
    within(screen.getByRole('navigation', { name: 'Rubriques' })).getByRole('button', {
      name: nom,
    }),
  );
const titres = () =>
  [...document.querySelectorAll('.autis-ligne-nom')].map((e) => e.textContent).sort();

it.each(['', 'mac'])('range Autis en trois rubriques (cadre « %s »)', async (cadre) => {
  render(<Autis bibliotheque={carnet(cadre)} />);
  // Les enregistrements, visios comprises, quel que soit leur dossier ; pas les notes écrites.
  await screen.findByRole('heading', { level: 1, name: 'Enregistrements' });
  expect(titres()).toEqual(['Idée enregistrée', 'Visio fictive']);
  expect(screen.getByText(/· Projets$/)).toBeTruthy();
  rubrique('Classeur');
  expect(screen.getByRole('heading', { level: 1, name: 'À trier' })).toBeTruthy();
  expect(titres()).toEqual(['Visio fictive', 'Échange gardé']);
  fireEvent.click(bouton('Ouvrir Projets'));
  expect(titres()).toEqual(['Idée enregistrée']);
  rubrique('Le scribe');
  expect(await screen.findByRole('heading', { level: 1, name: 'Le scribe' })).toBeTruthy();
  // Le dossier ouvert attend le retour dans le Classeur.
  rubrique('Classeur');
  expect(screen.getByRole('heading', { level: 1, name: 'Projets' })).toBeTruthy();
});
it('cherche parmi les enregistrements, et mène aux archives du Classeur', async () => {
  render(<Autis bibliotheque={carnet()} />);
  const champ = await screen.findByRole('searchbox');
  fireEvent.change(champ, { target: { value: 'gardé' } });
  expect(titres()).toEqual([]);
  fireEvent.change(champ, { target: { value: 'prise' } });
  fireEvent.click(bouton(/Voir 1 résultat dans les archives/));
  expect(titres()).toEqual(['Ancienne prise']);
  expect(
    within(screen.getByRole('navigation', { name: 'Rubriques' }))
      .getByRole('button', { name: 'Classeur' })
      .getAttribute('aria-current'),
  ).toBe('page');
});
it('revient à la rubrique d’où la note a été ouverte', async () => {
  render(<Autis bibliotheque={carnet()} />);
  fireEvent.click(await screen.findByRole('button', { name: /^Visio fictive/ }));
  expect(screen.queryByRole('navigation', { name: 'Rubriques' })).toBeNull();
  fireEvent.click(bouton('Enregistrements'));
  expect(screen.getByRole('heading', { level: 1, name: 'Enregistrements' })).toBeTruthy();
});
it('démarre la conversation par le bouton d’essai, puis écoute', async () => {
  render(<Autis bibliotheque={carnet()} />);
  rubrique('Le scribe');
  await waitFor(() => expect(bouton('Faire un essai').disabled).toBe(false));
  expect(screen.getByText(/passent par Mistral/)).toBeTruthy();
  fireEvent.click(bouton('Faire un essai'));
  expect(await screen.findByText(PHRASE)).toBeTruthy();
  expect(dire.mock.calls[0]!.slice(0, 2)).toEqual([
    'voice_3161',
    PHRASE.replace('Imotep', 'Imhotep'),
  ]);
  await screen.findByText('Je vous écoute');
  expect(ecoutes).toHaveLength(1);
  // Quitter la rubrique ferme le micro et garde la conversation.
  rubrique('Classeur');
  expect(ecoutes[0]!.annuler).toHaveBeenCalled();
  rubrique('Le scribe');
  expect(await screen.findByText(PHRASE)).toBeTruthy();
  expect(bouton('Parler')).toBeTruthy();
});
it('répond à une question écrite, montre ses fiches, puis se garde en note à classer', async () => {
  const b = carnet();
  render(<Autis bibliotheque={b} />);
  rubrique('Le scribe');
  const champ = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Écrire au scribe' });
  await waitFor(() => expect(champ.disabled).toBe(false));
  fireEvent.change(champ, { target: { value: 'Quand ouvre le phare ?' } });
  fireEvent.submit(champ.form!);
  expect(await screen.findByText('Le phare ouvre le matin.')).toBeTruthy();
  expect(champ.value).toBe('');
  expect(screen.getByText('Fiche consultée')).toBeTruthy();
  expect(screen.getByText('Le phare')).toBeTruthy();
  await waitFor(() => expect(bouton('Garder en note').disabled).toBe(false));
  fireEvent.click(bouton('Garder en note'));
  fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir la note' }));
  const gardee = [...b.notes.values()].at(-1)!;
  expect(gardee.titre).toBe('Quand ouvre le phare ?');
  expect(gardee.texte).toContain('Le scribe : Le phare ouvre le matin.');
  fireEvent.click(await screen.findByRole('button', { name: 'Le scribe' }));
  rubrique('Classeur');
  expect(titres()).toContain('Quand ouvre le phare ?');
  rubrique('Enregistrements');
  expect(titres()).not.toContain('Quand ouvre le phare ?');
});
it('ne dispute jamais le micro à un enregistrement', async () => {
  render(<Autis bibliotheque={carnet()} />);
  await waitFor(() => expect(bouton('Enregistrer').disabled).toBe(false));
  fireEvent.click(bouton('Enregistrer'));
  await screen.findByRole('button', { name: 'Pause' });
  fireEvent.click(bouton('Enregistrements'));
  rubrique('Le scribe');
  expect(await screen.findByText(/Terminez l’enregistrement en cours/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Parler' })).toBeNull();
  expect(bouton('Faire un essai').disabled).toBe(true);
});
it('coupe le scribe quand un enregistrement démarre', async () => {
  render(<Autis bibliotheque={carnet('mac')} />);
  rubrique('Le scribe');
  await waitFor(() => expect(bouton('Parler').disabled).toBe(false));
  fireEvent.click(bouton('Parler'));
  await screen.findByText('Je vous écoute');
  fireEvent.click(bouton('Enregistrer'));
  await waitFor(() => expect(demarrer).toHaveBeenCalled());
  expect(ecoutes[0]!.annuler).toHaveBeenCalled();
});
it('explique la clé manquante et mène aux réglages', async () => {
  etat.mockResolvedValue({ ...PRET, disponibles: { mistral: false, anthropic: true } });
  render(<Autis bibliotheque={carnet()} />);
  rubrique('Le scribe');
  expect(await screen.findByText(/Il manque la clé Mistral/)).toBeTruthy();
  expect(bouton('Parler').disabled).toBe(true);
  fireEvent.click(bouton('Ouvrir les réglages'));
  expect(await screen.findByRole('heading', { name: 'Le scribe' })).toBeTruthy();
});
it('attend le Mac mini quand il est injoignable', async () => {
  const b = carnet();
  b.connecte = false;
  render(<Autis bibliotheque={b} />);
  rubrique('Le scribe');
  expect(await screen.findByText(/Mac mini injoignable/)).toBeTruthy();
  expect(bouton('Parler').disabled).toBe(true);
});
it.each([
  ['change de rubrique', () => rubrique('Classeur')],
  ['enregistre', () => fireEvent.click(bouton('Enregistrer'))],
])('n’ouvre pas le micro du scribe si l’on %s avant sa voix', async (_nom, partir) => {
  let rendre!: (b: Blob) => void;
  dire.mockReturnValue(new Promise((r) => (rendre = r)));
  render(<Autis bibliotheque={carnet('mac')} />);
  rubrique('Le scribe');
  await waitFor(() => expect(bouton('Faire un essai').disabled).toBe(false));
  fireEvent.click(bouton('Faire un essai'));
  partir();
  await act(async () => {
    rendre(new Blob(['trop tard']));
    await new Promise((r) => setTimeout(r, 20));
  });
  expect(ecoutes).toHaveLength(0);
});
it('répond par écrit seulement pendant un enregistrement', async () => {
  render(<Autis bibliotheque={carnet()} />);
  await waitFor(() => expect(bouton('Enregistrer').disabled).toBe(false));
  fireEvent.click(bouton('Enregistrer'));
  await screen.findByRole('button', { name: 'Pause' });
  fireEvent.click(bouton('Enregistrements'));
  rubrique('Le scribe');
  const champ = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Écrire au scribe' });
  await waitFor(() => expect(champ.disabled).toBe(false));
  fireEvent.change(champ, { target: { value: 'Quand ouvre le phare ?' } });
  fireEvent.submit(champ.form!);
  expect(await screen.findByText('Le phare ouvre le matin.')).toBeTruthy();
  await waitFor(() => expect(bouton('Garder en note').disabled).toBe(false));
  expect(dire).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Réécouter' })).toBeNull();
  fireEvent.click(bouton('Réglages'));
  expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Écouter' })).disabled).toBe(
    true,
  );
});
it('retente seul après un premier échec du serveur', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    etat.mockRejectedValueOnce(new Error('coupure'));
    render(<Autis bibliotheque={carnet()} />);
    rubrique('Le scribe');
    expect(await screen.findByText(/Mac mini injoignable/)).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(screen.queryByText(/Mac mini injoignable/)).toBeNull();
    expect(bouton('Parler').disabled).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
it('propose de garder de nouveau une conversation dont la note a été supprimée', async () => {
  const b = carnet();
  render(<Autis bibliotheque={b} />);
  rubrique('Le scribe');
  const champ = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Écrire au scribe' });
  await waitFor(() => expect(champ.disabled).toBe(false));
  fireEvent.change(champ, { target: { value: 'Quand ouvre le phare ?' } });
  fireEvent.submit(champ.form!);
  await waitFor(() => expect(bouton('Garder en note').disabled).toBe(false));
  fireEvent.click(bouton('Garder en note'));
  await screen.findByRole('button', { name: 'Ouvrir la note' });
  b.notes.delete([...b.notes.keys()].at(-1)!);
  rubrique('Classeur');
  rubrique('Le scribe');
  fireEvent.click(await screen.findByRole('button', { name: 'Garder en note' }));
  await screen.findByRole('button', { name: 'Ouvrir la note' });
  expect([...b.notes.values()].at(-1)!.titre).toBe('Quand ouvre le phare ?');
});
