// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Autis } from './Autis.js';
import { BibliothequeAutis } from './bibliotheque.js';
import type { Stockage } from './stockage.js';
import type { Brouillon, Note } from './types.js';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});
const PROJETS = 'c7216363-b54c-48af-a312-144c96586684';

/** Bibliothèque réelle devant un serveur simulé : l’écran, la file et l’annulation sont exercés ensemble. */
function carnet(titres = ['Alpha fictif', 'Bravo fictif', 'Charlie fictif'], cadre = 'mac') {
  window.history.replaceState(null, '', `/?rubrique=classeur${cadre ? `&cadre=${cadre}` : ''}`);
  const distantes = new Map<string, Note>(
    titres.map((titre, i) => [
      `n${i}`,
      {
        id: `n${i}`,
        titre,
        texte: `Texte fictif ${i}`,
        revision: 1,
        creeLe: new Date(2026, 11, 20 - i, 9, 30).toISOString(),
        modifieLe: '2026-12-01',
        archive: false,
        termine: true,
        morceaux: [],
        envoi: null,
      },
    ]),
  );
  let dossiers = {
    revision: 1,
    dossiers: [{ id: PROJETS, nom: 'Projets', parentId: null as string | null }],
  };
  const refus = new Set<string>();
  // Un serveur lent laisse le temps de continuer à travailler avant la réponse.
  let frein: Promise<void> | null = null;
  const appel = vi.fn(async (url: string, options?: RequestInit): Promise<unknown> => {
    if (frein && options?.method) await frein;
    return repondre(url, options);
  });
  const repondre = (url: string, options?: RequestInit): Promise<unknown> => {
    if (url === '/etat') return Promise.resolve({ transcription: true, cerveau: true });
    const versionnees = [...distantes.values()].map((n) => ({ ...n, version: JSON.stringify(n) }));
    if (url === '/notes/versions') return Promise.resolve(versionnees);
    if (url === '/notes/lire') return Promise.resolve(versionnees);
    if (url === '/dossiers') return Promise.resolve(dossiers);
    const corps = JSON.parse((options?.body as string) ?? '{}') as Record<string, string>;
    const dossier = /^\/dossiers\/(.+)$/.exec(url);
    if (dossier) {
      dossiers = {
        revision: dossiers.revision + 1,
        dossiers: [
          ...dossiers.dossiers,
          { id: dossier[1]!, nom: corps.nom!, parentId: corps.parentId ?? null },
        ],
      };
      return Promise.resolve(dossiers);
    }
    const [, id, action] = /^\/notes\/([^/]+)\/?(.*)$/.exec(url)!;
    if (refus.has(id!)) return Promise.reject(new Error('Refus simulé.'));
    const n = distantes.get(id!)!;
    if (options?.method === 'DELETE') {
      distantes.delete(id!);
      return Promise.resolve({});
    }
    const suivante = {
      ...n,
      ...corps,
      revision: action === 'titre' || !action ? n.revision + 1 : n.revision,
    };
    distantes.set(id!, suivante);
    return Promise.resolve(suivante);
  };
  const stockage: Stockage = {
    notes: () => Promise.resolve([] as Brouillon[]),
    sauver: () => Promise.resolve(),
    audio: () => Promise.resolve([]),
    piece: () => Promise.resolve(),
    retirer: () => Promise.resolve(),
    supprimer: () => Promise.resolve(),
  };
  const b = new BibliothequeAutis(stockage, () => {}, appel as never);
  return {
    b,
    distantes,
    refus,
    freiner: () => {
      let lever!: () => void;
      frein = new Promise((resolve) => {
        lever = () => {
          frein = null;
          resolve();
        };
      });
      return lever;
    },
    perdreDossiers: () => {
      dossiers = { revision: 9, dossiers: [] };
    },
  };
}
const ouvrir = (nom: string) => screen.queryByRole('button', { name: new RegExp(`^${nom}`) });
// Une commande reste désactivée un instant après l’affichage du résultat : attendre comme une personne.
const clic = async (name: string) => {
  const bouton = screen.getByRole<HTMLButtonElement>('button', { name });
  await waitFor(() => expect(bouton.disabled).toBe(false));
  fireEvent.click(bouton);
};

it('ouvre sur l’accueil, range sans ouvrir la note, passe à la suivante et annule', async () => {
  const { b, distantes } = carnet();
  render(<Autis bibliotheque={b} />);
  await waitFor(() => expect(ouvrir('Alpha fictif')).toBeTruthy());
  expect(screen.getByRole('heading', { level: 1, name: 'À trier' })).toBeTruthy();
  await clic('Ranger Alpha fictif');
  fireEvent.click(
    within(screen.getByRole('dialog', { name: 'Ranger «\u00a0Alpha fictif\u00a0»' })).getByRole(
      'button',
      {
        name: 'Projets',
      },
    ),
  );
  await screen.findByText('Rangé dans Projets');
  expect(distantes.get('n0')?.dossierId).toBe(PROJETS);
  await waitFor(() => expect(document.activeElement).toBe(ouvrir('Bravo fictif')));
  expect(ouvrir('Alpha fictif')).toBeNull();
  await clic('Annuler');
  await waitFor(() => expect(ouvrir('Alpha fictif')).toBeTruthy());
  expect(distantes.get('n0')?.dossierId ?? null).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(ouvrir('Alpha fictif')));
  expect(screen.queryByText('Rangé dans Projets')).toBeNull();
});
it('renomme sur la ligne et rend le focus au bouton', async () => {
  const { b, distantes } = carnet();
  render(<Autis bibliotheque={b} />);
  await waitFor(() => expect(ouvrir('Bravo fictif')).toBeTruthy());
  await clic('Renommer Bravo fictif');
  const champ = screen.getByRole('textbox', { name: 'Nom de l’enregistrement' });
  fireEvent.change(champ, { target: { value: 'Atelier fictif' } });
  fireEvent.keyDown(champ, { key: 'Enter' });
  await waitFor(() => expect(ouvrir('Atelier fictif')).toBeTruthy());
  expect(distantes.get('n1')?.titre).toBe('Atelier fictif');
  await waitFor(() =>
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Renommer Atelier fictif'),
  );
});
it('archive puis annule, et supprime seulement après confirmation', async () => {
  const { b, distantes } = carnet();
  render(<Autis bibliotheque={b} />);
  await waitFor(() => expect(ouvrir('Charlie fictif')).toBeTruthy());
  await clic('Autres actions pour Charlie fictif');
  await clic('Archiver');
  await screen.findByText('Archivé');
  expect(distantes.get('n2')?.archive).toBe(true);
  await clic('Annuler');
  await waitFor(() => expect(ouvrir('Charlie fictif')).toBeTruthy());
  expect(distantes.get('n2')?.archive).toBe(false);
  await clic('Autres actions pour Charlie fictif');
  await clic('Supprimer…');
  expect(distantes.has('n2')).toBe(true);
  await clic('Supprimer définitivement');
  await screen.findByText('Enregistrement supprimé');
  expect(distantes.has('n2')).toBe(false);
  expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
});
it('crée un dossier depuis la fenêtre et range dedans', async () => {
  const { b, distantes } = carnet();
  render(<Autis bibliotheque={b} />);
  await waitFor(() => expect(ouvrir('Alpha fictif')).toBeTruthy());
  await clic('Ranger Alpha fictif');
  fireEvent.change(screen.getByRole('searchbox', { name: 'Chercher un dossier' }), {
    target: { value: 'Bois clair' },
  });
  await clic('Créer «\u00a0Bois clair\u00a0» et ranger');
  await screen.findByText('Rangé dans Bois clair');
  expect(distantes.get('n0')?.dossierId).toBeTruthy();
});
it('retrouve la recherche et la ligne au retour de la note', async () => {
  const { b, distantes } = carnet();
  render(<Autis bibliotheque={b} />);
  await waitFor(() => expect(ouvrir('Bravo fictif')).toBeTruthy());
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'bravo' } });
  fireEvent.click(ouvrir('Bravo fictif')!);
  const titre = screen.getByRole<HTMLInputElement>('textbox', { name: 'Titre de la note' });
  fireEvent.focus(titre);
  fireEvent.change(titre, { target: { value: '   ' } });
  fireEvent.blur(titre);
  expect(titre.value).toBe('Bravo fictif');
  fireEvent.change(titre, { target: { value: 'Bravo renommé' } });
  fireEvent.blur(titre);
  await waitFor(() => expect(b.notes.get('n1')?.titre).toBe('Bravo renommé'));
  await clic('Résultats');
  expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('bravo');
  expect(ouvrir('Alpha fictif')).toBeNull();
  expect(document.activeElement).toBe(ouvrir('Bravo renommé'));
  await b.synchroniser();
  expect(distantes.get('n1')?.titre).toBe('Bravo renommé');
});
it('explique pourquoi le rangement est indisponible hors ligne', async () => {
  const { b } = carnet();
  const vue = render(<Autis bibliotheque={b} />);
  await waitFor(() => expect(ouvrir('Alpha fictif')).toBeTruthy());
  b.connecte = false;
  vue.rerender(<Autis bibliotheque={b} />);
  expect(screen.getByText(/Mac mini injoignable/)).toBeTruthy();
  for (const nom of ['Renommer Alpha fictif', 'Ranger Alpha fictif'])
    expect(screen.getByRole('button', { name: nom }).hasAttribute('disabled')).toBe(true);
  expect(ouvrir('Alpha fictif')!.hasAttribute('disabled')).toBe(false);
});
it('affiche le refus du serveur sans perdre l’enregistrement de vue', async () => {
  const { b, refus } = carnet();
  render(<Autis bibliotheque={b} />);
  await waitFor(() => expect(ouvrir('Alpha fictif')).toBeTruthy());
  refus.add('n0');
  await clic('Ranger Alpha fictif');
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Projets' }));
  await screen.findByText('Refus simulé.');
  expect(ouvrir('Alpha fictif')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
});
it('revient à tous les enregistrements si le dossier affiché disparaît', async () => {
  const { b, perdreDossiers } = carnet();
  const vue = render(<Autis bibliotheque={b} />);
  await screen.findByRole('button', { name: 'Ouvrir Projets' });
  await clic('Ouvrir Projets');
  expect(screen.getByText('Ce dossier est vide')).toBeTruthy();
  perdreDossiers();
  await b.synchroniser();
  vue.rerender(<Autis bibliotheque={b} />);
  await screen.findByRole('heading', { level: 1, name: 'Tous les enregistrements' });
});
it('montre au téléphone les dossiers au-dessus de la liste, et laisse l’enregistrement à sa rubrique', async () => {
  const { b } = carnet(undefined, '');
  render(<Autis bibliotheque={b} />);
  await waitFor(() => expect(ouvrir('Alpha fictif')).toBeTruthy());
  const dossiers = screen.getByRole('navigation', { name: 'Dossiers d’enregistrements' });
  expect(
    dossiers.compareDocumentPosition(ouvrir('Alpha fictif')!) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
  await clic('Ouvrir Tous');
  expect(screen.getAllByText(/· À trier$/)).toHaveLength(3);
  await clic('Enregistrements');
  expect(screen.getAllByRole('button', { name: 'Enregistrer' })).toHaveLength(1);
  expect(screen.queryByRole('navigation', { name: 'Dossiers d’enregistrements' })).toBeNull();
});

const titreNote = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Titre de la note' });
const champNom = () =>
  screen.getByRole<HTMLInputElement>('textbox', { name: 'Nom de l’enregistrement' });
async function afficher(b: BibliothequeAutis) {
  const vue = render(<Autis bibliotheque={b} />);
  await waitFor(() => expect(ouvrir('Alpha fictif')).toBeTruthy());
  return { rafraichir: () => vue.rerender(<Autis bibliotheque={b} />) };
}
it('referme la fenêtre si l’enregistrement disparaît pendant le choix du dossier', async () => {
  const { b, distantes } = carnet();
  const { rafraichir } = await afficher(b);
  await clic('Ranger Alpha fictif');
  distantes.delete('n0');
  await b.synchroniser();
  rafraichir();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(ouvrir('Bravo fictif')).toBeTruthy();
});
it('laisse ouverte une autre note pendant un archivage lent, avec son titre en cours', async () => {
  const { b, distantes, freiner } = carnet();
  await afficher(b);
  const lever = freiner();
  await clic('Autres actions pour Alpha fictif');
  await clic('Archiver');
  fireEvent.click(ouvrir('Bravo fictif')!);
  titreNote().focus();
  fireEvent.change(titreNote(), { target: { value: 'Bravo en cours' } });
  lever();
  await screen.findByText('Archivé');
  expect(distantes.get('n0')?.archive).toBe(true);
  expect(titreNote().value).toBe('Bravo en cours');
  expect(document.activeElement).toBe(titreNote());
});
it('ne reprend pas le focus à une saisie commencée pendant l’attente', async () => {
  const { b, distantes, freiner } = carnet();
  const { rafraichir } = await afficher(b);
  const lever = freiner();
  await clic('Renommer Alpha fictif');
  fireEvent.change(champNom(), { target: { value: 'Alpha renommé' } });
  fireEvent.keyDown(champNom(), { key: 'Enter' });
  await clic('Renommer Bravo fictif');
  fireEvent.change(champNom(), { target: { value: 'Bra' } });
  lever();
  await waitFor(() => expect(distantes.get('n0')?.titre).toBe('Alpha renommé'));
  await new Promise((resolve) => setTimeout(resolve, 30));
  rafraichir();
  expect(document.activeElement).toBe(champNom());
  expect(champNom().value).toBe('Bra');
  expect(distantes.get('n1')?.titre).toBe('Bravo fictif');
});
it('signale un nom refusé après être passé à autre chose, et le repropose', async () => {
  const { b, refus } = carnet();
  await afficher(b);
  refus.add('n0');
  await clic('Renommer Alpha fictif');
  fireEvent.change(champNom(), { target: { value: 'Nom précieux' } });
  fireEvent.blur(champNom());
  fireEvent.click(ouvrir('Bravo fictif')!);
  await screen.findByText(/Nom précieux.+Refus simulé/);
  await clic('À trier');
  refus.clear();
  await clic('Renommer Alpha fictif');
  expect(champNom().value).toBe('Nom précieux');
  fireEvent.keyDown(champNom(), { key: 'Enter' });
  await waitFor(() => expect(ouvrir('Nom précieux')).toBeTruthy());
});
it('restaure une note archivée sans la fermer', async () => {
  const { b, distantes } = carnet();
  distantes.set('n1', { ...distantes.get('n1')!, archive: true });
  await afficher(b);
  await clic('Ouvrir Archives');
  fireEvent.click(ouvrir('Bravo fictif')!);
  await clic('Restaurer');
  await screen.findByText('Restauré');
  expect(titreNote().value).toBe('Bravo fictif');
  expect(screen.queryByText(/Note archivée/)).toBeNull();
});
it('ouvre la note avec le focus, puis revient sur la ligne voisine si elle a été rangée', async () => {
  const { b } = carnet();
  await afficher(b);
  ouvrir('Bravo fictif')!.focus();
  fireEvent.click(ouvrir('Bravo fictif')!);
  expect(document.activeElement).toBe(screen.getByRole('article', { name: 'Note ouverte' }));
  fireEvent.click(screen.getByRole('button', { name: /^Ranger, actuellement/ }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Projets' }));
  await screen.findByText('Rangé dans Projets');
  await clic('À trier');
  await waitFor(() => expect(document.activeElement).toBe(ouvrir('Charlie fictif')));
});
it('revient sur la ligne voisine même si le rangement se termine après le retour', async () => {
  const { b, freiner } = carnet();
  await afficher(b);
  fireEvent.click(ouvrir('Bravo fictif')!);
  const lever = freiner();
  fireEvent.click(screen.getByRole('button', { name: /^Ranger, actuellement/ }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Projets' }));
  await clic('À trier');
  lever();
  await screen.findByText('Rangé dans Projets');
  await waitFor(() => expect(document.activeElement).toBe(ouvrir('Charlie fictif')));
});
it('revient à la note après le mode d’emploi', async () => {
  const { b } = carnet();
  await afficher(b);
  fireEvent.click(ouvrir('Bravo fictif')!);
  await clic('Mode d’emploi');
  await clic('Retour à la note');
  expect(titreNote().value).toBe('Bravo fictif');
});
it('enregistre le titre en cours si la note se ferme sans quitter le champ', async () => {
  const { b } = carnet();
  await afficher(b);
  fireEvent.click(ouvrir('Bravo fictif')!);
  fireEvent.change(titreNote(), { target: { value: 'Titre en cours' } });
  await clic('Ouvrir Projets');
  await waitFor(() => expect(b.notes.get('n1')?.titre).toBe('Titre en cours'));
});
const cases = () => screen.getAllByRole<HTMLInputElement>('checkbox');
it('range une sélection limitée à la recherche, puis annule tout le lot', async () => {
  const { b, distantes } = carnet(['Atelier un', 'Alpha fictif', 'Atelier deux']);
  await afficher(b);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'atelier' } });
  await clic('Sélectionner');
  expect(document.activeElement).toBe(cases()[0]);
  await clic('Tout sélectionner');
  expect(screen.getByText('2 sélectionnés')).toBeTruthy();
  await clic('Ranger');
  fireEvent.click(
    within(screen.getByRole('dialog', { name: 'Ranger 2 enregistrements' })).getByRole('button', {
      name: 'Projets',
    }),
  );
  await screen.findByText('2 enregistrements rangés dans Projets');
  expect([...distantes.values()].map((n) => n.dossierId ?? null)).toEqual([PROJETS, null, PROJETS]);
  await clic('Annuler');
  await waitFor(() => expect(cases()).toHaveLength(2));
  expect([...distantes.values()].every((n) => !n.dossierId)).toBe(true);
});
it('n’agit pas sur une ligne cochée puis masquée par la recherche', async () => {
  const { b, distantes } = carnet();
  await afficher(b);
  await clic('Sélectionner');
  await clic('Tout sélectionner');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'bravo' } });
  expect(screen.getByText('1 sélectionné')).toBeTruthy();
  await clic('Archiver');
  await screen.findByText('Archivé');
  expect([...distantes.values()].map((n) => n.archive)).toEqual([false, true, false]);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
  expect(screen.getByText('2 sélectionnés')).toBeTruthy();
});
it('garde cochés les échecs d’un lot et permet d’annuler les réussites', async () => {
  const { b, distantes, refus } = carnet();
  await afficher(b);
  refus.add('n1');
  await clic('Sélectionner');
  await clic('Tout sélectionner');
  await clic('Archiver');
  await screen.findByText('2 enregistrements archivés');
  expect(screen.getByText('1 non archivé. Refus simulé.')).toBeTruthy();
  expect(cases().map((c) => [c.getAttribute('aria-label'), c.checked])).toEqual([
    ['Sélectionner Bravo fictif', true],
  ]);
  await clic('Annuler');
  await waitFor(() => expect(cases()).toHaveLength(3));
  expect([...distantes.values()].some((n) => n.archive)).toBe(false);
  await clic('Terminer');
  expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Sélectionner' }));
});
it('n’archive pas en lot un enregistrement en cours de transcription', async () => {
  const { b, distantes } = carnet();
  distantes.set('n1', { ...distantes.get('n1')!, termine: false });
  await afficher(b);
  await clic('Sélectionner');
  await clic('Tout sélectionner');
  await clic('Archiver');
  await screen.findByText('2 enregistrements archivés');
  expect(screen.getByText(/1 non archivé. .*transcription/)).toBeTruthy();
  expect(distantes.get('n1')?.archive).toBe(false);
});
it('garde la file du départ et reprend une action laissée par la colonne', async () => {
  const { b, distantes } = carnet();
  const { rafraichir } = await afficher(b);
  await clic('Trier à la suite');
  distantes.set('n9', { ...distantes.get('n0')!, id: 'n9', titre: 'Arrivée fictive' });
  await b.synchroniser();
  rafraichir();
  expect(screen.getByText('Tri à la suite · 1 sur 3')).toBeTruthy();
  await clic('Projets');
  await screen.findByText('Tri à la suite · 2 sur 3');
  await clic('Ouvrir Tous');
  expect(screen.getByText('Rangé dans Projets')).toBeTruthy();
  await clic('Annuler');
  await waitFor(() => expect(distantes.get('n0')?.dossierId ?? null).toBeNull());
});
it('trie à la suite depuis l’accueil et laisse la dernière action annulable', async () => {
  const { b, distantes } = carnet();
  await afficher(b);
  await clic('Trier à la suite');
  expect(screen.getByText('Tri à la suite · 1 sur 3')).toBeTruthy();
  await clic('Projets');
  await screen.findByText('Tri à la suite · 2 sur 3');
  await clic('Quitter');
  await waitFor(() => expect(ouvrir('Bravo fictif')).toBeTruthy());
  expect(ouvrir('Alpha fictif')).toBeNull();
  await clic('Annuler');
  await waitFor(() => expect(ouvrir('Alpha fictif')).toBeTruthy());
  expect(distantes.get('n0')?.dossierId ?? null).toBeNull();
  await clic('Ouvrir Tous');
  expect(screen.queryByRole('button', { name: 'Trier à la suite' })).toBeNull();
});
