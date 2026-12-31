// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FiltreMail, FiltrePropose, LibelleMail } from '../../messages.js';
import { libelleMail, SECTIONS } from './essais.js';
import { Filtre } from './Filtres.js';
import { Libelles } from './Libelles.js';

type Appel = { method: string; url: string; body: Record<string, unknown> | undefined };
let appels: Appel[] = [];
let libelles: LibelleMail[] = [];
let filtres: FiltreMail[] = [];
let proposes: FiltrePropose[] = [];
let refus: string | null = null;
// Seulement pour cet expéditeur.
let refuse: string | null = null;
let concernees = 0;

// Le serveur fictif garde ce qu'on lui envoie, comme le vrai.
function faux(url: string, init?: { method?: string; body?: string }) {
  const method = init?.method ?? 'GET';
  const body = init?.body ? (JSON.parse(init.body) as Appel['body']) : undefined;
  appels.push({ method, url: url.replace('/api/i/demo/', ''), body });
  const rendre = (r: unknown, status = 200) =>
    Promise.resolve(new Response(status === 204 ? null : JSON.stringify(r), { status }));
  if (url.includes('/entreprises'))
    return rendre([
      { id: 'e1', nom: 'Acme' },
      { id: 'e2', nom: 'Acme Nord' },
    ]);
  if (url.endsWith('/proposes')) return rendre(proposes);
  if (method === 'GET') return rendre(filtres);
  if (url.endsWith('/essai')) return rendre({ conversations: concernees });
  if (refus && (!refuse || body?.de === refuse)) return rendre({ error: refus }, 409);
  const id = url.split('/').at(-1);
  if (method === 'DELETE') {
    libelles = libelles.filter((l) => l.id !== id);
    filtres = filtres.filter((f) => f.id !== id);
    return rendre(null, 204);
  }
  if (method === 'PATCH') return rendre(null, 204);
  if (url.endsWith('/filtres')) {
    const f = body as unknown as FiltreMail & { libelleId: string | null };
    const l = libelles.find((x) => x.id === f.libelleId);
    filtres = [...filtres, { ...f, id: 'neuf', libelle: l ? { id: l.id, nom: l.nom } : null }];
  }
  return rendre({ id: 'neuf', lot: 'lot', faits: 0 }, 201);
}
const envoyes = (method: string) =>
  appels.filter((a) => a.method === method && !a.url.endsWith('/essai'));
const champ = (nom: string | RegExp) => screen.getByLabelText<HTMLInputElement>(nom);
const saisir = (nom: string | RegExp, value: string) =>
  fireEvent.change(champ(nom), { target: { value } });
const bouton = (nom: string | RegExp) => screen.getByRole('button', { name: nom });
const simple = (texte: string | null | undefined) => (texte ?? '').replaceAll('\u00a0', ' ');

beforeEach(() => {
  appels = [];
  refus = null;
  refuse = null;
  proposes = [];
  concernees = 0;
  libelles = [
    libelleMail('l1', 'Clients/Acme', {
      fond: '#2f6fb5',
      conversations: 12,
      entreprise: { id: 'e1', nom: 'Acme' },
    }),
    libelleMail('l2', 'Banque', { conversations: 1 }),
  ];
  filtres = [
    {
      id: 'f1',
      de: 'paul@acme.example',
      objet: null,
      horsBoite: false,
      libelle: { id: 'l1', nom: 'Clients/Acme' },
    },
    { id: 'f2', de: '@lettre.example', objet: 'promo', horsBoite: true, libelle: null },
  ];
  vi.stubGlobal('fetch', vi.fn(faux));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Libellés', () => {
  const change = vi.fn(() => Promise.resolve());
  const ouvrir = (nouveau = false, section?: string) =>
    render(
      <Libelles
        slug="demo"
        libelles={libelles}
        sections={SECTIONS}
        depart={nouveau ? 'nouveau' : undefined}
        section={section}
        onChange={change}
        onFiltrer={() => undefined}
      />,
    );
  beforeEach(() => change.mockClear());

  it('montre chaque libellé, ce qu’il contient et son entreprise', async () => {
    ouvrir();
    const l = screen.getByRole('list', { name: 'Libellés' });
    expect(
      within(l)
        .getAllByRole('listitem')
        .map((x) => simple(x.textContent)),
    ).toEqual([
      'Clients / Acme 12 conversations, dans Clients, relié à AcmeModifier',
      'Banque 1 conversation, dans AutresModifier',
    ]);
    expect(await screen.findByRole('list', { name: 'Filtres' })).toBeTruthy();
  });

  it('crée un libellé avec une couleur encore libre', async () => {
    ouvrir(true);
    await waitFor(() => expect(document.activeElement).toBe(champ('Nom')));
    expect(champ('Bleu').checked).toBe(false);
    saisir('Nom', 'Presse');
    fireEvent.click(champ('Rouge'));
    fireEvent.click(bouton('Créer'));
    await waitFor(() => expect(change).toHaveBeenCalled());
    expect(envoyes('POST')).toEqual([
      {
        method: 'POST',
        url: 'mails/libelles',
        body: { nom: 'Presse', fond: '#c0392b', sectionId: 'autres' },
      },
    ]);
    await waitFor(() => expect(screen.queryByLabelText('Nom')).toBeNull());
    expect(document.activeElement).toBe(bouton('Nouveau libellé'));
  });

  it('n’envoie que ce qui a changé', async () => {
    ouvrir();
    fireEvent.click(bouton('Modifier Clients / Acme'));
    expect(champ('Nom').value).toBe('Clients/Acme');
    expect(champ('Bleu').checked).toBe(true);
    saisir('Nom', 'Clients/Acme Sud');
    fireEvent.click(bouton('Enregistrer'));
    await waitFor(() =>
      expect(envoyes('PATCH')).toEqual([
        { method: 'PATCH', url: 'mails/libelles/l1', body: { nom: 'Clients/Acme Sud' } },
      ]),
    );
    await waitFor(() => expect(document.activeElement).toBe(bouton('Modifier Clients / Acme')));
    // Rien de changé : rien à dire au serveur.
    fireEvent.click(bouton('Modifier Banque'));
    fireEvent.click(bouton('Enregistrer'));
    await waitFor(() => expect(screen.queryByLabelText('Nom')).toBeNull());
    expect(envoyes('PATCH')).toHaveLength(1);
  });

  it('relie à une entreprise, ou l’en détache', async () => {
    ouvrir();
    fireEvent.click(bouton('Modifier Banque'));
    saisir('Entreprise', 'acm');
    fireEvent.click(await screen.findByRole('button', { name: 'Acme Nord' }));
    fireEvent.click(bouton('Enregistrer'));
    await waitFor(() => expect(envoyes('PATCH')[0]?.body).toEqual({ entrepriseId: 'e2' }));
    await waitFor(() => expect(screen.queryByLabelText('Nom')).toBeNull());
    fireEvent.click(bouton('Modifier Clients / Acme'));
    fireEvent.click(bouton('Détacher Acme'));
    fireEvent.click(bouton('Enregistrer'));
    await waitFor(() => expect(envoyes('PATCH')[1]?.body).toEqual({ entrepriseId: null }));
  });

  it('range dans une autre section, ou crée dans celle d’où l’on vient', async () => {
    const { unmount } = ouvrir();
    fireEvent.click(bouton('Modifier Clients / Acme'));
    expect(champ('Section').value).toBe('clients');
    saisir('Section', 'archives');
    fireEvent.click(bouton('Enregistrer'));
    await waitFor(() => expect(envoyes('PATCH')[0]?.body).toEqual({ sectionId: 'archives' }));
    unmount();
    ouvrir(true, 'clients');
    saisir('Nom', 'Autre client');
    fireEvent.click(bouton('Créer'));
    await waitFor(() => expect(envoyes('POST')[0]?.body).toMatchObject({ sectionId: 'clients' }));
  });

  it('garde la saisie et dit pourquoi un nom est refusé', async () => {
    refus = 'Ce libellé existe déjà.';
    ouvrir(true);
    saisir('Nom', 'Banque');
    fireEvent.click(bouton('Créer'));
    expect((await screen.findByRole('alert')).textContent).toBe(refus);
    expect(champ('Nom').value).toBe('Banque');
    expect(change).not.toHaveBeenCalled();
  });

  it('demande avant de supprimer, et dit ce qui reste', async () => {
    ouvrir();
    await screen.findByRole('list', { name: 'Filtres' });
    fireEvent.click(bouton('Modifier Clients / Acme'));
    fireEvent.click(bouton('Supprimer ce libellé'));
    expect(envoyes('DELETE')).toEqual([]);
    const question = simple(document.querySelector('.libelles-confirmer')?.textContent);
    expect(question).toContain('Ses 12 conversations restent dans vos mails');
    expect(question).toContain('Son filtre est supprimé avec lui');
    // Un double appui sur Entrée ne supprime rien.
    await waitFor(() => expect(document.activeElement).toBe(bouton('Garder')));
    fireEvent.click(bouton('Supprimer'));
    await waitFor(() => expect(envoyes('DELETE')[0]?.url).toBe('mails/libelles/l1'));
    await waitFor(() => expect(change).toHaveBeenCalled());
  });

  it('dit chaque filtre en une phrase, et rend celui qu’on supprime', async () => {
    ouvrir();
    const l = await screen.findByRole('list', { name: 'Filtres' });
    const phrases = () =>
      within(l)
        .getAllByRole('listitem')
        .map((x) => simple(x.querySelector('p')?.textContent));
    expect(phrases()).toEqual([
      'Un mail de paul@acme.example est rangé dans Clients / Acme.',
      'Un mail de toute adresse @lettre.example, avec « promo » dans l’objet, ne passe pas par la boîte de réception.',
    ]);
    fireEvent.click(within(l).getAllByRole('button', { name: /Supprimer/ })[1]!);
    await waitFor(() => expect(phrases()[1]).toBe('Filtre supprimé.'));
    expect(envoyes('DELETE')[0]?.url).toBe('mails/filtres/f2');
    fireEvent.click(within(l).getByRole('button', { name: 'Annuler' }));
    await waitFor(() => expect(phrases()[1]).toContain('@lettre.example'));
    expect(envoyes('POST')[0]?.body).toEqual({
      de: '@lettre.example',
      objet: 'promo',
      libelleId: null,
      horsBoite: true,
      dejaRecus: false,
    });
  });
});

describe('Filtres proposés', () => {
  const ouvrir = (depart?: 'filtres') =>
    render(
      <Libelles
        slug="demo"
        depart={depart}
        libelles={libelles}
        sections={SECTIONS}
        onChange={() => Promise.resolve()}
        onFiltrer={() => undefined}
      />,
    );
  const acme = { id: 'l1', nom: 'Clients/Acme' };
  const cases = () => screen.getAllByRole<HTMLInputElement>('checkbox');
  beforeEach(() => {
    filtres = [];
    proposes = [
      { de: '@acme.example', libelle: acme, horsBoite: false, mails: 1240 },
      {
        de: 'zoe@banque.example',
        libelle: { id: 'l2', nom: 'Banque' },
        horsBoite: true,
        mails: 9,
      },
      { de: 'luc@divers.example', libelle: acme, horsBoite: false, mails: 5 },
    ];
  });

  it('s’ouvre sur eux quand on vient les voir, sous de longs libellés', async () => {
    const vus: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      vus.push(this.textContent);
    };
    const { unmount } = ouvrir('filtres');
    const titre = await screen.findByText('Proposés d’après vos libellés');
    await waitFor(() => expect(document.activeElement).toBe(titre));
    expect(vus).toEqual(['Proposés d’après vos libellés']);
    unmount();
    ouvrir();
    await screen.findByText('Proposés d’après vos libellés');
    expect(vus).toHaveLength(1);
  });

  it('sans rien à proposer, le dit à qui vient les voir', async () => {
    proposes = [];
    const { unmount } = ouvrir('filtres');
    const rien = await screen.findByText(/^Aucun filtre à proposer pour l’instant\./);
    await waitFor(() => expect(document.activeElement).toBe(rien));
    unmount();
    ouvrir();
    await waitFor(() => expect(bouton('Nouveau filtre')).toBeTruthy());
    expect(screen.queryByText(/^Aucun filtre à proposer/)).toBeNull();
  });

  it('crée ceux qui restent cochés', async () => {
    ouvrir();
    const groupe = await screen.findByRole('group', { name: 'Proposés d’après vos libellés' });
    expect(cases().every((c) => c.checked)).toBe(true);
    expect(simple(groupe.textContent).replaceAll('\u202f', ' ')).toContain(
      'Un mail de toute adresse @acme.example est rangé dans Clients / Acme. 1 240 mails reçus',
    );
    fireEvent.click(cases()[2]!);
    fireEvent.click(bouton('Créer les 2 filtres'));
    await waitFor(() => expect(envoyes('POST')).toHaveLength(2));
    expect(envoyes('POST').map((a) => a.body)).toEqual([
      {
        de: '@acme.example',
        objet: null,
        libelleId: 'l1',
        horsBoite: false,
        dejaRecus: false,
      },
      {
        de: 'zoe@banque.example',
        objet: null,
        libelleId: 'l2',
        horsBoite: true,
        dejaRecus: false,
      },
    ]);
    // Créés, ils rejoignent la liste ; l'autre reste proposé, toujours décoché.
    expect(
      within(await screen.findByRole('list', { name: 'Filtres' })).getAllByRole('listitem'),
    ).toHaveLength(2);
    expect(cases().map((c) => c.checked)).toEqual([false]);
    expect(bouton('Créer les filtres cochés').matches(':disabled')).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('2 filtres créés.');
  });

  it('un refus se lit, et garde ce qui n’a pas été créé', async () => {
    ouvrir();
    await screen.findByRole('group', { name: /Proposés/ });
    refus = 'Libellé introuvable';
    refuse = 'zoe@banque.example';
    fireEvent.click(bouton('Créer les 3 filtres'));
    expect((await screen.findByRole('alert')).textContent).toContain(refus);
    await waitFor(() => expect(cases()).toHaveLength(2));
    expect(cases().map((c) => c.checked)).toEqual([true, true]);
    expect(bouton('Créer les 2 filtres')).toBeTruthy();
  });

  it('sans rien à proposer, n’en parle pas', async () => {
    proposes = [];
    ouvrir();
    await waitFor(() => expect(appels.some((a) => a.url.endsWith('/proposes'))).toBe(true));
    expect(screen.queryByRole('group', { name: /Proposés/ })).toBeNull();
  });
});

describe('Nouveau filtre', () => {
  const creer = vi.fn<(f: unknown) => Promise<void>>();
  const fermer = vi.fn();
  const ouvrir = (de = 'paul@acme.example') =>
    render(<Filtre slug="demo" de={de} libelles={libelles} creer={creer} onFermer={fermer} />);
  beforeEach(() => {
    creer.mockReset().mockResolvedValue(undefined);
    fermer.mockClear();
  });

  it('part de l’adresse, compte ce qui est déjà là et propose de le classer', async () => {
    concernees = 12;
    ouvrir();
    expect(champ(/^De/).value).toBe('paul@acme.example');
    const aussi = await screen.findByLabelText<HTMLInputElement>(
      /Classer aussi les 12 conversations déjà reçues/,
    );
    expect(aussi.checked).toBe(false);
    fireEvent.click(aussi);
    fireEvent.change(champ('Ranger dans'), { target: { value: 'l2' } });
    fireEvent.click(champ(/Ne pas passer par la boîte/));
    fireEvent.click(bouton('Créer le filtre'));
    await waitFor(() => expect(fermer).toHaveBeenCalled());
    expect(creer).toHaveBeenCalledWith({
      de: 'paul@acme.example',
      objet: '',
      libelleId: 'l2',
      horsBoite: true,
      dejaRecus: true,
    });
  });

  it('ne garde pas le choix de classer ce qui ne correspond plus', async () => {
    concernees = 3;
    ouvrir();
    fireEvent.click(await screen.findByLabelText(/Classer aussi/));
    concernees = 0;
    saisir(/L’objet contient/, 'devis');
    expect(await screen.findByText(/Aucun mail déjà reçu ne correspond/)).toBeTruthy();
    fireEvent.change(champ('Ranger dans'), { target: { value: 'l2' } });
    fireEvent.click(bouton('Créer le filtre'));
    await waitFor(() => expect(creer).toHaveBeenCalled());
    expect(creer.mock.calls[0]?.[0]).toMatchObject({ objet: 'devis', dejaRecus: false });
  });

  it('dit ce qui manque sans rien perdre', async () => {
    ouvrir('');
    fireEvent.click(bouton('Créer le filtre'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/adresse/);
    saisir(/^De/, 'paul@acme.example');
    fireEvent.click(bouton('Créer le filtre'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/libellé/);
    expect(creer).not.toHaveBeenCalled();
    creer.mockRejectedValue(new Error('panne'));
    fireEvent.click(champ(/Ne pas passer par la boîte/));
    fireEvent.click(bouton('Créer le filtre'));
    await waitFor(() => expect(creer).toHaveBeenCalled());
    expect((await screen.findByRole('alert')).textContent).toMatch(/pas été créé/);
    expect(champ(/^De/).value).toBe('paul@acme.example');
    expect(fermer).not.toHaveBeenCalled();
  });
});
