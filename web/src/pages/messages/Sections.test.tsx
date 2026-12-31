// @vitest-environment jsdom
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../messages.js', async (vrai) => ({
  ...(await vrai<typeof import('../../messages.js')>()),
  fetchEtatBoite: vi.fn(),
  fetchColonneMails: vi.fn(),
  fetchPageMails: vi.fn(),
  fetchRedactions: vi.fn(() => Promise.resolve([])),
  modifierLibelle: vi.fn(),
  creerSection: vi.fn(),
  modifierSection: vi.fn(),
  ordonnerSections: vi.fn(),
  supprimerSection: vi.fn(),
}));

import { ApiError } from '../../api.js';
import {
  creerSection,
  fetchColonneMails,
  fetchEtatBoite,
  fetchPageMails,
  modifierLibelle,
  modifierSection,
  ordonnerSections,
  supprimerSection,
  type ColonneMails,
  type VueMails,
} from '../../messages.js';
import { boiteCopiee, colonneMails, libelleMail, ligneMail, SECTIONS } from './essais.js';
import { Mails } from './Mails.js';
import { useBoite } from './useBoite.js';
import { ordreApres } from './useRanger.js';

function Ecran({ vue = 'boite' }: { vue?: VueMails }) {
  return <Mails slug="demo" vue={vue} q="" boite={useBoite('demo', true)} />;
}
const groupe = (nom: string) => screen.getByRole('group', { name: nom });
const groupes = () =>
  [...document.querySelectorAll<HTMLElement>('[data-section]')].map((s) => s.dataset.section);
const contenu = (nom: string) =>
  within(groupe(nom))
    .queryAllByRole('link')
    .map((l) => l.querySelector('.mails-nom')?.textContent);
const titre = (nom: string) => within(groupe(nom)).getAllByRole('button')[0]!;
const regler = (section: string, choix: RegExp | string) => {
  fireEvent.click(screen.getByRole('button', { name: `Régler la section ${section}` }));
  fireEvent.click(screen.getByRole('button', { name: choix }));
};
const annonce = () =>
  screen
    .getAllByRole('status')
    .map((s) => s.textContent)
    .join(' ')
    .replaceAll('\u00a0', ' ');

describe('Sections de la colonne', () => {
  let colonne: ColonneMails;
  // Ce que le serveur rendra au prochain relevé.
  const rendre = (plus: Partial<ColonneMails>) => {
    colonne = { ...colonne, ...plus };
  };
  const monter = async (vue?: VueMails) => {
    const rendu = render(<Ecran {...(vue ? { vue } : {})} />);
    await screen.findByRole('group', { name: 'Clients' });
    return rendu;
  };
  beforeEach(() => {
    localStorage.clear();
    colonne = colonneMails({
      libelles: [
        libelleMail('acme', 'Clients/Acmé', { sectionId: 'clients' }),
        libelleMail('banque', 'Banque', { nonLus: 2 }),
        libelleMail('vieux', 'Ancien client', { sectionId: 'archives' }),
      ],
    });
    vi.mocked(fetchEtatBoite).mockReset().mockResolvedValue(boiteCopiee());
    vi.mocked(fetchColonneMails)
      .mockReset()
      .mockImplementation(() => Promise.resolve(colonne));
    vi.mocked(fetchPageMails)
      .mockReset()
      .mockResolvedValue({ revenues: [], aRepondre: [], lignes: [ligneMail('a')], suite: null });
    for (const envoi of [modifierLibelle, modifierSection, ordonnerSections, supprimerSection])
      vi.mocked(envoi).mockReset().mockResolvedValue({});
    vi.mocked(creerSection).mockReset().mockResolvedValue({ id: 'neuve' });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('plie et déplie, retient l’état, et signale des non lus cachés', async () => {
    await monter();
    expect(contenu('Archives')).toEqual([]);
    expect(titre('Archives').getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(titre('Archives'));
    expect(contenu('Archives')).toEqual(['Ancien client']);
    expect(modifierSection).toHaveBeenLastCalledWith('demo', 'archives', { pliee: false });
    expect(titre('Autres').textContent).toBe('Autres');
    fireEvent.click(titre('Autres'));
    expect(contenu('Autres')).toEqual([]);
    expect(titre('Autres').textContent).toBe('Autres, des mails non lus');
    expect(modifierSection).toHaveBeenLastCalledWith('demo', 'autres', { pliee: true });
  });

  it('garde visible le libellé ouvert dans une section pliée', async () => {
    await monter('l:vieux');
    expect(contenu('Archives')).toEqual(['Ancien client']);
  });

  it('rend l’état d’avant si le serveur refuse', async () => {
    await monter();
    vi.mocked(modifierSection).mockRejectedValue(new Error('coupure'));
    fireEvent.click(titre('Clients'));
    expect(contenu('Clients')).toEqual([]);
    expect((await screen.findByRole('alert')).textContent).toContain('Rien n’a été enregistré');
    await waitFor(() => expect(contenu('Clients')).toEqual(['Acmé']));
  });

  it('déplace un libellé par son menu, l’annonce et l’annule', async () => {
    await monter();
    fireEvent.click(screen.getByRole('button', { name: 'Déplacer Banque' }));
    const menu = within(screen.getByRole('group', { name: 'Déplacer Banque' }));
    expect(menu.getByRole('button', { name: 'Autres' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(menu.getByRole('button', { name: 'Clients' }));
    expect(contenu('Clients')).toEqual(['Acmé', 'Banque']);
    await waitFor(() => expect(annonce()).toContain('« Banque » rangé dans « Clients ».'));
    expect(modifierLibelle).toHaveBeenLastCalledWith('demo', 'banque', { sectionId: 'clients' });
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    await waitFor(() => expect(contenu('Clients')).toEqual(['Acmé']));
    expect(modifierLibelle).toHaveBeenLastCalledWith('demo', 'banque', { sectionId: 'autres' });
  });

  it('crée une section sous une autre, puis lui donne le clavier', async () => {
    await monter();
    regler('Clients', 'Nouvelle section dessous');
    const champ = screen.getByLabelText<HTMLInputElement>('Nom de la section');
    await waitFor(() => expect(document.activeElement).toBe(champ));
    vi.mocked(creerSection).mockRejectedValueOnce(
      new ApiError('Cette section existe déjà.', 409, {}),
    );
    fireEvent.change(champ, { target: { value: 'autres' } });
    fireEvent.submit(champ);
    expect((await screen.findByRole('alert')).textContent).toBe('Cette section existe déjà.');
    fireEvent.blur(champ);
    expect(creerSection).toHaveBeenCalledTimes(1);
    const [clients, ...reste] = SECTIONS;
    const neuve = { id: 'neuve', nom: 'Prestataires', pliee: false, role: null };
    rendre({ sections: [clients!, neuve, ...reste] });
    fireEvent.change(champ, { target: { value: 'Prestataires' } });
    fireEvent.submit(champ);
    await waitFor(() => expect(document.activeElement).toBe(titre('Prestataires')));
    expect(creerSection).toHaveBeenLastCalledWith('demo', {
      nom: 'Prestataires',
      apres: 'clients',
    });
    expect(screen.queryByLabelText('Nom de la section')).toBeNull();
    expect(groupe('Prestataires').textContent).toContain('Vide. Glissez-y un libellé.');
  });

  it('renomme, ou renonce avec Échap', async () => {
    await monter();
    regler('Archives', 'Renommer');
    const champ = () => screen.getByLabelText<HTMLInputElement>('Nom de la section');
    fireEvent.change(champ(), { target: { value: 'Anciens' } });
    fireEvent.keyDown(champ(), { key: 'Escape' });
    expect(groupe('Archives')).toBeTruthy();
    regler('Archives', 'Renommer');
    rendre({ sections: SECTIONS.map((s) => (s.id === 'archives' ? { ...s, nom: 'Anciens' } : s)) });
    fireEvent.change(champ(), { target: { value: 'Anciens' } });
    fireEvent.submit(champ());
    expect(await screen.findByRole('group', { name: 'Anciens' })).toBeTruthy();
    expect(vi.mocked(modifierSection).mock.calls).toEqual([
      ['demo', 'archives', { nom: 'Anciens' }],
    ]);
  });

  it('monte et descend, sans proposer d’aller plus loin que les bords', async () => {
    await monter();
    regler('Archives', 'Monter');
    expect(groupes()).toEqual(['clients', 'archives', 'autres']);
    expect(ordonnerSections).toHaveBeenLastCalledWith('demo', ['clients', 'archives', 'autres']);
    fireEvent.click(screen.getByRole('button', { name: 'Régler la section Autres' }));
    expect(screen.queryByRole('button', { name: 'Descendre' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Supprimer/ })).toBeNull();
  });

  it('demande avant de supprimer une section pleine, et dit où vont ses libellés', async () => {
    await monter();
    regler('Clients', 'Supprimer la section…');
    expect(supprimerSection).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Garder' }));
    rendre({
      sections: SECTIONS.slice(1),
      libelles: colonne.libelles.map((l) => (l.id === 'acme' ? { ...l, sectionId: 'autres' } : l)),
    });
    fireEvent.click(screen.getByRole('button', { name: /^Supprimer «/ }));
    await waitFor(() =>
      expect(annonce()).toContain(
        'Section « Clients » supprimée. Son libellé est dans « Autres ».',
      ),
    );
    expect(groupes()).toEqual(['autres', 'archives']);
    expect(contenu('Autres')).toEqual(['Clients / Acmé', 'Banque']);
  });

  describe('À la souris', () => {
    const transfert = () => ({ setData: vi.fn(), clearData: vi.fn(), effectAllowed: '' });
    const saisir = async (el: Element) => {
      fireEvent.pointerDown(el, { pointerType: 'mouse' });
      const parti = fireEvent.dragStart(el, { dataTransfer: transfert() });
      // Le geste se montre juste après le départ.
      await act(() => new Promise((r) => setTimeout(r)));
      return parti;
    };
    // Rend false quand la section accepte.
    const survoler = (nom: string, clientY = 0) => {
      const e = createEvent.dragOver(groupe(nom), { dataTransfer: {} });
      Object.defineProperty(e, 'clientY', { value: clientY });
      return fireEvent(groupe(nom), e);
    };
    const poser = (nom: string, clientY = 0) => {
      const e = createEvent.drop(groupe(nom), { dataTransfer: {} });
      Object.defineProperty(e, 'clientY', { value: clientY });
      fireEvent(groupe(nom), e);
    };
    const place = (nom: string, top: number) =>
      vi
        .spyOn(groupe(nom), 'getBoundingClientRect')
        .mockReturnValue({ top, height: 20, bottom: top + 20 } as DOMRect);

    it('glisse un libellé dans une autre section, même pliée', async () => {
      await monter();
      await saisir(within(groupe('Autres')).getByRole('link', { name: /^Banque/ }));
      expect(survoler('Autres')).toBe(true);
      expect(survoler('Archives')).toBe(false);
      expect(groupe('Archives').className).toContain('dedans');
      poser('Archives');
      expect(modifierLibelle).toHaveBeenCalledWith('demo', 'banque', { sectionId: 'archives' });
      expect(contenu('Autres')).toEqual([]);
      expect(groupe('Archives').className).not.toContain('dedans');
      await waitFor(() => expect(annonce()).toContain('« Banque » rangé dans « Archives ».'));
    });

    it('glisse une section entre deux autres, repliées le temps du geste', async () => {
      await monter();
      await saisir(titre('Archives').closest('[draggable]')!);
      expect(contenu('Clients')).toEqual([]);
      place('Clients', 100);
      place('Autres', 130);
      // Juste sous « Autres », elle y est déjà.
      expect(survoler('Autres', 145)).toBe(true);
      expect(survoler('Clients', 105)).toBe(false);
      expect(groupe('Clients').className).toContain('avant');
      poser('Clients', 105);
      expect(groupes()).toEqual(['archives', 'clients', 'autres']);
      expect(ordonnerSections).toHaveBeenCalledWith('demo', ['archives', 'clients', 'autres']);
      expect(contenu('Clients')).toEqual(['Acmé']);
    });

    it('ne saisit rien au doigt', async () => {
      await monter();
      const lien = within(groupe('Autres')).getByRole('link', { name: /^Banque/ });
      fireEvent.pointerDown(lien, { pointerType: 'touch' });
      expect(fireEvent.dragStart(lien, { dataTransfer: transfert() })).toBe(false);
    });

    it('déplie une section où des mails emportés s’arrêtent, le temps du geste', async () => {
      await monter();
      const ligne = await waitFor(() => {
        const l = document.querySelector<HTMLElement>('[data-ligne="a"]');
        expect(l).toBeTruthy();
        return l!;
      });
      vi.useFakeTimers();
      fireEvent.pointerDown(ligne.querySelector('a')!, { pointerType: 'mouse' });
      fireEvent.dragStart(ligne, { dataTransfer: { ...transfert(), setDragImage: vi.fn() } });
      fireEvent.dragEnter(groupe('Archives'));
      act(() => void vi.advanceTimersByTime(300));
      expect(contenu('Archives')).toEqual([]);
      act(() => void vi.advanceTimersByTime(300));
      expect(contenu('Archives')).toEqual(['Ancien client']);
      fireEvent.dragEnd(ligne);
      expect(contenu('Archives')).toEqual([]);
      expect(modifierSection).not.toHaveBeenCalled();
    });
  });
});

describe('ordreApres', () => {
  it('place avant ou après, et rend null si rien ne bouge', () => {
    const ids = ['a', 'b', 'c'];
    expect(ordreApres(ids, 'c', 'a', 'avant')).toEqual(['c', 'a', 'b']);
    expect(ordreApres(ids, 'a', 'c', 'apres')).toEqual(['b', 'c', 'a']);
    expect(ordreApres(ids, 'a', 'b', 'avant')).toBeNull();
    expect(ordreApres(ids, 'b', 'b', 'apres')).toBeNull();
  });
});
