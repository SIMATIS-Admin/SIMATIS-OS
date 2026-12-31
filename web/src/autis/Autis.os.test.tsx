// @vitest-environment jsdom
/* eslint-disable @typescript-eslint/require-await -- Double du réseau. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Autis } from './Autis.js';
import { BibliothequeAutis } from './bibliotheque.js';
import type { Stockage } from './stockage.js';
import { ErreurAPI, type Brouillon, type Note } from './types.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});
const ID = 'b7216363-b54c-48af-a312-144c96586684';
const societe = { type: 'entreprise' as const, id: 'e1', nom: 'Fonderie Fictive' };

// Le vrai carnet, avec un serveur factice : seul le réseau est remplacé.
function carnet(note: Partial<Brouillon> = {}, reponses: Record<string, unknown> = {}) {
  const base: Note = {
    id: ID,
    titre: 'Atelier fictif',
    texte: 'Texte fictif.',
    nature: 'session',
    revision: 3,
    creeLe: '2026-12-01T10:00:00Z',
    modifieLe: '2026-12-01T10:00:00Z',
    archive: false,
    termine: true,
    morceaux: [],
    envoi: null,
    synthese: {
      etat: 'prete',
      revision: 3,
      texte:
        '## Synthèse\n\nUne fête fictive.\n\n## Prochaines actions\n- Appeler la mairie fictive (avant jeudi).\n- Commander les lampions.',
    },
    ...note,
  };
  const envois: { url: string; corps: unknown }[] = [];
  const appeler = vi.fn(async (url: string, options: RequestInit = {}) => {
    const corps = options.body
      ? (JSON.parse(options.body as string) as Record<string, unknown>)
      : null;
    if (corps && url !== '/notes/lire') envois.push({ url, corps });
    const forcee = Object.entries(reponses).find(([debut]) => url.startsWith(debut))?.[1];
    if (forcee instanceof Error) throw forcee;
    if (forcee) return forcee;
    if (url === '/etat') return { transcription: true, cerveau: true, relecture: true, os: 'demo' };
    if (url === '/dossiers') return { revision: 0, dossiers: [] };
    if (url === '/notes/versions') return [{ id: ID, version: JSON.stringify(base) }];
    if (url === '/notes/lire') return [{ ...base, version: JSON.stringify(base) }];
    if (url.startsWith('/fiches?q='))
      return [
        { ...societe, detail: 'Ville-Exemple' },
        { type: 'contact', id: 'c1', nom: 'Camille Exemple', detail: 'Fonderie Fictive' },
      ];
    if (url === `/notes/${ID}/fiche`) base.fiche = corps!.fiche ? societe : null;
    if (url === `/notes/${ID}/taches`)
      base.taches = [
        ...(base.taches ?? []),
        { action: corps!.action as string, id: 't1', titre: corps!.titre as string },
      ];
    return { ...base, version: JSON.stringify(base) };
  });
  const stockage: Stockage = {
    notes: vi.fn().mockResolvedValue([]),
    sauver: vi.fn().mockResolvedValue(undefined),
    audio: vi.fn().mockResolvedValue([]),
    piece: vi.fn().mockResolvedValue(undefined),
    retirer: vi.fn().mockResolvedValue(undefined),
    supprimer: vi.fn().mockResolvedValue(undefined),
  };
  let redessiner = () => {};
  const b = new BibliothequeAutis(stockage, () => redessiner(), appeler as never);
  window.history.replaceState(null, '', `/?rubrique=classeur&note=${ID}`);
  const vue = render(<Autis bibliotheque={b} />);
  redessiner = () => vue.rerender(<Autis bibliotheque={b} />);
  return { b, envois };
}

it('transforme une prochaine action en tâche de l’OS, avec sa date', async () => {
  const { envois } = carnet();
  fireEvent.click(
    await screen.findByRole('button', { name: /^Créer une tâche : Appeler la mairie fictive/ }),
  );
  const fenetre = await screen.findByRole('dialog', { name: 'Créer une tâche' });
  const titre = within(fenetre).getByLabelText<HTMLInputElement>('Tâche');
  expect(titre.value).toBe('Appeler la mairie fictive');
  // Ce que la synthèse disait de la date reste sous les yeux au moment de la choisir.
  expect(fenetre.textContent).toContain('Dans la synthèse : avant jeudi');
  fireEvent.change(titre, { target: { value: 'Appeler la mairie' } });
  fireEvent.change(within(fenetre).getByLabelText('Pour le'), { target: { value: '2027-01-14' } });
  fireEvent.click(within(fenetre).getByRole('button', { name: 'Créer la tâche' }));
  const faite = await screen.findByRole('link', { name: /Tâche créée/ });
  expect(faite.getAttribute('href')).toBe('/#/demo/taches');
  expect(envois).toEqual([
    {
      url: `/notes/${ID}/taches`,
      corps: {
        action: 'Appeler la mairie fictive (avant jeudi).',
        titre: 'Appeler la mairie',
        echeance: '2027-01-14',
      },
    },
  ]);
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(faite));
  // L’autre action attend toujours son tour.
  expect(screen.getByRole('button', { name: /^Créer une tâche : Commander/ })).toBeTruthy();
});

it('rattache la note à une fiche depuis la tâche, sans perdre la saisie', async () => {
  const { envois } = carnet();
  fireEvent.click(await screen.findByRole('button', { name: /^Créer une tâche : Commander/ }));
  let fenetre = await screen.findByRole('dialog', { name: 'Créer une tâche' });
  fireEvent.change(within(fenetre).getByLabelText('Tâche'), {
    target: { value: 'Commander dix lampions' },
  });
  fireEvent.click(within(fenetre).getByRole('button', { name: 'Rattacher à une fiche' }));
  const recherche = await screen.findByLabelText('Chercher une entreprise ou un contact');
  // Une vraie fenêtre modale prend le focus à l’ouverture : seul ce repère le rend au champ.
  expect(recherche.hasAttribute('data-premier')).toBe(true);
  expect(document.activeElement).toBe(recherche);
  fireEvent.change(recherche, { target: { value: 'fonderie' } });
  fireEvent.click(await screen.findByRole('button', { name: /Fonderie Fictive.*Ville-Exemple/ }));
  fenetre = await screen.findByRole('dialog', { name: 'Créer une tâche' });
  await waitFor(() => expect(fenetre.textContent).toContain('Fonderie Fictive'));
  expect(within(fenetre).getByLabelText<HTMLInputElement>('Tâche').value).toBe(
    'Commander dix lampions',
  );
  fireEvent.click(within(fenetre).getByRole('button', { name: 'Créer la tâche' }));
  await screen.findByRole('link', { name: /Tâche créée/ });
  expect(envois.map((e) => e.url)).toEqual([`/notes/${ID}/fiche`, `/notes/${ID}/taches`]);
  expect(envois[1]!.corps).toMatchObject({ echeance: null });
});

it('rattache et détache une note depuis son menu, et mène à la fiche', async () => {
  const { envois } = carnet();
  const menu = async () =>
    fireEvent.click(
      await screen.findByRole('button', { name: 'Autres actions pour cet enregistrement' }),
    );
  await menu();
  fireEvent.click(await screen.findByRole('button', { name: 'Rattacher à une fiche…' }));
  fireEvent.change(await screen.findByLabelText('Chercher une entreprise ou un contact'), {
    target: { value: 'fonderie' },
  });
  fireEvent.click(await screen.findByRole('button', { name: /Fonderie Fictive.*Ville-Exemple/ }));
  const lien = await screen.findByRole('link', { name: 'Fonderie Fictive' });
  expect(lien.getAttribute('href')).toBe('/#/demo/fiche/entreprise/e1');
  await menu();
  fireEvent.click(await screen.findByRole('button', { name: 'Changer de fiche…' }));
  fireEvent.click(await screen.findByRole('button', { name: /Détacher/ }));
  await waitFor(() => expect(screen.queryByRole('link', { name: 'Fonderie Fictive' })).toBeNull());
  expect(envois.map((e) => e.corps)).toEqual([
    { fiche: { type: 'entreprise', id: 'e1' } },
    { fiche: null },
  ]);
});

it('garde la fenêtre et la saisie quand l’OS refuse la tâche', async () => {
  carnet({}, { [`/notes/${ID}/taches`]: new ErreurAPI('La fiche fictive n’existe plus.', 409) });
  fireEvent.click(await screen.findByRole('button', { name: /^Créer une tâche : Commander/ }));
  const fenetre = await screen.findByRole('dialog', { name: 'Créer une tâche' });
  fireEvent.click(within(fenetre).getByRole('button', { name: 'Créer la tâche' }));
  expect((await within(fenetre).findByRole('alert')).textContent).toContain(
    'La fiche fictive n’existe plus.',
  );
  expect(within(fenetre).getByLabelText<HTMLInputElement>('Tâche').value).toBe(
    'Commander les lampions',
  );
});

it('rappelle les tâches d’une synthèse remplacée et cherche sans résultat proprement', async () => {
  carnet(
    { taches: [{ action: 'Ancienne action', id: 't0', titre: 'Louer un barnum fictif' }] },
    { '/fiches?q=': [] },
  );
  expect((await screen.findByText(/Louer un barnum fictif/)).textContent).toContain('Déjà');
  fireEvent.click(screen.getByRole('button', { name: /^Créer une tâche : Commander/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Rattacher à une fiche' }));
  fireEvent.change(await screen.findByLabelText('Chercher une entreprise ou un contact'), {
    target: { value: 'inconnue' },
  });
  await screen.findByText('Aucune fiche de ce nom dans l’OS.');
});

it('garde la synthèse telle quelle quand le carnet n’est pas relié à l’OS', async () => {
  carnet({}, { '/etat': { transcription: true, cerveau: true, relecture: true } });
  expect(await screen.findByText(/Commander les lampions/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Créer une tâche/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Autres actions pour cet enregistrement' }));
  expect(screen.queryByRole('button', { name: /fiche/ })).toBeNull();
});
