// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DepartInvitation, SourceInvitation } from '../../agenda.js';
import { Agenda as PageAgenda } from '../Agenda.js';
import {
  banc,
  champ,
  CLAIRE,
  cliquer,
  ecrire,
  envoyes,
  installer,
  laisser,
  ouvrir as ouvrirAgenda,
  periodes,
  ranger,
} from './banc.js';
import { useInviter } from './useInviter.js';

// La fenêtre d'invitation ouverte d'ailleurs que de l'agenda : un mail, une fiche, Rendez-vous.
const onFait = vi.fn();
function Hote({
  sources,
  ici,
  slug = 'simatis',
}: {
  sources: Record<string, SourceInvitation | null>;
  ici?: string;
  slug?: string;
}) {
  const { inviter, enCours, annonces, fenetre } = useInviter(slug, onFait, ici);
  return (
    <>
      {Object.entries(sources).map(([nom, source]) => (
        <button key={nom} type="button" aria-disabled={enCours} onClick={() => inviter(source)}>
          {nom}
        </button>
      ))}
      <div className="mails-annonces">{annonces}</div>
      {fenetre}
    </>
  );
}
const { adresse, nom } = CLAIRE;
const FIL: DepartInvitation = {
  invites: [{ adresse, nom }],
  confirme: '2027-01-07T09:00:00.000Z',
  reponse: { messageId: 'm1', objet: 'Re: Étude du site' },
  fiche: null,
};
const PAUL = { nom: 'Paul Fictif', liens: { contact: 'c1', entreprise: 'e1' } };
let departs: Record<string, { statut?: number; corps: unknown }>;
const SOURCES = { Mail: { fil: 'f1' }, Autre: { fil: 'f2' }, Fiche: { contact: 'c1' }, Vide: null };
const poser = () => render(<Hote sources={SOURCES} ici="f1" />);
const fenetre = () => screen.getByRole('dialog');
const mail = () => champ('Message').value;
const annonces = () => document.querySelector('.mails-annonces')!.textContent.replace(/\s/g, ' ');
const creations = () => envoyes('POST').filter((a) => a.chemin === 'agenda/evenements');
const envois = () => envoyes('POST').filter((a) => a.chemin.endsWith('/prevenir'));
const ouvrir = async (bouton: string) => {
  cliquer(bouton);
  await screen.findByRole('dialog');
  await laisser(5);
};

beforeEach(() => {
  installer();
  onFait.mockReset();
  departs = {
    'fil=f1': { corps: FIL },
    'fil=f2': { corps: { ...FIL, confirme: null } },
    'contact=c1': {
      corps: { invites: [], confirme: null, reponse: null, fiche: PAUL },
    },
  };
  banc.repondre = (a) => {
    if (a.chemin.startsWith('agenda/depart?')) return departs[a.chemin.slice(14)];
    return a.methode === 'POST' && a.chemin === 'agenda/evenements'
      ? { corps: { id: 'neuf', jeton: 'j1', prevenir: ['Claire Dumont'] } }
      : undefined;
  };
  const signature = { lien: null, alt: '', typeMime: 'image/png', largeur: 300 };
  banc.signatures = [
    { id: 's1', nom: 'Complète', defaut: true, defautReponse: false, ...signature },
    { id: 's2', nom: 'Courte', defaut: false, defautReponse: true, ...signature },
  ];
});
afterEach(ranger);

it('d’un mail : la personne, son heure, et l’invitation part en réponse', async () => {
  poser();
  await ouvrir('Mail');
  expect(within(fenetre()).getByRole('heading', { name: 'Nouvelle visio' })).toBeTruthy();
  expect([champ('Jour').value, champ('Heure').value]).toEqual(['2027-01-07', '10:00']);
  expect(champ('Objet').value).toBe('Re: Étude du site');
  expect(mail()).toMatch(/^Bonjour Claire,[^]*Comme convenu ensemble/);
  expect(screen.getByText(`à ${adresse}, dans la même conversation`)).toBeTruthy();
  expect(screen.getByAltText('Signature Courte')).toBeTruthy();
  cliquer('Envoyer l’invitation');
  await waitFor(() => expect(envois()).toHaveLength(1));
  expect(creations()[0]!.corps.saisie).toMatchObject({
    titre: 'V - Boréal Fictive x Simatis',
    debut: '2027-01-07T09:00:00.000Z',
    invites: [{ adresse }],
  });
  expect(envois()[0]!.corps.mail).toMatchObject({ enReponseA: 'm1', signatureId: 's2' });
  await waitFor(() => expect(annonces()).toContain('Mail à Claire Dumont, il part dans 10 sec'));
  expect(onFait).toHaveBeenCalled();
  cliquer('Annuler');
  await waitFor(() => expect(mail()).toMatch(/^Bonjour Claire,/));
});

it('une autre heure que la sienne : le mail propose, et l’heure se reprend d’un clic', async () => {
  poser();
  await ouvrir('Mail');
  ecrire('Heure', '11:00');
  expect(screen.getByText(/Claire avait confirmé jeudi 7 janvier à 10 h/)).toBeTruthy();
  expect(mail()).toContain('Je vous propose plutôt');
  fireEvent.click(screen.getByRole('button', { name: /^Reprendre 10/ }));
  expect(champ('Heure').value).toBe('10:00');
  expect(mail()).toContain('Comme convenu ensemble');
  expect(screen.queryByText(/avait confirmé/)).toBeNull();
});

it('quelqu’un d’autre à sa place : l’invitation n’est plus une réponse', async () => {
  poser();
  await ouvrir('Mail');
  cliquer('Retirer Claire Dumont');
  ecrire('Avec', 'hugo@verdance.example');
  fireEvent.keyDown(champ('Avec'), { key: 'Enter' });
  expect(champ('Objet').value).toBe('Notre visio du jeudi 7 janvier');
  expect(screen.getByAltText('Signature Complète')).toBeTruthy();
  cliquer('Envoyer l’invitation');
  await waitFor(() => expect(envois()).toHaveLength(1));
  expect(envois()[0]!.corps.mail).not.toHaveProperty('enReponseA');
});

it('sans heure confirmée, le premier créneau libre dans une heure, et c’est une proposition', async () => {
  poser();
  await ouvrir('Autre');
  expect([champ('Jour').value, champ('Heure').value]).toEqual(['2027-01-06', '12:00']);
  expect(mail()).toContain('Je vous propose le mercredi 6 janvier à 12 h');
  expect(screen.getByText(/Vous êtes libre/)).toBeTruthy();
});

it('une fiche sans adresse le dit, et laisse l’écrire', async () => {
  poser();
  await ouvrir('Fiche');
  expect(within(fenetre()).getByRole('alert').textContent).toBe(
    'La fiche de Paul Fictif n’a pas d’adresse mail. Écrivez-la ici.',
  );
  ecrire('Avec', 'paul@acme.example');
  fireEvent.keyDown(champ('Avec'), { key: 'Enter' });
  expect(within(fenetre()).queryByRole('alert')).toBeNull();
  // Le rendez-vous se range sur sa fiche, à son nom.
  await waitFor(() => expect(champ('Nom dans l’agenda').value).toBe('V - Paul Fictif x Simatis'));
  cliquer('Envoyer l’invitation');
  await waitFor(() => expect(creations()).toHaveLength(1));
  expect(creations()[0]!.corps).toMatchObject({
    liens: PAUL.liens,
    saisie: { invites: [{ adresse: 'paul@acme.example', nom: 'Paul Fictif' }] },
  });
});

it('passé à la boîte d’un autre espace, l’invitation ouverte part encore du sien', async () => {
  const adresses: string[] = [];
  const appeler = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    adresses.push(`${init?.method ?? 'GET'} ${url}`);
    return appeler(url.replace('/api/i/acme/', '/api/i/simatis/'), init);
  });
  const { rerender } = render(<Hote sources={SOURCES} ici="f1" slug="acme" />);
  await ouvrir('Mail');
  rerender(<Hote sources={SOURCES} ici="f2" slug="simatis" />);
  cliquer('Envoyer l’invitation');
  await waitFor(() => expect(envois()).toHaveLength(1));
  const ecrites = adresses.filter((a) => a.startsWith('POST'));
  expect(ecrites.filter((a) => !a.startsWith('POST /api/i/acme/'))).toEqual([]);
  // Fermée, la suivante part de l'espace affiché, avec son agenda.
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  adresses.length = 0;
  await ouvrir('Autre');
  expect(adresses.some((a) => a.includes('/api/i/simatis/agenda/depart'))).toBe(true);
  expect(adresses.filter((a) => a.includes('/api/i/acme/agenda/'))).toEqual([]);
});

it('sans personne ni mail, la fenêtre s’ouvre aussitôt sur une visio', async () => {
  poser();
  await ouvrir('Vide');
  expect(champ('Avec').value).toBe('');
  expect(within(fenetre()).queryByRole('alert')).toBeNull();
  expect(banc.appels.some((a) => a.chemin.startsWith('agenda/depart'))).toBe(false);
});

it('chaque mail garde l’invitation laissée en plan, et elle seule', async () => {
  poser();
  await ouvrir('Mail');
  ecrire('Heure', '11:00');
  ecrire('Message', mail().replace('Bonjour Claire,', 'Chère Claire,'));
  cliquer('Fermer', within(fenetre()));
  expect(annonces()).toContain('Invitation fermée, rien n’est parti.');
  await ouvrir('Autre');
  expect(mail()).toMatch(/^Bonjour Claire,/);
  // Ouverte puis fermée sans rien y changer : rien à garder.
  cliquer('Fermer', within(fenetre()));
  await ouvrir('Autre');
  expect(screen.queryByText(/Votre saisie précédente/)).toBeNull();
  cliquer('Fermer', within(fenetre()));
  await ouvrir('Mail');
  expect(screen.getByText(/Votre saisie précédente/)).toBeTruthy();
  expect(mail()).toMatch(/^Chère Claire,/);
  expect(champ('Heure').value).toBe('11:00');
});

it('un départ qui ne se lit pas le dit, sans fenêtre vide', async () => {
  departs['fil=f1'] = { statut: 404, corps: { error: 'Cette conversation n’existe plus.' } };
  poser();
  cliquer('Mail');
  await waitFor(() => expect(annonces()).toContain('Cette conversation n’existe plus.'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Mail' }).disabled).toBe(false);
});

it('l’agenda illisible n’empêche pas d’inviter', async () => {
  const repondre = banc.repondre;
  banc.repondre = (a) =>
    a.chemin.startsWith('agenda?')
      ? { statut: 502, corps: { error: 'L’agenda ne répond pas.' } }
      : repondre(a);
  poser();
  await ouvrir('Mail');
  cliquer('Envoyer l’invitation');
  await waitFor(() => expect(envois()).toHaveLength(1));
});

it('le mail refusé reste à réessayer, là où l’on est', async () => {
  const repondre = banc.repondre;
  let refuse = true;
  banc.repondre = (a) =>
    a.chemin.endsWith('/prevenir') && refuse
      ? { statut: 502, corps: { error: 'La messagerie ne répond pas.' } }
      : repondre(a);
  banc.questions = [
    {
      jeton: 'ancienne',
      id: 'x',
      qui: ['Hugo'],
      titre: 'Autre rendez-vous',
      debut: '2027-01-08T09:00:00.000Z',
      fin: '2027-01-08T10:00:00.000Z',
      journee: false,
      supprime: false,
      dansLOs: false,
    },
  ];
  poser();
  await ouvrir('Mail');
  cliquer('Envoyer l’invitation');
  await screen.findByText(/l’invitation n’est pas partie/);
  // Une question posée par l'agenda ne vient pas se mêler au mail.
  expect(annonces()).not.toContain('Autre rendez-vous');
  refuse = false;
  cliquer('Réessayer');
  await waitFor(() => expect(envois()).toHaveLength(2));
  expect(creations()).toHaveLength(1);
});

it('l’agenda s’ouvre au jour demandé, et sur aujourd’hui si le jour n’existe pas', async () => {
  const { unmount } = render(<PageAgenda slug="simatis" ouvrir="jour-2027-02-10" />);
  await waitFor(() => expect(periodes()).toContain('du=2027-02-08&au=2027-02-14'));
  unmount();
  banc.appels.length = 0;
  render(<PageAgenda slug="simatis" ouvrir="jour-2027-02-31" />);
  await waitFor(() => expect(periodes()).toContain('du=2027-01-04&au=2027-01-10'));
});

it('une visio immédiate : une salle, son lien à copier, rien dans l’agenda', async () => {
  await ouvrirAgenda();
  cliquer('Créer');
  fireEvent.click(screen.getByText('Visio immédiate'));
  const f = screen.getByRole('dialog', { name: 'Visio immédiate' });
  const lien = champ('Lien à envoyer').value;
  expect(lien).toMatch(/^https:\/\/kmeet\.infomaniak\.com\/simatis-/);
  const ouvrirSalle = within(f).getByRole<HTMLAnchorElement>('link', { name: /Ouvrir la visio/ });
  expect(ouvrirSalle.href).toBe(lien);
  expect(ouvrirSalle.target).toBe('_blank');
  const ecrit = vi.fn(() => Promise.resolve());
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: ecrit } });
  cliquer('Copier le lien', within(f));
  await within(f).findByText('Lien copié.');
  expect(ecrit).toHaveBeenCalledWith(lien);
  // Servi sans https, l'OS n'a pas accès au presse-papiers : le lien se sélectionne.
  vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
  cliquer('Copier le lien', within(f));
  await within(f).findByText(/Le lien est sélectionné/);
  expect(document.activeElement).toBe(champ('Lien à envoyer'));
  expect(creations()).toHaveLength(0);
});

it('deux ouvertures de suite : la dernière demandée, et elle seule', async () => {
  let rendre = () => {};
  const attente = new Promise<void>((r) => (rendre = r));
  banc.couper = (a) => (a.chemin === 'agenda/depart?contact=c1' ? attente : false);
  poser();
  cliquer('Fiche');
  await ouvrir('Mail');
  expect(champ('Objet').value).toBe('Re: Étude du site');
  rendre();
  await laisser();
  expect(champ('Objet').value).toBe('Re: Étude du site');
});

it('la conversation change avant que la fenêtre s’ouvre : elle ne s’ouvre pas', async () => {
  let rendre = () => {};
  const attente = new Promise<void>((r) => (rendre = r));
  banc.couper = (a) => (a.chemin.startsWith('agenda/depart?') ? attente : false);
  const { rerender } = poser();
  cliquer('Mail');
  expect(screen.getByRole('button', { name: 'Mail' }).getAttribute('aria-disabled')).toBe('true');
  rerender(<Hote sources={SOURCES} ici="f2" />);
  expect(screen.getByRole('button', { name: 'Mail' }).getAttribute('aria-disabled')).toBe('false');
  rendre();
  await laisser();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('sans lecture sûre de l’agenda, l’OS ne dit pas « vous êtes libre »', async () => {
  const repondre = banc.repondre;
  const lire = (plus: object) => {
    banc.repondre = (a) =>
      a.chemin.startsWith('agenda?')
        ? { corps: { ...plus, agendas: [], evenements: [], questions: [] } }
        : repondre(a);
  };
  lire({ etat: 'non_configure' });
  poser();
  await ouvrir('Mail');
  expect(screen.queryByText(/Vous êtes libre/)).toBeNull();
  expect(screen.getByText(/Aucun agenda n’est branché/)).toBeTruthy();
  expect(document.querySelector('.agenda-aussi')).toBeNull();
  cliquer('Fermer', within(fenetre()));
  lire({ etat: 'erreur', releveLe: null, erreur: 'Google ne répond pas.' });
  await ouvrir('Mail');
  expect(screen.queryByText(/Vous êtes libre/)).toBeNull();
  expect(screen.getByText(/L’agenda n’a pas pu être relu/)).toBeTruthy();
});

// Le serveur a préparé le mail, mais ses premières réponses se perdent.
const perdre = (pannes: number) => {
  banc.couper = (a) => {
    if (!a.chemin.endsWith('/prevenir') || pannes-- <= 0) return false;
    // Le mail est préparé : le serveur ne pose plus la question.
    banc.questions = [];
    return true;
  };
};
it('une réponse perdue à l’envoi se redemande toute seule', async () => {
  perdre(1);
  poser();
  await ouvrir('Mail');
  cliquer('Envoyer l’invitation');
  await waitFor(() => expect(annonces()).toContain('Mail à Claire Dumont, il part dans 10 sec'));
  expect(envois()).toHaveLength(2);
  expect(envois()[1]!.corps).toEqual(envois()[0]!.corps);
});

it('l’OS ne répond plus du tout : l’envoi n’est dit ni fait ni raté', async () => {
  perdre(2);
  poser();
  await ouvrir('Mail');
  cliquer('Envoyer l’invitation');
  await screen.findByText(/L’invitation est peut-être partie/);
  expect(annonces()).not.toContain('n’est pas partie');
  cliquer('Ne pas envoyer');
  await waitFor(() => expect(annonces()).toBe(''));
  expect(envoyes('POST').at(-1)!.chemin).toBe('agenda/gestes/j1/sans-prevenir');
});
