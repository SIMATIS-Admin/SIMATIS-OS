// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ModePresentationContext } from '../shell/modePresentation.js';
import { Cours, CoursListe } from './Cours.js';

const api = vi.hoisted(() => ({
  fetchDecksCours: vi.fn(),
  supprimerSupportCours: vi.fn(),
  fetchTexteCours: vi.fn(),
  lireSourceCours: vi.fn(),
  enregistrerSourceCours: vi.fn(),
  ouvrirEspaceTesteurVma: vi.fn(),
  lancerPassationDiag: vi.fn(),
  ouvrirConsoleDiagnostic: vi.fn(),
  urlFichierCours: (slug: string, deck: string, f: string) => `/api/i/${slug}/cours/${deck}/${f}`,
}));
vi.mock('../api.js', () => api);

const FICHIERS: Record<string, string> = {
  'manifest.json': JSON.stringify({
    titre: 'Restitution fictive',
    generique: { prenom: 'votre interlocuteur' },
    modules: ['01-resultat.md', '02-suite.md'],
    logo: 'img/logo.svg',
    couleur: '#0C376B',
  }),
  '01-resultat.md': `---
titre: Résultat
duree: 20
---

## Bonjour {{client.prenom}}
type: titre

Restitution du diagnostic.

::: notes
Accueillir, 2 minutes.
:::

---

## Les trois dimensions
type: concept

- Outils
- Stratégie

---

## Un piège
type: piege

Attention.
`,
  '02-suite.md': `---
titre: Suite
---

## Proposition
type: atelier
livrable: Un plan d'action

Gauche.

::: colonne

Droite.
`,
  'clients/client-a.json': '{"prenom":"Alex"}',
};

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  api.fetchTexteCours.mockReset();
  api.fetchTexteCours.mockImplementation((_s: string, _d: string, f: string) =>
    f in FICHIERS ? Promise.resolve(FICHIERS[f]) : Promise.reject(new Error(`${f} : introuvable`)),
  );
  location.hash = '#/simatis/cours/deck/exemple-fictif';
});
afterEach(cleanup);

const ouvrir = async () => {
  render(<Cours slug="simatis" deck="exemple-fictif" />);
  await screen.findByRole('heading', { name: /Bonjour/ });
  // Vide les effets : l'écouteur clavier de Cours.tsx doit être branché avant les touches simulées.
  await act(async () => {});
};

describe('Lecteur de supports', () => {
  it('affiche la première slide avec les valeurs génériques et le logo du support', async () => {
    await ouvrir();
    expect(screen.getByRole('heading', { name: 'Bonjour votre interlocuteur' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Restitution fictive' }).getAttribute('src')).toBe(
      '/api/i/simatis/cours/exemple-fictif/img/logo.svg',
    );
    expect(screen.getByText('Titre')).toBeTruthy();
  });

  it('remplace les variables par le profil client demandé dans l’adresse', async () => {
    location.hash = '#/simatis/cours/deck/exemple-fictif?client=client-a';
    await ouvrir();
    expect(screen.getByRole('heading', { name: 'Bonjour Alex' })).toBeTruthy();
  });

  it('avance et recule aux flèches, et passe au module suivant en fin de module', async () => {
    await ouvrir();
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(screen.getByRole('heading', { name: 'Les trois dimensions' })).toBeTruthy();
    fireEvent.keyDown(document, { key: ' ' });
    expect(screen.getByRole('heading', { name: 'Un piège' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(screen.getByRole('heading', { name: 'Proposition' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'ArrowLeft' });
    expect(screen.getByRole('heading', { name: 'Un piège' })).toBeTruthy();
  });

  it('change de module avec les chiffres et les flèches haut et bas', async () => {
    await ouvrir();
    fireEvent.keyDown(document, { key: '2' });
    expect(screen.getByRole('heading', { name: 'Proposition' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'ArrowUp' });
    expect(screen.getByRole('heading', { name: /Bonjour/ })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'ArrowDown' });
    expect(screen.getByRole('heading', { name: 'Proposition' })).toBeTruthy();
  });

  it('garde la position dans l’adresse', async () => {
    await ouvrir();
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(location.hash).toContain('m=0');
    expect(location.hash).toContain('s=1');
  });

  it('reprend à la position de l’adresse', async () => {
    location.hash = '#/simatis/cours/deck/exemple-fictif?m=1&s=0';
    render(<Cours slug="simatis" deck="exemple-fictif" />);
    expect(await screen.findByRole('heading', { name: 'Proposition' })).toBeTruthy();
    expect(screen.getByText(/Un plan d'action/)).toBeTruthy();
  });

  it('affiche les notes à la touche N, avec la slide suivante', async () => {
    await ouvrir();
    expect(screen.queryByLabelText('Notes du formateur')).toBeNull();
    fireEvent.keyDown(document, { key: 'n' });
    const notes = screen.getByLabelText('Notes du formateur');
    expect(notes.textContent).toContain('Accueillir, 2 minutes.');
    expect(notes.textContent).toContain('Les trois dimensions');
  });

  it('modifie la slide : ouvre le fichier du module, enregistre avec sa version, relit le support', async () => {
    api.lireSourceCours.mockReset();
    api.enregistrerSourceCours.mockReset();
    api.lireSourceCours.mockResolvedValue({ contenu: '## Bonjour\n', version: '7' });
    api.enregistrerSourceCours.mockResolvedValue('8');
    await ouvrir();
    const appels = api.fetchTexteCours.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Modifier' }));
    const zone = await screen.findByLabelText(/Contenu de 01-resultat\.md/);
    await waitFor(() => expect((zone as HTMLTextAreaElement).value).toBe('## Bonjour\n'));
    fireEvent.change(zone, { target: { value: '## Salut\n' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() =>
      expect(api.enregistrerSourceCours).toHaveBeenCalledWith(
        'simatis',
        'exemple-fictif',
        '01-resultat.md',
        '## Salut\n',
        '7',
      ),
    );
    await waitFor(() => expect(api.fetchTexteCours.mock.calls.length).toBeGreaterThan(appels));
    expect(await screen.findByText('Enregistré')).toBeTruthy();
  });

  it('dit pourquoi un enregistrement échoue, et garde le texte saisi', async () => {
    api.lireSourceCours.mockReset();
    api.enregistrerSourceCours.mockReset();
    api.lireSourceCours.mockResolvedValue({ contenu: 'a', version: '1' });
    api.enregistrerSourceCours.mockRejectedValue(
      new Error('Ce fichier a changé depuis son ouverture.'),
    );
    await ouvrir();
    fireEvent.keyDown(document, { key: 'e' });
    const zone = await screen.findByLabelText<HTMLTextAreaElement>(/Contenu de/);
    await waitFor(() => expect(zone.value).toBe('a'));
    fireEvent.change(zone, { target: { value: 'b' } });
    fireEvent.keyDown(zone, { key: 's', ctrlKey: true });
    expect(await screen.findByText(/a changé depuis son ouverture/)).toBeTruthy();
    expect(zone.value).toBe('b');
  });

  it('passe en plein écran au bouton et à la touche F, sans quitter le cadre de l’OS', async () => {
    const basculer = vi.fn();
    const requestFullscreen = vi.fn();
    HTMLElement.prototype.requestFullscreen = requestFullscreen;
    try {
      render(
        <ModePresentationContext.Provider value={{ actif: false, basculer }}>
          <Cours slug="simatis" deck="exemple-fictif" />
        </ModePresentationContext.Provider>,
      );
      await screen.findByRole('heading', { name: /Bonjour/ });
      await act(async () => {});
      fireEvent.click(screen.getByRole('button', { name: 'Plein écran' }));
      fireEvent.keyDown(document, { key: 'f' });
      expect(basculer).toHaveBeenCalledTimes(2);
      // Le plein écran du navigateur masquerait la colonne de gauche de l'OS.
      expect(requestFullscreen).not.toHaveBeenCalled();
    } finally {
      delete (HTMLElement.prototype as { requestFullscreen?: unknown }).requestFullscreen;
    }
  });

  it('masque la barre du bas, en plein écran ou non : un bouton à bascule ou la touche B', async () => {
    for (const actif of [true, false]) {
      render(
        <ModePresentationContext.Provider value={{ actif, basculer: vi.fn() }}>
          <Cours slug="simatis" deck="exemple-fictif" />
        </ModePresentationContext.Provider>,
      );
      await screen.findByRole('heading', { name: /Bonjour/ });
      await act(async () => {});
      const racine = screen.getByRole('region');
      const bouton = screen.getByRole('button', { name: 'Masquer la barre' });
      expect(racine.className).not.toContain('barre-masquee');
      expect(bouton.getAttribute('aria-pressed')).toBe('false');
      fireEvent.click(bouton);
      expect(racine.className).toContain('barre-masquee');
      // Allumé tant que la barre est masquée.
      expect(bouton.getAttribute('aria-pressed')).toBe('true');
      fireEvent.keyDown(document, { key: 'b' });
      expect(racine.className).not.toContain('barre-masquee');
      expect(bouton.getAttribute('aria-pressed')).toBe('false');
      cleanup();
    }
  });

  it('affiche en plein écran le chrono de la durée prévue du support, et seulement là', async () => {
    for (const actif of [false, true]) {
      render(
        <ModePresentationContext.Provider value={{ actif, basculer: vi.fn() }}>
          <Cours slug="simatis" deck="exemple-fictif" />
        </ModePresentationContext.Provider>,
      );
      await screen.findByRole('heading', { name: /Bonjour/ });
      await act(async () => {});
      // Un seul module a une durée (20 minutes) : c'est la durée du support.
      const chrono = screen.queryByRole('button', { name: /Temps restant 20:00/ });
      expect(Boolean(chrono)).toBe(actif);
      cleanup();
    }
  });

  it('affiche l’aide des raccourcis à la touche ?', async () => {
    await ouvrir();
    fireEvent.keyDown(document, { key: '?' });
    expect(screen.getByRole('dialog', { name: 'Raccourcis' })).toBeTruthy();
  });

  it('laisse une slide en markdown occuper toute la zone', async () => {
    await ouvrir();
    expect(screen.getByRole('region').className).not.toContain('ajuste');
  });

  it('découpe une slide en colonnes', async () => {
    location.hash = '#/simatis/cours/deck/exemple-fictif?m=1&s=0';
    render(<Cours slug="simatis" deck="exemple-fictif" />);
    await screen.findByRole('heading', { name: 'Proposition' });
    expect(document.querySelectorAll('.cours-colonne')).toHaveLength(2);
  });

  it('dit pourquoi un support ne s’ouvre pas', async () => {
    api.fetchTexteCours.mockRejectedValue(new Error('manifest.json : fichier introuvable'));
    render(<Cours slug="simatis" deck="absent" />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText(/fichier introuvable/)).toBeTruthy();
  });
});

describe('Fin de présentation', () => {
  it('supprime le support après confirmation, puis revient à la liste', async () => {
    api.supprimerSupportCours.mockReset();
    api.supprimerSupportCours.mockResolvedValue(undefined);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await ouvrir();
    fireEvent.click(screen.getByRole('button', { name: 'Terminer et supprimer' }));
    await waitFor(() =>
      expect(api.supprimerSupportCours).toHaveBeenCalledWith('simatis', 'exemple-fictif'),
    );
    await waitFor(() => expect(location.hash).toBe('#/simatis/cours'));
  });

  it('ne supprime rien si l’on annule', async () => {
    api.supprimerSupportCours.mockReset();
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    await ouvrir();
    fireEvent.click(screen.getByRole('button', { name: 'Terminer et supprimer' }));
    expect(api.supprimerSupportCours).not.toHaveBeenCalled();
  });
});

describe('Présentation permanente', () => {
  const PERMANENT: Record<string, string> = {
    'manifest.json': JSON.stringify({
      titre: 'Présentation fictive',
      format: 'html',
      permanent: true,
      action: 'testeur-vma',
      parties: [{ titre: 'A', slides: ['slides/une.html'] }],
    }),
    'slides/une.html': '<section id="une"><h2>Première</h2></section>',
  };
  beforeEach(() => {
    api.fetchTexteCours.mockImplementation((_s: string, _d: string, f: string) =>
      f in PERMANENT ? Promise.resolve(PERMANENT[f]) : Promise.reject(new Error('introuvable')),
    );
    location.hash = '#/simatis/cours/deck/presentation-fictive';
  });

  it('ne propose pas de la supprimer', async () => {
    render(<Cours slug="simatis" deck="presentation-fictive" />);
    await screen.findByRole('button', { name: 'Notes' });
    expect(screen.queryByRole('button', { name: 'Terminer et supprimer' })).toBeNull();
  });

  it('ouvre le module d’essai du Test VMA dans un nouvel onglet', async () => {
    const onglet = { location: { href: '' }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(onglet as unknown as Window);
    api.ouvrirEspaceTesteurVma.mockResolvedValue({ lien: 'https://exemple.test/testeur' });
    render(<Cours slug="simatis" deck="presentation-fictive" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Module d’essai' }));
    await waitFor(() => expect(onglet.location.href).toBe('https://exemple.test/testeur'));
    expect(api.ouvrirEspaceTesteurVma).toHaveBeenCalledWith('simatis');
  });
});

describe('Lecteur, présentation du diagnostic', () => {
  const DIAG: Record<string, string> = {
    'manifest.json': JSON.stringify({
      titre: 'Présentation fictive',
      format: 'html',
      permanent: true,
      action: 'console-diagnostic',
      parties: [{ titre: 'A', slides: ['slides/une.html'] }],
    }),
    'slides/une.html': '<section id="une"><h2>Première</h2></section>',
  };
  beforeEach(() => {
    api.fetchTexteCours.mockImplementation((_s: string, _d: string, f: string) =>
      f in DIAG ? Promise.resolve(DIAG[f]) : Promise.reject(new Error('introuvable')),
    );
    location.hash = '#/simatis/cours/deck/presentation-fictive';
  });

  it('ouvre la console du diagnostic dans un nouvel onglet, sans module d’essai VMA', async () => {
    const onglet = { location: { href: '' }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(onglet as unknown as Window);
    api.ouvrirConsoleDiagnostic.mockResolvedValue({ lien: 'https://exemple.test/console' });
    render(<Cours slug="simatis" deck="presentation-fictive" />);
    expect(await screen.findByRole('button', { name: 'Console du diagnostic' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Module d’essai' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Console du diagnostic' }));
    await waitFor(() => expect(onglet.location.href).toBe('https://exemple.test/console'));
    expect(api.ouvrirConsoleDiagnostic).toHaveBeenCalledWith('simatis');
  });
});

describe('Lecteur, support d’ouverture d’un projet de diagnostic', () => {
  const PROJET = '3f1c9a52-7d0e-4b8a-9c11-2a6b5e8d4f70';
  const OUVERTURE: Record<string, string> = {
    'manifest.json': JSON.stringify({
      titre: 'Introduction fictive',
      format: 'html',
      diagnosticProjet: PROJET,
      parties: [{ titre: 'A', slides: ['slides/une.html', 'slides/fin.html'] }],
    }),
    'slides/une.html': '<section id="une"><h2>Première</h2></section>',
    'slides/fin.html': '<section id="fin"><h2>Dernière</h2></section>',
  };
  beforeEach(() => {
    api.fetchTexteCours.mockImplementation((_s: string, _d: string, f: string) =>
      f in OUVERTURE ? Promise.resolve(OUVERTURE[f]) : Promise.reject(new Error('introuvable')),
    );
    location.hash = '#/simatis/cours/deck/introduction-fictive';
  });

  it('propose de lancer le diagnostic seulement sur la dernière slide', async () => {
    const onglet = { location: { href: '' }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(onglet as unknown as Window);
    api.lancerPassationDiag.mockResolvedValue({ lien: 'https://exemple.test/diag', expireLe: '' });
    render(<Cours slug="simatis" deck="introduction-fictive" />);
    await screen.findByRole('button', { name: 'Notes' });
    expect(screen.queryByRole('button', { name: /Lancer le diagnostic/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Slide suivante' }));
    const lancer = await screen.findByRole('button', { name: /Lancer le diagnostic/ });
    // Un simple triangle de lecture, posé dans la slide à droite du titre.
    expect(lancer.textContent).toBe('▶');
    expect(lancer.classList.contains('sur-slide')).toBe(true);
    expect(lancer.closest('.cours-html')).not.toBeNull();
    fireEvent.click(lancer);
    await waitFor(() => expect(onglet.location.href).toBe('https://exemple.test/diag'));
    expect(api.lancerPassationDiag).toHaveBeenCalledWith('simatis', PROJET);
  });
});

describe('Lecteur, support en HTML libre', () => {
  const HTML: Record<string, string> = {
    'manifest.json': JSON.stringify({
      titre: 'Deck HTML fictif',
      format: 'html',
      css: 'deck.css',
      polices: [],
      parties: [
        { titre: 'Accueil', duree: 4, slides: ['slides/une.html', 'slides/deux.html'] },
        { titre: 'Suite', slides: ['slides/trois.html'] },
      ],
    }),
    'deck.css': 'section { color: #0b2038; }',
    'slides/une.html': '<section id="une"><h2>Première</h2><aside>Note une.</aside></section>',
    'slides/deux.html': '<section id="deux"><h2>Deuxième</h2></section>',
    'slides/trois.html': '<section id="trois"><h2>Troisième</h2></section>',
  };
  beforeEach(() => {
    api.fetchTexteCours.mockImplementation((_s: string, _d: string, f: string) =>
      f in HTML ? Promise.resolve(HTML[f]) : Promise.reject(new Error(`${f} : introuvable`)),
    );
    location.hash = '#/simatis/cours/deck/html-fictif';
  });

  // Le cadre de la slide en cours (les voisines sont chargées d'avance, cachées).
  const cadre = () => document.querySelector('.cours-couche[data-courante] iframe');
  const couche = (id: string) =>
    [...document.querySelectorAll('.cours-couche')].find((c) =>
      c.querySelector('iframe')?.getAttribute('srcdoc')?.includes(`id="${id}"`),
    );

  it('affiche chaque slide dans un cadre isolé, sans droits', async () => {
    render(<Cours slug="simatis" deck="html-fictif" />);
    await waitFor(() => expect(cadre()).not.toBeNull());
    expect(cadre()!.getAttribute('sandbox')).toBe('');
    expect(cadre()!.getAttribute('srcdoc')).toContain('<h2>Première</h2>');
    expect(cadre()!.getAttribute('srcdoc')).toContain('section { color: #0b2038; }');
    expect(cadre()!.getAttribute('srcdoc')).not.toContain('Note une.');
  });

  it('ajuste le cadre à la slide 16:9, sans bandes autour, sauf quand un volet s’ouvre à côté', async () => {
    render(<Cours slug="simatis" deck="html-fictif" />);
    await waitFor(() => expect(cadre()).not.toBeNull());
    const racine = screen.getByRole('region');
    expect(racine.className).toContain('ajuste');
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }));
    expect(racine.className).not.toContain('ajuste');
  });

  it('navigue entre les slides et les parties, et affiche les notes', async () => {
    render(<Cours slug="simatis" deck="html-fictif" />);
    await waitFor(() => expect(cadre()).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }));
    expect((await screen.findByLabelText('Notes du formateur')).textContent).toContain('Note une.');
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(cadre()!.getAttribute('srcdoc')).toContain('<h2>Deuxième</h2>');
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(cadre()!.getAttribute('srcdoc')).toContain('<h2>Troisième</h2>');
    expect(screen.getByText('1 / 1', { exact: false })).toBeTruthy();
  });

  it('charge d’avance les slides voisines, cachées, même d’une partie à l’autre', async () => {
    location.hash = '#/simatis/cours/deck/html-fictif?m=0&s=1';
    render(<Cours slug="simatis" deck="html-fictif" />);
    await waitFor(() => expect(cadre()).not.toBeNull());
    expect(cadre()!.getAttribute('srcdoc')).toContain('id="deux"');
    expect(couche('une')?.getAttribute('aria-hidden')).toBe('true');
    expect(couche('trois')?.getAttribute('aria-hidden')).toBe('true');
    expect(couche('trois')?.querySelector('iframe')?.getAttribute('tabindex')).toBe('-1');
  });

  it('n’affiche une nouvelle slide qu’une fois chargée, en fondu par-dessus l’ancienne', async () => {
    render(<Cours slug="simatis" deck="html-fictif" />);
    await waitFor(() => expect(cadre()).not.toBeNull());
    fireEvent.load(couche('une')!.querySelector('iframe')!);
    await waitFor(() => expect(couche('une')!.classList.contains('on')).toBe(true));
    // Saut à la partie 2 : sa slide n'était pas chargée d'avance.
    expect(couche('trois')).toBeUndefined();
    fireEvent.keyDown(document, { key: '2' });
    // Pas encore chargée : l'ancienne reste affichée, aucune page blanche entre les deux.
    expect(couche('trois')!.classList.contains('on')).toBe(false);
    expect(couche('une')!.classList.contains('on')).toBe(true);
    fireEvent.load(couche('trois')!.querySelector('iframe')!);
    await waitFor(() => expect(couche('trois')!.classList.contains('on')).toBe(true));
    expect(couche('une')!.classList.contains('on')).toBe(false);
  });

  it('pose la barre de commande sous l’écran, jamais dedans', async () => {
    render(<Cours slug="simatis" deck="html-fictif" />);
    await waitFor(() => expect(cadre()).not.toBeNull());
    const barre = screen.getByRole('navigation', { name: 'Navigation du support' });
    expect(barre.closest('.cours-cadre')).toBeNull();
    expect(barre.parentElement).toBe(screen.getByRole('region'));
  });
});

describe('Archive PDF', () => {
  const HTML = {
    'manifest.json': JSON.stringify({
      titre: 'Deck HTML fictif',
      format: 'html',
      css: 'deck.css',
      parties: [{ titre: 'A', slides: ['slides/une.html', 'slides/deux.html'] }],
    }),
    'deck.css': 'section { color: red; }',
    'slides/une.html': '<section id="une"><h2>Première</h2></section>',
    'slides/deux.html': '<section id="deux"><h2>Deuxième</h2></section>',
  } as Record<string, string>;

  it('imprime le support entier, une slide par page, dans un cadre sans script', async () => {
    api.fetchTexteCours.mockImplementation((_s: string, _d: string, f: string) =>
      f in HTML ? Promise.resolve(HTML[f]) : Promise.reject(new Error('introuvable')),
    );
    location.hash = '#/simatis/cours/deck/html-fictif';
    render(<Cours slug="simatis" deck="html-fictif" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Imprimer en PDF' }));
    const cadre = document.querySelector<HTMLIFrameElement>('iframe[aria-hidden="true"]')!;
    expect(cadre.getAttribute('sandbox')).toBe('allow-same-origin allow-modals');
    expect(cadre.getAttribute('sandbox')).not.toContain('allow-scripts');
    const doc = cadre.getAttribute('srcdoc')!;
    expect(doc.match(/class="pg-impr"/g)).toHaveLength(2);
    expect(doc).toContain('<h2>Première</h2>');
    expect(doc).toContain('<h2>Deuxième</h2>');
    expect(doc).toContain('@page{size:1920px 1080px;margin:0}');
    cadre.remove();
  });

  it('un support en markdown n’a pas ce bouton', async () => {
    location.hash = '#/simatis/cours/deck/exemple-fictif';
    api.fetchTexteCours.mockImplementation((_s: string, _d: string, f: string) =>
      f in FICHIERS ? Promise.resolve(FICHIERS[f]) : Promise.reject(new Error('introuvable')),
    );
    render(<Cours slug="simatis" deck="exemple-fictif" />);
    await screen.findByRole('heading', { name: /Bonjour/ });
    expect(screen.queryByRole('button', { name: 'Imprimer en PDF' })).toBeNull();
  });
});

describe('Liste des supports', () => {
  it('propose chaque support, qui ouvre le lecteur', async () => {
    api.fetchDecksCours.mockResolvedValue([
      {
        id: 'exemple-fictif',
        titre: 'Support fictif',
        soustitre: 'Pour les tests',
        permanent: false,
        slides: null,
        duree: null,
      },
    ]);
    render(<CoursListe slug="simatis" />);
    const lien = await screen.findByRole('link', { name: /Support fictif/ });
    expect(lien.getAttribute('href')).toBe('#/simatis/cours/deck/exemple-fictif');
  });

  it('range les présentations permanentes en premier, avec leurs slides et leur durée', async () => {
    api.fetchDecksCours.mockResolvedValue([
      {
        id: 'b-rdv',
        titre: 'Restitution fictive',
        soustitre: '',
        permanent: false,
        slides: 4,
        duree: null,
      },
      {
        id: 'a-pres',
        titre: 'Présentation fictive',
        soustitre: 'Générique',
        permanent: true,
        slides: 9,
        duree: 15,
      },
    ]);
    render(<CoursListe slug="simatis" />);
    const titres = await screen.findAllByRole('heading', { level: 2 });
    expect(titres.map((h) => h.getAttribute('aria-label'))).toEqual([
      'Présentations',
      'Supports de rendez-vous',
    ]);
    const liens = screen.getAllByRole('link');
    expect(liens.map((l) => l.getAttribute('href'))).toEqual([
      '#/simatis/cours/deck/a-pres',
      '#/simatis/cours/deck/b-rdv',
    ]);
    expect(liens[0]!.textContent).toContain('9 slides');
    expect(liens[0]!.textContent).toContain('15 min');
    expect(liens[1]!.textContent).toContain('4 slides');
    expect(liens[1]!.textContent).not.toContain('Générique');
  });

  it('n’affiche pas un groupe vide', async () => {
    api.fetchDecksCours.mockResolvedValue([
      {
        id: 'a-pres',
        titre: 'Présentation fictive',
        soustitre: '',
        permanent: true,
        slides: 1,
        duree: null,
      },
    ]);
    render(<CoursListe slug="simatis" />);
    await screen.findByRole('link', { name: /Présentation fictive/ });
    expect(screen.queryByRole('heading', { name: 'Supports de rendez-vous' })).toBeNull();
    expect(screen.getByRole('link').textContent).toContain('1 slide');
  });

  it('dit quand aucun dossier n’est configuré', async () => {
    api.fetchDecksCours.mockRejectedValue(new Error("Aucun dossier de supports n'est configuré."));
    render(<CoursListe slug="simatis" />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/Aucun dossier/));
  });
});
