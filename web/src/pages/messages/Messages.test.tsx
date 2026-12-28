// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../Inbox.js', () => ({
  Inbox: ({ slug, linkedin }: { slug: string; linkedin?: boolean }) => (
    <p>
      Inbox de {slug} {linkedin && 'avec LinkedIn'}
    </p>
  ),
}));

vi.mock('../../messages.js', () => ({
  fetchEtatBoite: vi.fn(),
  fetchColonneMails: vi.fn(),
  copierBoite: vi.fn(),
  fetchPageMails: vi.fn(),
}));

import { fetchColonneMails, fetchEtatBoite, fetchPageMails } from '../../messages.js';
import { EssentielContext } from '../../shell/essentiel.js';
import { boiteCopiee, colonneMails } from './essais.js';
import { Messages } from './Messages.js';
import { dernierOnglet } from './onglets.js';

type Props = Partial<Parameters<typeof Messages>[0]>;
const ecran = (p: Props = {}) => (
  <Messages
    slug="demo"
    onglet="inbox"
    aDecider={0}
    espaceMails="demo"
    mails={{ vue: 'boite', q: '' }}
    inbox={{ linkedin: true }}
    {...p}
  />
);
const onglet = (nom: string | RegExp) => screen.getByRole('tab', { name: nom });

describe('Messages', () => {
  beforeEach(() => {
    localStorage.clear();
    location.hash = '#/demo/messages/onglet/inbox';
    vi.mocked(fetchEtatBoite).mockReset().mockResolvedValue({ etat: 'a_copier', adresse: null });
    vi.mocked(fetchColonneMails).mockReset().mockResolvedValue(colonneMails());
    vi.mocked(fetchPageMails)
      .mockReset()
      .mockResolvedValue({ aRepondre: [], lignes: [], suite: null });
  });
  afterEach(cleanup);

  it('montre deux onglets et seulement le contenu de celui qui est ouvert', () => {
    render(ecran());
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Mails', 'Inbox']);
    expect(onglet('Inbox').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel', { name: 'Inbox' }).textContent).toContain(
      'Inbox de demo avec LinkedIn',
    );
    expect(screen.queryByText(/pas encore dans l’OS/)).toBeNull();
  });

  it('montre les mails de Mon activité', async () => {
    render(ecran({ onglet: 'mails' }));
    await screen.findByRole('button', { name: 'Copier ma boîte' });
    expect(screen.getByRole('tabpanel', { name: 'Mails' }).textContent).toContain(
      'Votre boîte n’est pas encore dans l’OS',
    );
    expect(screen.queryByText(/Inbox de demo/)).toBeNull();
  });

  it('annonce le nombre de mails non lus, même depuis l’Inbox', async () => {
    vi.mocked(fetchEtatBoite).mockResolvedValue(boiteCopiee());
    vi.mocked(fetchColonneMails).mockResolvedValue(colonneMails({ nonLus: 3 }));
    render(ecran());
    expect(await screen.findByRole('tab', { name: 'Mails 3 non lus' })).toBeTruthy();
    expect(fetchPageMails).not.toHaveBeenCalled();
  });

  it('depuis un mandat, mène aux mails de Mon activité', () => {
    render(ecran({ slug: 'mandat', onglet: 'mails' }));
    expect(screen.queryByText(/pas encore dans l’OS/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Ouvrir vos mails' }).getAttribute('href')).toBe(
      '#/demo/messages/onglet/mails',
    );
    expect(fetchEtatBoite).not.toHaveBeenCalled();
  });

  it('annonce le nombre d’entrées à décider', () => {
    render(ecran({ onglet: 'mails', aDecider: 4 }));
    expect(onglet(/^Inbox/).textContent).toBe('Inbox 4 à décider');
  });

  it('change d’onglet au clic, par l’adresse', () => {
    render(ecran());
    fireEvent.click(onglet('Mails'));
    expect(location.hash).toBe('#/demo/messages/onglet/mails');
  });

  it('change d’onglet aux flèches, le focus suit', () => {
    render(ecran());
    fireEvent.keyDown(onglet('Inbox'), { key: 'ArrowRight' });
    expect(location.hash).toBe('#/demo/messages/onglet/mails');
    expect(document.activeElement).toBe(onglet('Mails'));
    fireEvent.keyDown(onglet('Mails'), { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(onglet('Inbox'));
    fireEvent.keyDown(onglet('Inbox'), { key: 'Home' });
    expect(document.activeElement).toBe(onglet('Mails'));
  });

  it('retient le dernier onglet ouvert', () => {
    expect(dernierOnglet()).toBe('inbox');
    render(ecran({ onglet: 'mails' }));
    expect(dernierOnglet()).toBe('mails');
    localStorage.setItem('simatis.messages.onglet', 'autre chose');
    expect(dernierOnglet()).toBe('inbox');
  });

  it('version essentielle : l’Inbox s’appelle « À traiter »', () => {
    render(<EssentielContext.Provider value>{ecran()}</EssentielContext.Provider>);
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Mails', 'À traiter']);
  });
});
