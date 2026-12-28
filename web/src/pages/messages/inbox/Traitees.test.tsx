// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SujetVue } from '../../../api.js';
import { Entrees } from './Entrees.js';
import { entree, serveur } from './essais.js';
import type { VueInbox } from './regles.js';

// L'écran dit l'heure du poste : les tests aussi, où qu'ils tournent.
const a = (jour: number, h: number, min = 0) => new Date(2027, 0, jour, h, min).toISOString();
const contact = (nom: string) => ({ id: nom, nom });
const close = (x: Partial<SujetVue>): SujetVue =>
  entree({
    statut: 'sans_suite',
    traitePar: 'pilote',
    traiteAt: a(6, 9, 5),
    ...x,
  });
const simple = (texte: string | null | undefined) => (texte ?? '').replaceAll('\u00a0', ' ');

const ouvrir = (closes: SujetVue[], vue: VueInbox = 'traitees') => {
  const s = serveur([]);
  s.closes = closes;
  vi.stubGlobal('fetch', vi.fn(s.fetch));
  render(<Entrees slug="simatis" vue={vue} />);
  return s;
};
const ligne = async (titre: string) =>
  (await screen.findByRole('button', { name: new RegExp(titre) })).closest('li')!;
const deplier = async (titre: string) => {
  const li = await ligne(titre);
  fireEvent.click(within(li).getByRole('button', { name: new RegExp(titre) }));
  return li;
};
const titres = () => screen.getAllByRole('heading', { level: 3 }).map((h) => simple(h.textContent));
const bouton = (nom: string | RegExp, dans: HTMLElement = document.body) =>
  within(dans).getByRole('button', { name: nom });

describe('Inbox : ce qui est déjà fait', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(a(6, 10)) });
    localStorage.clear();
    location.hash = '#/simatis/messages/onglet/inbox?vue=traitees';
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('range les entrées traitées par jour et par rangement, et remet un rangement entier', async () => {
    const s = ouvrir([
      // Rangée seule, elle n'est le rangement de personne.
      close({ id: 'a', titre: 'Seule', contact: contact('Camille Exemple'), lot: 'r0' }),
      close({ id: 'b', titre: 'Rangée une', lot: 'r1', traiteAt: a(6, 8, 5) }),
      close({
        id: 'c',
        titre: 'Rangée deux',
        lot: 'r1',
        statut: 'tache',
        tacheId: 't',
        traiteAt: a(6, 8, 5),
      }),
      close({ id: 'd', titre: 'De la veille', traiteAt: a(5, 16) }),
      close({ id: 'e', titre: 'Plus ancienne', traiteAt: a(2, 16) }),
      close({ id: 'f', titre: 'Sans le pilote', traitePar: 'agent' }),
    ]);
    expect((await ligne('Seule')).textContent).toContain('Classée sans suite');
    expect(titres()).toEqual([
      'Aujourd’hui 1',
      'Rangement de 8 h 05 2Tout remettre',
      'Hier 1',
      'Samedi 2 janvier 1',
    ]);
    expect((await ligne('Rangée deux')).textContent).toContain('Tâche créée');
    expect(screen.queryByText('Sans le pilote')).toBeNull();
    // Rien à passer en revue ici, rien à demander à Claude.
    expect(screen.queryByRole('button', { name: /Passer en revue/ })).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();

    fireEvent.click(bouton('Tout remettre'));
    expect(await screen.findByText('2 entrées remises dans « À décider ».')).toBeTruthy();
    expect(s.vers('/remettre').map((x) => x.corps)).toEqual([{ lot: 'r1' }]);
    await waitFor(() => expect(screen.queryByText('Rangée une')).toBeNull());
    expect(screen.getByText('Seule')).toBeTruthy();
  });

  it('un message parti se relit et ne se reprend pas', async () => {
    const s = ouvrir([
      close({
        titre: 'Réponse partie',
        statut: 'traite',
        issue: 'reponse',
        origine: 'messagerie',
        conversation: 'c1',
        recuLe: a(5, 9),
        brouillon: 'Bonjour Camille, c’est noté.',
        reponsePreparee: {
          objet: null,
          texte: 'Texte de Claude, corrigé depuis.',
          lienBrouillon: null,
          prepareeLe: a(5, 9),
        },
      }),
      close({ id: 'z', titre: 'Classée', contact: contact('Camille Exemple') }),
    ]);
    const partie = await deplier('Réponse partie');
    expect(bouton(/Réponse partie/, partie).getAttribute('aria-expanded')).toBe('true');
    expect(partie.querySelector('blockquote')?.textContent).toBe('Bonjour Camille, c’est noté.');
    expect(simple(partie.textContent)).toContain('Mail, hier à 9 h.');
    expect(within(partie).queryByRole('button', { name: 'Remettre à décider' })).toBeNull();
    const mail = () => screen.getAllByRole('link', { name: 'Voir le mail' });
    expect(mail().map((l) => l.getAttribute('href'))).toEqual(['#/simatis/messages/mail/c1']);

    fireEvent.click(bouton('Remettre à décider', await deplier('Classée')));
    expect(await screen.findByText('Camille Exemple : remise dans « À décider ».')).toBeTruthy();
    expect(s.vers('/remettre').map((x) => x.corps)).toEqual([{ ids: ['z'] }]);
  });

  it('une proposition décidée dit sa décision et ne se reprend pas', async () => {
    const proposee = (id: string, statut: 'appliquee' | 'ecartee') =>
      close({
        id,
        titre: `Proposition ${id}`,
        type: 'a_valider',
        origine: 'os',
        proposition: { id, statut, type: 'message', contenu: {} } as SujetVue['proposition'],
      });
    ouvrir([proposee('retenue', 'appliquee'), proposee('refusée', 'ecartee')]);
    const lues = { retenue: 'Proposition validée', refusée: 'Proposition écartée' };
    for (const [id, dit] of Object.entries(lues)) {
      const li = await deplier(`Proposition ${id}`);
      expect(simple(li.textContent)).toContain(dit);
      expect(within(li).queryByRole('button', { name: 'Remettre à décider' })).toBeNull();
    }
  });

  it('dit pourquoi une remise est refusée, et la ligne reste', async () => {
    const s = ouvrir([close({ id: 'z', titre: 'Classée', contact: contact('Camille Exemple') })]);
    s.autres.set('/inbox/remettre', () => ({
      faits: [],
      refuses: [{ id: 'z', raison: 'Un message parti ne se reprend pas.' }],
      tachesGardees: 0,
    }));
    fireEvent.click(bouton('Remettre à décider', await deplier('Classée')));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Camille Exemple : rien n’a changé. Un message parti ne se reprend pas.',
    );
    expect(await ligne('Classée')).toBeTruthy();
  });

  it('dit qu’une tâche changée ou partie dans le CRM y reste', async () => {
    const s = ouvrir([close({ id: 'z', titre: 'En tâche', statut: 'tache', tacheId: 't' })]);
    s.autres.set('/inbox/remettre', () => ({ faits: ['z'], refuses: [], tachesGardees: 1 }));
    fireEvent.click(bouton('Remettre à décider', await deplier('En tâche')));
    expect((await screen.findByRole('alert')).textContent).toBe(
      '1 tâche reste : elle a été changée depuis, ou envoyée dans le CRM.',
    );
  });

  it('« Faites par Claude » montre ce qui l’a été sans le pilote', async () => {
    ouvrir(
      [
        close({
          titre: 'Question du partenaire',
          statut: 'traite',
          issue: 'reponse',
          traitePar: 'agent',
        }),
        close({ titre: 'Décidée par le pilote' }),
        // D'avant que l'OS retienne qui a décidé.
        close({ titre: 'Ancienne', traitePar: null }),
      ],
      'claude',
    );
    expect((await ligne('Question du partenaire')).textContent).toContain('Réponse envoyée');
    expect(screen.queryByText('Décidée par le pilote')).toBeNull();
    expect(screen.queryByText('Ancienne')).toBeNull();
    expect(screen.getByText(/Ce que Claude a fait sans vous demander/)).toBeTruthy();
  });

  it('le clavier parcourt et déplie les lignes', async () => {
    ouvrir([close({ id: 'a', titre: 'Première' }), close({ id: 'b', titre: 'Deuxième' })]);
    await ligne('Première');
    fireEvent.keyDown(document.body, { key: 'j' });
    fireEvent.keyDown(document.activeElement!, { key: 'j' });
    expect(document.activeElement?.textContent).toContain('Deuxième');
    fireEvent.keyDown(document.activeElement!, { key: 'o' });
    expect(document.activeElement?.getAttribute('aria-expanded')).toBe('true');
  });

  it('dit quand il n’y a rien, et quand la lecture échoue', async () => {
    const s = ouvrir([]);
    expect(await screen.findByText('Rien ici')).toBeTruthy();
    cleanup();
    s.autres.set('filtre=closes', () => undefined);
    render(<Entrees slug="simatis" vue="traitees" />);
    expect(await screen.findByText('Ces entrées ne se chargent pas')).toBeTruthy();
    s.autres.delete('filtre=closes');
    fireEvent.click(bouton('Réessayer'));
    expect(await screen.findByText('Rien ici')).toBeTruthy();
  });
});
