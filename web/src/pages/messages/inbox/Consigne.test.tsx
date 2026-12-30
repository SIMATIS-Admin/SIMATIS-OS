// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChangementAssistant, SujetVue } from '../../../api.js';
import { EcranEssai } from './EcranEssai.js';
import { claude, entree, revenir, serveur, type Demande } from './essais.js';

const midi = (jour: string) => `${jour}T11:00:00.000Z`;
const contact = (nom: string) => ({ id: nom, nom });
type Reponse = Parameters<typeof claude>[1];

const ouvrir = (
  entrees: SujetVue[],
  repondre: Reponse,
  { id, applique }: { id?: string; applique?: object } = {},
) => {
  const s = serveur(entrees);
  claude(s, repondre, applique);
  vi.stubGlobal('fetch', vi.fn(s.fetch));
  history.replaceState(null, '', `#/simatis/messages/${id ? `entree/${id}` : 'onglet/inbox'}`);
  render(<EcranEssai />);
  return s;
};
const trois = () => [
  entree({ id: 'a', titre: 'Première', echeance: midi('2027-01-06'), contact: contact('Camille') }),
  entree({ id: 'b', titre: 'Deuxième', echeance: midi('2027-01-07'), contact: contact('Alix') }),
  entree({ id: 'c', titre: 'Troisième', echeance: midi('2027-01-08'), contact: contact('Sacha') }),
];
const bouton = (nom: string | RegExp, dans: HTMLElement = document.body) =>
  within(dans).getByRole('button', { name: nom });
const champ = () => screen.findByRole<HTMLInputElement>('textbox', { name: /^Demander à Claude/ });
const demander = async (texte: string) => {
  const c = await champ();
  fireEvent.change(c, { target: { value: texte } });
  fireEvent.click(bouton('Envoyer à Claude'));
  await screen.findByRole('button', { name: 'Ne plus attendre' });
  act(revenir);
};
const demandes = (s: ReturnType<typeof ouvrir>) =>
  s.vers('/inbox/assistant').filter((a) => a.methode === 'POST' && a.url.endsWith('assistant'));
const changement = (
  operation: ChangementAssistant['operation'],
  x: Partial<ChangementAssistant> = {},
): ChangementAssistant => ({ operation, resume: 'Changement', titres: ['Titre'], ...x });

describe('Inbox : demander à Claude', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-06T09:00:00Z') });
    localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('porte sur la liste affichée, ou sur la sélection', async () => {
    const s = ouvrir(trois(), () => ({ texte: 'Rien à changer.' }));
    expect((await champ()).placeholder).toBe('Demander à Claude pour ces 3 entrées');
    await demander('Que reste-t-il ?');
    const reponse = await screen.findByRole('region', { name: 'Réponse de Claude' });
    expect(within(reponse).getByText('Rien à changer.')).toBeTruthy();
    expect(demandes(s)[0]?.corps).toEqual({
      texte: 'Que reste-t-il ?',
      ids: ['a', 'b', 'c'],
      mode: 'lot',
    });
    // La demande est partie : le champ est prêt pour la suivante.
    expect((await champ()).value).toBe('');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Sélectionner : Deuxième' }));
    expect((await champ()).placeholder).toBe('Demander à Claude pour cette entrée');
    fireEvent.click(bouton('Repousse-la à lundi'));
    await waitFor(() => expect(demandes(s)).toHaveLength(2));
    expect(demandes(s)[1]?.corps).toEqual({
      texte: 'Repousse-la à lundi',
      ids: ['b'],
      mode: 'lot',
    });
  });

  it('montre les changements, applique ceux qui restent cochés, et annule', async () => {
    const lundi = '2027-01-11T07:00:00.000Z';
    const s = ouvrir(
      trois(),
      () => ({
        texte: 'Deux peuvent attendre.',
        changements: [
          changement({ op: 'sans_suite', ids: ['a', 'b'] }),
          changement({ op: 'attente', ids: ['c'], jusqua: lundi }),
          changement(
            { op: 'echeance', ids: ['c'], echeance: midi('2027-01-12') },
            { resume: 'Fixer l’échéance de 1 entrée au 12/01/2027', titres: ['Troisième'] },
          ),
        ],
      }),
      { applique: { lot: 'lot-1', bilan: '1 entrée classée sans suite.' } },
    );
    s.autres.set('/remettre', () => ({ faits: ['a', 'c'], refuses: [], tachesGardees: 0 }));
    await demander('Fais le ménage');
    const r = await screen.findByRole('region', { name: 'Claude propose 4 changements' });
    expect(within(r).getByText('Deux peuvent attendre.')).toBeTruthy();
    fireEvent.click(within(r).getByRole('checkbox', { name: 'Classer sans suite : Deuxième' }));
    fireEvent.click(bouton('Valider 3 sur 4', r));
    expect(await screen.findByText('1 entrée classée sans suite.')).toBeTruthy();
    expect(s.vers('/appliquer')[0]?.corps).toEqual({
      indices: [2],
      lignes: [
        { id: 'a', rangement: 'sans_suite' },
        { id: 'c', rangement: 'attente', jusqua: lundi },
      ],
    });
    expect(screen.queryByRole('region', { name: /Claude propose/ })).toBeNull();

    fireEvent.click(bouton('Annuler'));
    await screen.findByText('C’est annulé.');
    expect(s.vers('/remettre')[0]?.corps).toEqual({ lot: 'lot-1' });
    expect(s.vers('/sujets/c/corriger').at(-1)?.corps).toEqual({ echeance: midi('2027-01-08') });
  });

  it('dit ce qui n’a pas pu changer, et laisse écarter une proposition', async () => {
    const s = ouvrir(
      trois(),
      () => ({ texte: 'Voici.', changements: [changement({ op: 'sans_suite', ids: ['a'] })] }),
      { applique: { faits: 0, refuses: 1, bilan: 'Rien n’a changé. 1 entrée non modifiée.' } },
    );
    await demander('Classe la première');
    fireEvent.click(await screen.findByRole('button', { name: 'Valider' }));
    expect((await screen.findByRole('alert')).textContent).toContain('1 entrée non modifiée');

    await demander('Classe la première');
    const r = await screen.findByRole('region', { name: 'Claude propose 1 changement' });
    fireEvent.click(bouton('Écarter', r));
    expect(screen.queryByRole('region', { name: /Claude propose/ })).toBeNull();
    await waitFor(() => expect(s.vers('/vider')).toHaveLength(1));
    expect(s.vers('/appliquer')).toHaveLength(1);
  });

  it('garde la demande écrite quand Claude n’a pas compris, ou n’a pas répondu', async () => {
    const reponses: ReturnType<Reponse>[] = [
      { texte: 'De quel client parlez-vous ?', incompris: true },
      { erreur: 'Claude n’a pas répondu à temps.' },
    ];
    ouvrir(trois(), () => reponses.shift()!);
    await demander('Occupe-toi de lui');
    // Dès que la réponse s'affiche : un champ d'abord vide se lirait comme un texte perdu.
    const lus: (string | undefined)[] = [];
    const veille = new MutationObserver(() => {
      if (!screen.queryByText('De quel client parlez-vous ?')) return;
      lus.push(document.querySelector<HTMLInputElement>('.inbox-consigne input')?.value);
    });
    veille.observe(document.body, { childList: true, subtree: true });
    const r = await screen.findByRole('region', { name: 'Claude n’a pas compris' });
    veille.disconnect();
    expect(lus[0]).toBe('Occupe-toi de lui');
    expect(within(r).getByText('De quel client parlez-vous ?')).toBeTruthy();
    expect((await champ()).value).toBe('Occupe-toi de lui');
    await demander('Occupe-toi de Camille');
    expect((await screen.findByRole('alert')).textContent).toBe('Claude n’a pas répondu à temps.');
    await waitFor(async () => expect((await champ()).value).toBe('Occupe-toi de Camille'));
  });

  it('ouvre la première entrée de l’ordre conseillé, puis les suivantes dans cet ordre', async () => {
    ouvrir(trois(), () => ({ texte: 'La troisième bloque les autres.', ordre: ['c', 'a'] }));
    fireEvent.click(await screen.findByRole('button', { name: 'Par quoi commencer ?' }));
    await screen.findByRole('button', { name: 'Ne plus attendre' });
    act(revenir);
    const r = await screen.findByRole('region', { name: 'Claude commencerait par ces 2' });
    expect(
      within(r)
        .getAllByRole('link')
        .map((l) => l.getAttribute('href')),
    ).toEqual(['#/simatis/messages/entree/c', '#/simatis/messages/entree/a']);
    fireEvent.click(bouton('Commencer', r));
    const e = await screen.findByRole('region', { name: 'Troisième' });
    fireEvent.click(bouton('Classer sans suite', e));
    await screen.findByRole('region', { name: 'Première' });
  });

  it('« Ne plus attendre » rend la main sans rien changer', async () => {
    const s = ouvrir(trois(), () => ({ texte: 'Trop tard.' }));
    fireEvent.change(await champ(), { target: { value: 'Trie' } });
    fireEvent.click(bouton('Envoyer à Claude'));
    fireEvent.click(await screen.findByRole('button', { name: 'Ne plus attendre' }));
    expect((await champ()).value).toBe('Trie');
    expect(s.vers('/annuler')).toHaveLength(1);
  });

  describe('sur l’entrée ouverte', () => {
    const preparee = (texte: string) => ({
      objet: null,
      texte,
      lienBrouillon: null,
      prepareeLe: midi('2027-01-05'),
    });
    const linkedin = (x: Partial<SujetVue> = {}) =>
      entree({
        id: 'a',
        titre: 'Répondre à Camille',
        origine: 'linkedin',
        type: 'mail_a_repondre',
        contact: contact('Camille'),
        reponsePreparee: preparee('Bonjour Camille, une longue réponse fictive.'),
        ...x,
      });
    const reecrire = (s: { ouvertes: SujetVue[] }, texte: string) => () => {
      // À l'application, le serveur range la réponse et retire ce qui était écrit.
      s.ouvertes = s.ouvertes.map((e) =>
        e.id === 'a' ? { ...e, brouillon: null, reponsePreparee: preparee(texte) } : e,
      );
    };
    const reponse = () => screen.getByLabelText<HTMLTextAreaElement>('Votre réponse');

    it('« Revenir au texte d’avant » rend la réponse d’origine', async () => {
      const vues: Demande[] = [];
      const s = ouvrir(
        [linkedin()],
        (d) => {
          vues.push(d);
          reecrire(s, 'Bonjour Camille, oui.')();
          return {
            texte: 'Raccourcie.',
            changements: [
              changement({
                op: 'reponse',
                ids: ['a'],
                objet: null,
                texte: 'Bonjour Camille, oui.',
              }),
            ],
          };
        },
        { id: 'a' },
      );
      await screen.findByRole('region', { name: 'Répondre à Camille' });
      fireEvent.change(reponse(), { target: { value: 'Bonjour Camille, mon texte à moi.' } });
      await waitFor(() => expect(s.vers('/corriger')).toHaveLength(1), { timeout: 3000 });
      fireEvent.click(bouton('Plus court'));
      await screen.findByRole('button', { name: 'Ne plus attendre' });
      act(revenir);
      await waitFor(() => expect(reponse().value).toBe('Bonjour Camille, oui.'));
      expect(vues).toEqual([{ texte: 'Plus court', ids: ['a'], mode: 'entree' }]);
      expect(s.vers('/appliquer')[0]?.corps).toEqual({ indices: [0] });
      expect(screen.getByText('Raccourcie.')).toBeTruthy();

      fireEvent.click(bouton('Revenir au texte d’avant'));
      expect(reponse().value).toBe('Bonjour Camille, mon texte à moi.');
      expect(screen.queryByText('Raccourcie.')).toBeNull();
      await waitFor(
        () =>
          expect(s.vers('/corriger').at(-1)?.corps).toEqual({
            brouillon: 'Bonjour Camille, mon texte à moi.',
          }),
        { timeout: 3000 },
      );
    });

    it('sur une nature sans réponse à écrire, le texte se lit et se copie', async () => {
      const copier = vi.fn<(t: string) => Promise<void>>().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: copier },
      });
      const s = ouvrir(
        [entree({ id: 'a', titre: 'Note fictive' })],
        () => ({
          texte: 'Voici un mot.',
          changements: [
            changement({ op: 'reponse', ids: ['a'], objet: null, texte: 'Un mot fictif.' }),
          ],
        }),
        { id: 'a' },
      );
      await screen.findByRole('region', { name: 'Note fictive' });
      await demander('Écris-lui un mot');
      expect(await screen.findByText('Un mot fictif.')).toBeTruthy();
      fireEvent.click(bouton('Copier ce texte'));
      expect(copier).toHaveBeenCalledWith('Un mot fictif.');
      expect(s.vers('/appliquer')).toEqual([]);
    });

    it('un rangement proposé se valide, puis l’entrée suivante s’ouvre', async () => {
      const s = ouvrir(
        trois(),
        () => ({ texte: 'Classée.', changements: [changement({ op: 'sans_suite', ids: ['a'] })] }),
        { id: 'a' },
      );
      await screen.findByRole('region', { name: 'Première' });
      await demander('Range-la');
      const r = await screen.findByRole('region', { name: 'Claude propose 1 changement' });
      fireEvent.click(bouton('Valider', r));
      await screen.findByRole('region', { name: 'Deuxième' });
      await waitFor(() => expect(s.vers('/appliquer')).toHaveLength(1));
      // La demande faite sur l'une ne se lit pas sur l'autre.
      expect(screen.queryByText('Classée.')).toBeNull();
    });
  });

  it('Claude arrêté : la demande est fermée et l’écran le dit, tout le reste se décide', async () => {
    const s = serveur(trois());
    s.autres.set('/routines/bilan', () => ({ poste: { etat: 'muet', claude: 'ok' } }));
    vi.stubGlobal('fetch', vi.fn(s.fetch));
    history.replaceState(null, '', '#/simatis/messages/entree/a');
    render(<EcranEssai />);
    const e = await screen.findByRole('region', { name: 'Première' });
    expect(await within(e).findByText(/Claude est à l’arrêt/)).toBeTruthy();
    expect(within(e).queryByRole('textbox', { name: /Demander à Claude/ })).toBeNull();
    fireEvent.click(bouton('Classer sans suite', e));
    await waitFor(() => expect(s.vers('/ranger')).toHaveLength(1));
  });
});
