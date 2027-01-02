// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SujetVue } from '../../api.js';
import type { LibelleMail } from '../../messages.js';
import { boiteCopiee, colonneMails, conversationMail, libelleMail, ligneMail } from './essais.js';
import { entree, serveur } from './inbox/essais.js';
import { lireVueInbox } from './inbox/regles.js';
import { Messages } from './Messages.js';
import { lireVue } from './onglets.js';
import { teinteLibelle } from './textes.js';

// La page entière, conduite par l'adresse comme dans l'OS.
function Ecran() {
  const [adresse, setAdresse] = useState(location.hash);
  useEffect(() => {
    const suivre = () => setAdresse(location.hash);
    window.addEventListener('hashchange', suivre);
    return () => window.removeEventListener('hashchange', suivre);
  }, []);
  const params = new URLSearchParams(adresse.split('?')[1]);
  const conversation = /\/mail\/([^?]+)/.exec(adresse)?.[1];
  const ouverte = /\/entree\/([^?]+)/.exec(adresse)?.[1];
  return (
    <Messages
      slug="simatis"
      onglet={conversation || /onglet\/mails/.test(adresse) ? 'mails' : 'inbox'}
      aDecider={0}
      espaceMails="simatis"
      mailsIci
      mandats={[mandat]}
      mails={{ vue: lireVue(params.get('vue')), q: params.get('q') ?? '', conversation }}
      inbox={{ vue: lireVueInbox(params.get('vue')), entree: ouverte }}
    />
  );
}

const acme = { id: 'acme', nom: 'Acme Fictif' };
const mandat = { slug: 'mandat', nom: 'Mandat Fictif', couleur: null };
const LIBELLES = [
  libelleMail('l1', 'Clients/Acme', { entreprise: acme, conversations: 2 }),
  libelleMail('l2', 'Clients/mandat fictif', { conversations: 1 }),
  libelleMail('l3', 'Voyages', { conversations: 5 }),
];

const ouvrir = (adresse: string, entrees: SujetVue[], libelles: LibelleMail[] = LIBELLES) => {
  const s = serveur(entrees);
  s.autres.set('/mails/etat', () => boiteCopiee());
  s.autres.set('/mails/colonne', () => colonneMails({ libelles }));
  s.autres.set('/mails/conversations/', () => conversationMail());
  s.autres.set('/mails?', () => ({
    revenues: [],
    aRepondre: [],
    lignes: [ligneMail('a')],
    suite: null,
  }));
  s.autres.set('/routines/bilan', () => ({ poste: { etat: 'eveille', claude: 'ok' } }));
  vi.stubGlobal('fetch', vi.fn(s.fetch));
  location.hash = `#/simatis/messages/${adresse}`;
  render(<Ecran />);
  return s;
};
const onglet = (nom: RegExp) => screen.getByRole('tab', { name: nom });
const vue = () => decodeURIComponent(location.hash.replace('#/simatis/messages/', ''));
const titre = async (nom: string) => screen.findByRole('region', { name: nom });

describe('Un client, d’un onglet à l’autre', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('simatis.mails.lecture-seule', 'vu');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('garde le client en passant d’un onglet à l’autre', async () => {
    ouvrir('onglet/mails?vue=l:l1', [entree({ entreprise: acme })]);
    await titre('Acme');
    fireEvent.click(onglet(/^Inbox/));
    await titre('Acme Fictif');
    expect(vue()).toBe('onglet/inbox?vue=e:acme');
    fireEvent.click(onglet(/^Mails/));
    await titre('Acme');
    expect(vue()).toBe('onglet/mails?vue=l:l1');
  });

  it('le garde aussi depuis un mail ouvert, et pour un client sans entrée', async () => {
    ouvrir('onglet/mails?vue=l:l1', []);
    await titre('Acme');
    location.hash = '#/simatis/messages/mail/a';
    await screen.findByRole('link', { name: /Retour|Revenir/ });
    fireEvent.click(onglet(/^Inbox/));
    await titre('Acme Fictif');
    expect(vue()).toBe('onglet/inbox?vue=e:acme');
  });

  it('retrouve un mandat par le nom de son libellé', async () => {
    ouvrir('onglet/mails?vue=l:l2', [entree({ instance: mandat })]);
    const pont = await screen.findByRole('link', {
      name: '1 décision à prendre pour Mandat Fictif dans l’Inbox',
    });
    expect(pont.getAttribute('href')).toBe('#/simatis/messages/onglet/inbox?vue=i%3Amandat');
    fireEvent.click(onglet(/^Inbox/));
    await titre('Mandat Fictif');
    expect(vue()).toBe('onglet/inbox?vue=i:mandat');
  });

  it('un client a la même couleur dans les deux onglets', async () => {
    ouvrir(
      'onglet/inbox',
      [
        entree({ titre: 'Entreprise', entreprise: acme }),
        entree({ titre: 'Mandat', instance: { ...mandat, couleur: '#ff0000' } }),
        entree({ titre: 'Sans libellé', entreprise: { id: 'autre', nom: 'Autre' } }),
      ],
      [
        libelleMail('l1', 'Clients/Acme', { entreprise: acme, fond: '#16a765' }),
        libelleMail('l2', 'Clients/mandat fictif', { fond: '#8e63ce' }),
      ],
    );
    const vert = teinteLibelle('#16a765');
    const pastille = (dans: HTMLElement) =>
      dans.querySelector<HTMLElement>('.mails-pastille')?.style.background;
    const attendue = (c: string) =>
      Object.assign(document.createElement('i').style, { background: c }).background;
    const colonne = await screen.findByRole('navigation', { name: /Vues de/ });
    const lien = (nom: string) => within(colonne).findByRole('link', { name: new RegExp(nom) });
    await waitFor(async () => expect(pastille(await lien('Acme Fictif'))).toBe(attendue(vert)));
    // Le libellé l'emporte sur la couleur de l'espace : c'est celle que le pilote voit dans ses mails.
    expect(pastille(await lien('Mandat Fictif'))).toBe(attendue(teinteLibelle('#8e63ce')));
    expect(pastille(await lien('Autre'))).toBe(attendue('#56677c'));
    // Une ligne porte la couleur de son client, quand il en a une.
    const ligne = (titre: string) => screen.getByRole('link', { name: new RegExp(titre) });
    expect(pastille(ligne('Entreprise'))).toBe(attendue(vert));
    expect(pastille(ligne('Sans libellé'))).toBeUndefined();
  });

  it('une vue sans client ne suit pas', async () => {
    ouvrir('onglet/mails?vue=l:l3', [entree({ entreprise: acme })]);
    await titre('Voyages');
    fireEvent.click(onglet(/^Inbox/));
    await titre('À décider');
    expect(vue()).toBe('onglet/inbox');
    fireEvent.click(onglet(/^Mails/));
    await titre('Boîte de réception');
  });

  it('compte les décisions d’un client dans ses mails, et l’inverse', async () => {
    ouvrir('onglet/mails?vue=l:l1', [
      entree({ entreprise: acme }),
      entree({ entreprise: acme }),
      // Mise en attente : elle ne se décide pas encore.
      entree({ entreprise: acme, revientLe: '2099-01-01T08:00:00.000Z' }),
      entree({ entreprise: { id: 'autre', nom: 'Autre' } }),
    ]);
    const versInbox = await screen.findByRole('link', {
      name: '2 décisions à prendre pour Acme Fictif dans l’Inbox',
    });
    location.hash = versInbox.getAttribute('href')!;
    const versMails = await screen.findByRole('link', {
      name: '2 conversations avec Acme Fictif dans vos mails',
    });
    expect(versMails.getAttribute('href')).toBe('#/simatis/messages/onglet/mails?vue=l%3Al1');
    // Ni l'un ni l'autre quand il n'y a rien en face.
    location.hash = '#/simatis/messages/onglet/inbox?vue=e:autre';
    await titre('Autre');
    await waitFor(() => expect(screen.queryByText(/dans vos mails/)).toBeNull());
    location.hash = '#/simatis/messages/onglet/mails?vue=l:l3';
    await titre('Voyages');
    await waitFor(() => expect(screen.queryByText(/dans l’Inbox/)).toBeNull());
  });
});
