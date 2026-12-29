// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoutinesParametres } from './parametres/Routines.js';

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
let polls = 0;
let liste: unknown[] = [];
let bilan: object = {};
const JAMAIS_VU = { actif: false, poste: null as string | null, vuLe: null as string | null };
let executeur = JAMAIS_VU;

const routine = {
  cle: 'quotidienne',
  nom: 'Routine quotidienne de relance',
  etapes: ['Lire les tâches de relance échues et du jour', 'Rédiger les brouillons, à valider'],
  skill: 'relance-quotidienne',
  actif: true,
  params: { heure: '7h00', jours: 'Jours ouvrés', canaux: ['email', 'appel'], aRelire: 8 },
  rythme: 'Chaque jour ouvré à 7h00, ou à la demande',
  derniere: null,
};
const execution = (statut: string, extra: object = {}) => ({
  id: 'e1',
  routine: 'quotidienne',
  statut,
  demandePar: 'pilote',
  debut: null,
  fin: null,
  createdAt: '2026-10-09T06:00:00Z',
  etapes: [],
  rapport: null,
  ...extra,
});

const sante = {
  routines: [
    {
      cle: 'quotidienne',
      nom: 'Routine quotidienne de relance',
      skill: 'relance-quotidienne',
      actif: true,
      resume: 'Chaque jour ouvré à 7h00, garde au plus 8 relances par email à relire.',
      feu: 'manque',
      controles: [
        {
          id: 'executeur',
          libelle: "L'exécuteur tourne sur l'ordinateur",
          etat: 'manque',
          detail: "Il n'a jamais tourné.",
          action: 'executeur',
        },
        {
          id: 'messagerie',
          libelle: 'Messagerie branchée',
          etat: 'attention',
          detail: "Sans elle, la routine s'arrête.",
          action: 'connexions',
        },
      ],
      etapes: [
        { texte: 'Lire les tâches', besoin: null, bloquee: false },
        { texte: "Vérifier l'historique", besoin: 'messagerie', bloquee: true },
      ],
      derniere: null,
    },
  ],
};

const uneCase = (cle: string, etat: string, heure: string | null = null, detail = '') => ({
  cle,
  etat,
  heure,
  detail: detail || null,
});
const BILAN = {
  jour: '2026-10-09',
  poste: { etat: 'eveille', claude: 'ok' },
  blocage: null,
  notes: null,
  enAttente: 0,
  echecs: [],
  espaces: [
    {
      slug: 'demo',
      nom: 'Atelier Fictif',
      cases: [
        uneCase('inbox', 'fait', '2026-10-09T05:11:00Z'),
        uneCase('tri', 'rien'),
        uneCase('quotidienne', 'connexion', null, 'Messagerie non branchée : rien à rédiger.'),
        uneCase('nettoyage', 'prevu'),
      ],
    },
    {
      slug: 'b',
      nom: 'Mandat B',
      cases: [
        uneCase('inbox', 'echec', '2026-10-09T05:12:00Z', 'Skill absente'),
        uneCase('tri', 'repos', null, 'Non fait'),
        uneCase('quotidienne', 'prevu', '2026-10-09T07:30:00Z'),
        uneCase('nettoyage', 'repos'),
      ],
    },
  ],
};

function fakeFetch(url: string, init?: { method?: string; body?: string }) {
  const method = init?.method ?? 'GET';
  calls.push({ url, method, body: init?.body ? (JSON.parse(init.body) as unknown) : undefined });
  const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
  if (url.endsWith('/executions') && method === 'POST') return json(execution('demandee'));
  if (url.endsWith('/executions/e1')) {
    polls += 1;
    return json(
      polls < 2
        ? execution('en_cours', {
            etapes: [{ etape: 'Lire les tâches', statut: 'fait', at: '2026-10-09T06:00:01Z' }],
          })
        : execution('terminee', {
            rapport: { fait: ['3 brouillons proposés'], attente: ['3 à valider'], echec: [] },
          }),
    );
  }
  if (url.endsWith('/routines/reconnecter')) return json({ ok: true });
  if (url.endsWith('/routines/bilan')) return json(bilan);
  if (url.endsWith('/routines/sante')) {
    const [base] = sante.routines;
    return json({
      ...sante,
      executeur,
      routines: (liste as { cle: string; nom: string }[]).map((r) => ({
        ...base,
        cle: r.cle,
        nom: r.nom,
      })),
    });
  }
  if (method === 'PATCH') return json(routine);
  return json(liste);
}

describe('Routines Claude screens', () => {
  beforeEach(() => {
    calls = [];
    polls = 0;
    liste = [routine];
    bilan = BILAN;
    executeur = JAMAIS_VU;
    vi.stubGlobal('fetch', vi.fn(fakeFetch));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows what is missing, the blocked steps, and leads to the fix', async () => {
    const onConnexions = vi.fn();
    render(<RoutinesParametres slug="demo" onConnexions={onConnexions} />);
    expect(await screen.findByText('Ne peut pas tourner')).toBeTruthy();
    expect(screen.getByText(/0 routine sur 1 prête/)).toBeTruthy();
    expect(screen.getByText(/s'arrête ici : messagerie non branchée/)).toBeTruthy();
    fireEvent.click(screen.getByText('Brancher dans Connexions'));
    expect(onConnexions).toHaveBeenCalled();
  });

  it('« Ce matin » : une ligne par espace, avec l’heure ou la raison', async () => {
    bilan = {
      ...BILAN,
      echecs: [
        { slug: 'b', espace: 'Mandat B', routine: 'Routine Inbox', detail: 'Skill absente' },
      ],
    };
    render(<RoutinesParametres slug="demo" />);
    const table = await screen.findByRole('table', { name: 'Ce matin' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((c) => c.textContent),
    ).toEqual(['Espace', 'Messages lus', 'Inbox triée', 'Relances rédigées', 'Tâches repérées']);
    const lignes = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((l) => [...l.children].map((c) => c.textContent));
    expect(lignes).toEqual([
      ['Atelier Fictif', 'Fait à 7 h 11', 'Rien à faire', 'Connexion à brancher', 'Prévu ensuite'],
      ['Mandat B', 'Échec', 'Non fait', 'Prévu à 9 h 30', 'Pas aujourd’hui'],
    ]);
    expect(screen.getByText('Skill absente')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('1 routine en échec aujourd’hui.');
  });

  it('le bandeau dit l’état réel et propose de reconnecter Claude', async () => {
    bilan = {
      ...BILAN,
      blocage: { type: 'deconnecte', depuis: '2026-10-09T04:10:00Z' },
      enAttente: 2,
    };
    render(<RoutinesParametres slug="demo" />);
    expect(await screen.findByText(/^Claude est déconnecté/)).toBeTruthy();
    expect(screen.queryByText(/partent à l'heure/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reconnecter Claude' }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/reconnecter'))).toBe(true),
    );
  });

  it('le bandeau suit le bilan, relu sans cesse, et non une lecture ancienne', async () => {
    // `executeur` dit encore « jamais vu » : le Mac s'est réveillé depuis.
    render(<RoutinesParametres slug="demo" />);
    const bandeau = await screen.findByRole('status');
    await waitFor(() => expect(bandeau.textContent).toContain('Le Mac et Claude répondent.'));
    cleanup();
    executeur = { actif: true, poste: 'Mac', vuLe: '2026-10-09T06:00:00Z' };
    bilan = { ...BILAN, poste: { etat: 'muet', claude: 'ok' } };
    render(<RoutinesParametres slug="demo" />);
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('Le Mac ne répond pas'),
    );
    expect(screen.getByRole('status').className).not.toContain('green');
  });

  it.each([
    ['limite', /Limite d’usage de Claude atteinte : les prochaines routines attendront/],
    ['reseau', /Claude ne répond pas : les prochaines routines attendront/],
  ])('%s sans rien en attente : le bandeau ne dit pas que tout va bien', async (claude, texte) => {
    executeur = { actif: true, poste: 'Mac', vuLe: '2026-10-09T06:00:00Z' };
    bilan = { ...BILAN, poste: { etat: 'eveille', claude } };
    render(<RoutinesParametres slug="demo" />);
    expect(await screen.findByText(texte)).toBeTruthy();
    expect(screen.getByRole('status').className).not.toContain('green');
  });

  it('un réglage changé se voit aussitôt dans le tableau du matin', async () => {
    render(<RoutinesParametres slug="demo" />);
    await screen.findByRole('table', { name: 'Ce matin' });
    const lectures = () => calls.filter((c) => c.url.endsWith('/routines/bilan')).length;
    const avant = lectures();
    fireEvent.click(screen.getByLabelText('Appels'));
    await waitFor(() => expect(lectures()).toBe(avant + 1));
  });

  it('chaque relecture du bilan relit aussi ce qui manque aux routines', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<RoutinesParametres slug="demo" />);
      await screen.findByRole('table', { name: 'Ce matin' });
      const lectures = () => calls.filter((c) => c.url.endsWith('/routines/sante')).length;
      await act(() => vi.advanceTimersByTimeAsync(1000));
      const avant = lectures();
      await act(() => vi.advanceTimersByTimeAsync(5 * 60_000));
      expect(lectures()).toBe(avant + 1);
      // Une coupure d'un instant ne remplace pas l'écran par une erreur.
      const lire = globalThis.fetch;
      vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
        url.endsWith('/routines/sante')
          ? Promise.reject(new Error('coupure fictive'))
          : lire(url, init),
      );
      await act(() => vi.advanceTimersByTimeAsync(5 * 60_000));
      expect(screen.getByRole('table', { name: 'Ce matin' })).toBeTruthy();
      expect(screen.queryByText(/coupure fictive/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('tant que le bilan n’est pas lu, le bandeau n’annonce pas que tout va bien', async () => {
    const lire = globalThis.fetch;
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      url.endsWith('/routines/bilan') ? new Promise(() => undefined) : lire(url, init),
    );
    executeur = { actif: true, poste: 'Mac', vuLe: '2026-10-09T06:00:00Z' };
    render(<RoutinesParametres slug="demo" />);
    const bandeau = await screen.findByRole('status');
    expect(bandeau.className).not.toContain('green');
    expect(bandeau.textContent).toContain('Le Mac répond.');
  });

  it('saves a setting as soon as it changes', async () => {
    render(<RoutinesParametres slug="demo" />);
    fireEvent.click(await screen.findByLabelText('Appels'));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({
      url: '/api/i/demo/routines/quotidienne',
      body: { params: { canaux: ['email'] } },
    });
  });

  it('sets the time and days of the Inbox routine', async () => {
    liste = [
      {
        ...routine,
        cle: 'inbox',
        nom: 'Routine Inbox',
        skill: 'alimenter-inbox',
        params: { heure: '6h30', jours: 'Jours ouvrés' },
      },
    ];
    render(<RoutinesParametres slug="demo" />);
    fireEvent.change(await screen.findByLabelText('Heure de lancement'), {
      target: { value: '6h00' },
    });
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({
      url: '/api/i/demo/routines/inbox',
      body: { params: { heure: '6h00' } },
    });
    expect(screen.getByLabelText('Jours')).toBeTruthy();
  });
});
