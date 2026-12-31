// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BilanRoutines, Execution, RoutineInfo } from '../../../api.js';
import { entree, revenir, serveur } from './essais.js';
import { Sources } from './Sources.js';

// L'écran dit l'heure du poste : les tests aussi, où qu'ils tournent.
const a = (jour: number, h: number, min = 0) => new Date(2027, 0, jour, h, min).toISOString();
const execution = (x: Partial<Execution> = {}): Execution => ({
  id: 'x',
  routine: 'inbox',
  statut: 'terminee',
  demandePar: 'planification',
  debut: a(6, 7),
  fin: a(6, 7, 2),
  createdAt: a(6, 7),
  etapes: [],
  rapport: null,
  ...x,
});
const routine = (cle: string, derniere: Execution | null, actif = true): RoutineInfo => ({
  cle,
  nom: cle,
  etapes: [],
  skill: cle,
  actif,
  params: {},
  rythme: '',
  derniere,
});
const poste = (x: Partial<BilanRoutines['poste']> = {}) => ({
  poste: { etat: 'eveille', claude: 'ok', ...x },
});
const simple = (texte: string | null | undefined) => (texte ?? '').replaceAll('\u00a0', ' ');

const ouvrir = (
  o: { routines?: RoutineInfo[]; propre?: boolean; bilan?: object; aLire?: number } = {},
) => {
  const s = serveur(Array.from({ length: o.aLire ?? 0 }, () => entree({ messageALire: true })));
  const etat = {
    routines: o.routines ?? [
      routine('inbox', execution()),
      routine('linkedin', execution({ fin: a(5, 14) })),
      routine('tri', null),
    ],
  };
  s.autres.set('/routines/bilan', () => o.bilan ?? poste());
  s.autres.set('/executions', ({ url, methode }) => {
    const cle = /routines\/([^/]+)\/executions/.exec(url)?.[1] ?? 'inbox';
    const e = execution({
      id: 'neuve',
      routine: cle,
      statut: 'demandee',
      fin: null,
      debut: null,
      createdAt: new Date().toISOString(),
    });
    if (methode === 'POST')
      etat.routines = etat.routines.map((r) => (r.cle === cle ? { ...r, derniere: e } : r));
    return e;
  });
  s.autres.set('/routines', () => etat.routines);
  s.autres.set('/inbox/linkedin', () => ({ lues: 4, nouveaux: 1 }));
  s.autres.set('/inbox/tri/lancer', () => ({ lances: 1, refus: null }));
  vi.stubGlobal('fetch', vi.fn(s.fetch));
  const onReleve = vi.fn();
  render(<Sources slug="simatis" propre={o.propre ?? true} onReleve={onReleve} />);
  return Object.assign(s, { etat, onReleve });
};
const bouton = (nom: string | RegExp, dans: HTMLElement = document.body) =>
  within(dans).getByRole('button', { name: nom });
const menu = async (nom: RegExp = /^Dernières mises à jour/) => {
  fireEvent.click(await screen.findByRole('button', { name: nom }));
  return screen.getByRole('group', { name: /^Dernières mises à jour/ });
};
const source = (dans: HTMLElement, nom: string) =>
  within(dans).getByText(nom).closest('li') as HTMLElement;
const lances = (s: ReturnType<typeof ouvrir>) =>
  s.appels.filter((x) => x.methode === 'POST').map((x) => x.url.replace(/^.*\/i\/simatis\//, ''));

describe('Inbox : d’où viennent les entrées', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(a(6, 10)) });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('dit l’heure de chaque source et lance celle qu’on choisit', async () => {
    const s = ouvrir({ aLire: 2 });
    const b = await screen.findByRole('button', { name: /^Dernières mises à jour/ });
    await waitFor(() => expect(simple(b.textContent)).toBe('À jour à 7 h 02'));
    const m = await menu();
    const lignes = [...m.querySelectorAll('li')].map((l) => simple(l.textContent));
    expect(lignes).toEqual([
      'Mails et agendaLus par Claude à 7 h 02Lire',
      'Site et partenairesArrivent tout seuls, en quelques minutes',
      'LinkedInLu dans votre Chrome hier à 14 hLire',
      'Rangement par ClaudeAprès chaque lecture des mailsRanger',
    ]);

    fireEvent.click(bouton('Lire LinkedIn', source(m, 'LinkedIn')));
    expect(
      await screen.findByText('LinkedIn va s’ouvrir dans votre Chrome pour lire 2 messages.'),
    ).toBeTruthy();
    expect(lances(s)).toEqual(['inbox/linkedin', 'routines/linkedin/executions']);

    fireEvent.click(bouton('Ranger maintenant', source(m, 'Rangement par Claude')));
    expect(await screen.findByText(/Claude relit la liste/)).toBeTruthy();
    expect(lances(s)).toContain('inbox/tri/lancer');

    fireEvent.click(bouton('Lire les mails et l’agenda', source(m, 'Mails et agenda')));
    await waitFor(() => expect(lances(s)).toContain('routines/inbox/executions'));
  });

  it('n’ouvre pas LinkedIn quand il n’y a rien à y lire', async () => {
    const s = ouvrir();
    const m = await menu();
    fireEvent.click(bouton('Lire LinkedIn', source(m, 'LinkedIn')));
    expect(await screen.findByText('Rien de nouveau sur LinkedIn.')).toBeTruthy();
    expect(lances(s)).toEqual(['inbox/linkedin']);
  });

  it('dit combien de messages LinkedIn attendent quand leur lecture est en pause', async () => {
    const s = ouvrir({ aLire: 2, routines: [routine('linkedin', null, false)] });
    const m = await menu();
    expect(source(m, 'LinkedIn').textContent).toContain('Aperçus seulement, lecture en pause');
    fireEvent.click(bouton('Lire LinkedIn', source(m, 'LinkedIn')));
    expect(
      await screen.findByText(/^2 messages à lire sur LinkedIn : leur lecture est en pause/),
    ).toBeTruthy();
    expect(lances(s)).toEqual(['inbox/linkedin']);
  });

  it('suit la lecture jusqu’au bout, puis fait relire la liste', async () => {
    const s = ouvrir();
    await screen.findByText(/À jour/);
    const relancer = bouton("Mettre à jour l'Inbox");
    fireEvent.click(relancer);
    fireEvent.click(relancer);
    await waitFor(() => expect(relancer.getAttribute('aria-busy')).toBe('true'));
    expect(lances(s)).toEqual(['routines/inbox/executions']);
    expect(await screen.findByText('Lecture en cours…')).toBeTruthy();
    expect(s.onReleve).not.toHaveBeenCalled();

    s.etat.routines = [routine('inbox', execution({ fin: a(6, 10) }))];
    act(revenir);
    await waitFor(() => expect(relancer.getAttribute('aria-busy')).toBe('false'));
    expect(simple(screen.getByText(/À jour/).textContent)).toBe('À jour à 10 h');
    // L'écran prévient juste après l'affichage.
    await waitFor(() => expect(s.onReleve).toHaveBeenCalledOnce());
  });

  it('dit que la demande attend quand le Mac dort', async () => {
    ouvrir({
      routines: [
        routine('inbox', execution({ statut: 'demandee', fin: null, createdAt: a(6, 9, 50) })),
      ],
      bilan: poste({ etat: 'muet' }),
    });
    const b = await screen.findByRole('button', { name: /^Dernières mises à jour/ });
    await waitFor(() => expect(b.textContent).toBe('Claude est à l’arrêt'));
    expect(b.className).toContain('mal');
    const m = await menu();
    expect(source(m, 'Mails et agenda').textContent).toContain(
      'Partira tout seul dès que possible',
    );
    expect(within(m).getByText(/votre Mac ne répond pas/)).toBeTruthy();
    expect(within(m).getByRole('link', { name: 'Voir pourquoi' }).getAttribute('href')).toBe(
      '#/simatis/parametres/onglet/routines',
    );
  });

  it('dit une lecture ratée, une source en pause et celle qui manque à un mandat', async () => {
    ouvrir({
      propre: false,
      routines: [
        routine('inbox', execution({ statut: 'echouee' })),
        routine('linkedin', null),
        routine('tri', execution(), false),
      ],
    });
    const m = await menu();
    await waitFor(() =>
      expect(simple(source(m, 'Mails et agenda').textContent)).toContain(
        'La lecture de 7 h 02 n’a pas abouti',
      ),
    );
    expect(within(m).queryByText('LinkedIn')).toBeNull();
    expect(source(m, 'Rangement par Claude').textContent).toBe('Rangement par ClaudeEn pause');
  });

  it('dit quand le serveur refuse de lancer', async () => {
    const s = ouvrir();
    s.autres.delete('/inbox/tri/lancer');
    s.autres.set('/inbox/tri/lancer', () => undefined);
    const m = await menu();
    fireEvent.click(bouton('Ranger maintenant', source(m, 'Rangement par Claude')));
    expect((await screen.findByRole('alert')).textContent).toBe('Le serveur ne répond pas.');
  });
});
