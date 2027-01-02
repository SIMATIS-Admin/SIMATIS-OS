// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../messages.js', () => ({
  fetchConversation: vi.fn(),
  choisirContact: vi.fn(),
  marquerSansReponse: vi.fn(),
  fetchImagesMail: vi.fn(),
  adressePiece: () => '',
}));
vi.mock('../../api.js', async (reel) => ({
  ...(await reel<typeof import('../../api.js')>()),
  fetchFiche: vi.fn(),
  fetchContacts: vi.fn(),
  fetchEntreprises: vi.fn(),
  createContact: vi.fn(),
  createTache: vi.fn(),
  ajouterEmailContact: vi.fn(),
}));

import {
  ajouterEmailContact,
  ApiError,
  createContact,
  createTache,
  fetchContacts,
  fetchEntreprises,
  fetchFiche,
  type FicheDetail,
} from '../../api.js';
import { choisirContact, fetchConversation, type ContactConversation } from '../../messages.js';
import { conversationMail, libelleMail, ligneMail, envoisMail, gestesMail } from './essais.js';
import { Lecture } from './Lecture.js';

const JOUR = 86_400_000;
const dans = (jours: number, heures = 10) => {
  const d = new Date(Date.now() + jours * JOUR);
  d.setHours(heures, 0, 0, 0);
  return d.toISOString();
};
const PAUL: ContactConversation = { etat: 'connu', id: 'c1', nom: 'Paul Fictif', choisi: false };
const INCONNU: ContactConversation = {
  etat: 'inconnu',
  nom: 'Paul Fictif',
  adresse: 'paul@acme.example',
  prenom: 'Paul',
  nomFamille: 'Fictif',
};
const tache = (id: string, plus: object = {}) =>
  ({
    id,
    titre: `Tâche ${id}`,
    canal: 'tache',
    type: 'tache',
    avecHeure: false,
    echeance: null,
    fait: false,
    contact: null,
    opportunite: null,
    ...plus,
  }) as FicheDetail['aVenir'][number];
const fiche = (plus: Partial<FicheDetail> = {}): FicheDetail => ({
  kind: 'contact',
  fiche: {
    id: 'c1',
    origine: 'os',
    nom: 'Paul Fictif',
    fonction: 'Directeur commercial',
    telephone: '06 00 00 00 00',
  },
  liens: { entreprise: { id: 'e1', nom: 'Acme' }, affaires: [] },
  aVenir: [],
  rendezVous: [],
  historique: [],
  ecrit: true,
  ...plus,
});
const lire = (contact: ContactConversation, autres = [ligneMail('x', { objet: 'Tarifs' })]) =>
  vi.mocked(fetchConversation).mockResolvedValue(
    conversationMail({
      contact,
      autres: contact.etat === 'connu' ? autres : [],
      ligne: ligneMail('b', { objet: 'Étude du site', libelles: ['l1'] }),
    }),
  );
const ecran = (tour = 0) => (
  <Lecture
    slug="demo"
    id="b"
    ordre={[]}
    encore={false}
    libelles={[libelleMail('l1', 'Acme', { entreprise: { id: 'e1', nom: 'Acme' } })]}
    moi="moi@exemple.example"
    envoisReels
    tour={tour}
    retour="#/demo/messages/onglet/mails"
    envois={envoisMail()}
    gestes={gestesMail()}
    possible={false}
    onAide={() => undefined}
    onFiltrer={() => undefined}
    onSuivante={() => undefined}
    onChange={() => undefined}
    onInviter={() => undefined}
    invite={false}
  />
);
const largeur = (large: boolean) =>
  vi.stubGlobal('matchMedia', () => ({ matches: large }) as MediaQueryList);
const volet = () => screen.findByRole('complementary');
const bouton = (nom: string | RegExp) => screen.getByRole('button', { name: nom });

describe('Fiche à côté du mail', () => {
  beforeEach(() => {
    localStorage.clear();
    largeur(true);
    lire(PAUL);
    vi.mocked(fetchFiche).mockReset().mockResolvedValue(fiche());
    vi.mocked(fetchContacts)
      .mockReset()
      .mockResolvedValue([{ id: 'c9', nom: 'Claire Inventée', entreprise: 'Acme' }] as never);
    vi.mocked(fetchEntreprises)
      .mockReset()
      .mockResolvedValue([{ id: 'e1', nom: 'Acme' }] as never);
    vi.mocked(createTache).mockReset().mockResolvedValue(tache('n'));
    vi.mocked(createContact).mockReset().mockResolvedValue({ id: 'c2' });
    vi.mocked(ajouterEmailContact).mockReset().mockResolvedValue({ emails: [] });
    vi.mocked(choisirContact).mockReset().mockResolvedValue({});
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('dit qui écrit, et où en est l’affaire', async () => {
    vi.mocked(fetchFiche).mockImplementation((_slug, kind) =>
      Promise.resolve(
        kind === 'affaire'
          ? fiche({
              kind: 'affaire',
              fiche: { id: 'a1', origine: 'os', etape: 'prop' },
              etapes: [{ id: 'prop', label: 'Proposition envoyée', probabilite: null, jours: 3 }],
            })
          : fiche({
              liens: {
                entreprise: { id: 'e1', nom: 'Acme' },
                affaires: [
                  { id: 'a0', titre: 'Ancienne', etape: 'prop', clos: 'perdu', montant: null },
                  { id: 'a1', titre: 'Diagnostic', etape: 'prop', clos: null, montant: null },
                ],
              },
            }),
      ),
    );
    render(ecran());
    const v = within(await volet());
    const nom = await v.findByRole('link', { name: 'Paul Fictif' });
    expect(nom.getAttribute('href')).toBe('#/demo/fiche/contact/c1');
    // Le nom vient avec le mail ; le reste attend la fiche.
    expect(await v.findByText('Directeur commercial')).toBeTruthy();
    expect(v.getByRole('link', { name: 'Acme' }).getAttribute('href')).toBe(
      '#/demo/fiche/entreprise/e1',
    );
    expect(v.getByRole('link', { name: /Appeler/ }).getAttribute('href')).toBe('tel:0600000000');
    const affaire = await v.findByRole('link', { name: 'Diagnostic Proposition envoyée' });
    expect(affaire.getAttribute('href')).toBe('#/demo/fiche/affaire/a1');
    expect(v.queryByText('Ancienne')).toBeNull();
    const autre = v.getByRole('link', { name: /Tarifs/ });
    expect(autre.getAttribute('href')).toBe('#/demo/messages/mail/x');
  });

  it('montre le prochain rendez-vous et les tâches, les plus en retard d’abord', async () => {
    lire(PAUL, []);
    vi.mocked(fetchFiche).mockResolvedValue(
      fiche({
        rendezVous: [
          { id: 'r3', titre: 'Plus tard', debut: dans(9), compteRendu: false },
          { id: 'os:r 2', titre: 'Restitution', debut: dans(1), compteRendu: false },
          { id: 'r1', titre: 'Passé', debut: dans(-3), compteRendu: true },
        ],
        aVenir: [
          tache('libre'),
          tache('plus tard', { echeance: dans(40) }),
          tache('jour', { echeance: dans(0, 0) }),
          tache('retard', { echeance: dans(-3, 0) }),
          tache('cinquième', { echeance: dans(50) }),
          tache('sixième', { echeance: dans(60) }),
        ],
      }),
    );
    render(ecran());
    const v = within(await volet());
    const rdv = await v.findByRole('link', { name: /Restitution/ });
    expect(rdv.textContent).toMatch(/^Demain à 10.h ?Restitution$/);
    expect(rdv.getAttribute('href')).toBe('#/demo/fiche/rdv/os%3Ar%202');
    expect(v.queryByText('Plus tard')).toBeNull();
    const taches = v.getAllByRole('listitem').map((l) => l.textContent);
    expect(taches.slice(0, 2)).toEqual([
      'Tâche retard En retard de 3 jours',
      'Tâche jour Aujourd’hui',
    ]);
    expect(taches[2]).toMatch(/^Tâche plus tard [A-Z][a-z]+ \d+ /);
    expect(taches).toHaveLength(4);
    expect(v.getByRole('link', { name: 'et 2 autres' }).getAttribute('href')).toBe(
      '#/demo/fiche/contact/c1',
    );
  });

  it('dit simplement quand il n’y a rien', async () => {
    lire(PAUL, []);
    render(ecran());
    const v = within(await volet());
    expect(await v.findByText('Aucune affaire ouverte')).toBeTruthy();
    expect(v.getByText('Rien de prévu')).toBeTruthy();
    expect(v.getByText('Aucune tâche')).toBeTruthy();
    expect(v.queryByText('Autres mails')).toBeNull();
  });

  it('ajoute une tâche pour répondre plus tard, reliée à la personne', async () => {
    render(ecran());
    const v = within(await volet());
    fireEvent.click(await v.findByRole('button', { name: 'Ajouter une tâche' }));
    const saisie = within(await screen.findByRole('dialog', { name: 'Nouvelle activité' }));
    expect(saisie.getByLabelText<HTMLInputElement>('Intitulé').value).toBe(
      'Répondre à Paul Fictif : Étude du site',
    );
    expect(saisie.getByText('Paul Fictif')).toBeTruthy();
    fireEvent.change(saisie.getByLabelText('Date'), { target: { value: '2031-03-04' } });
    vi.mocked(fetchFiche).mockResolvedValue(fiche({ aVenir: [tache('créée')] }));
    fireEvent.click(saisie.getByRole('button', { name: 'Créer' }));
    expect(await v.findByText('Tâche créée')).toBeTruthy();
    expect(vi.mocked(createTache).mock.calls[0]).toMatchObject([
      'demo',
      { titre: 'Répondre à Paul Fictif : Étude du site', contactId: 'c1', hubspot: false },
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(v.getByRole('status').textContent).toBe('Tâche ajoutée.');
  });

  it('une tâche refusée se dit dans la fenêtre, qui garde la saisie', async () => {
    vi.mocked(createTache).mockRejectedValue(new ApiError('Le serveur ne répond pas.', 502, {}));
    render(ecran());
    fireEvent.click(await screen.findByRole('button', { name: 'Ajouter une tâche' }));
    const saisie = within(await screen.findByRole('dialog', { name: 'Nouvelle activité' }));
    fireEvent.click(saisie.getByRole('button', { name: 'Créer' }));
    expect(await saisie.findByText('Le serveur ne répond pas.')).toBeTruthy();
  });

  it('se replie, s’en souvient, et signale alors une tâche en retard', async () => {
    vi.mocked(fetchFiche).mockResolvedValue(
      fiche({ aVenir: [tache('retard', { echeance: dans(-1) })] }),
    );
    const { unmount } = render(ecran());
    await volet();
    fireEvent.click(bouton('Masquer la fiche'));
    expect(screen.queryByRole('complementary')).toBeNull();
    // Repliée avant d'être lue : le retard ne s'annonce qu'ensuite.
    const rouvrir = await screen.findByRole('button', { name: 'Fiche, une tâche est en retard' });
    expect(document.activeElement).toBe(rouvrir);
    unmount();

    render(ecran());
    fireEvent.click(await screen.findByRole('button', { name: /une tâche est en retard/ }));
    await volet();
    expect(bouton('Fiche').getAttribute('aria-expanded')).toBe('true');
    cleanup();
    render(ecran());
    await volet();
  });

  it('attend d’être demandée sur un écran étroit, et Échap la referme', async () => {
    largeur(false);
    render(ecran());
    const ouvrir = await screen.findByRole('button', { name: 'Fiche' });
    expect(screen.queryByRole('complementary')).toBeNull();
    fireEvent.click(ouvrir);
    expect(document.activeElement).toBe(bouton('Masquer la fiche'));
    fireEvent.keyDown(await volet(), { key: 'Escape' });
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(document.activeElement).toBe(ouvrir);
    // Le choix d'un petit écran ne replie pas la fiche sur un grand.
    expect(localStorage).toHaveLength(0);
  });

  it('Échap ferme d’abord la fiche par-dessus, puis revient à la liste', async () => {
    largeur(false);
    location.hash = '#/demo/messages/mail/b';
    render(ecran());
    fireEvent.click(await screen.findByRole('button', { name: /^Fiche/ }));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(location.hash).toBe('#/demo/messages/mail/b');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(location.hash).toBe('#/demo/messages/onglet/mails');
  });

  it('à côté du mail, la fiche ne retient pas Échap', async () => {
    location.hash = '#/demo/messages/mail/b';
    render(ecran());
    await volet();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(location.hash).toBe('#/demo/messages/onglet/mails');
    expect(localStorage).toHaveLength(0);
  });

  it('une fenêtre ouverte garde Échap pour elle', async () => {
    lire(INCONNU);
    location.hash = '#/demo/messages/mail/b';
    render(ecran());
    fireEvent.click(await screen.findByRole('button', { name: 'Créer le contact' }));
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(location.hash).toBe('#/demo/messages/mail/b');
  });

  it('crée la fiche d’un inconnu, déjà remplie', async () => {
    lire(INCONNU);
    render(ecran());
    const v = within(await volet());
    expect(v.getByText(/n’est pas dans votre base/)).toBeTruthy();
    expect(v.queryByRole('button', { name: 'Ajouter une tâche' })).toBeNull();
    expect(fetchFiche).not.toHaveBeenCalled();
    fireEvent.click(bouton('Créer le contact'));
    const saisie = within(await screen.findByRole('dialog', { name: 'Nouveau contact' }));
    await saisie.findByRole('option', { name: 'Acme' });
    lire({ ...PAUL, id: 'c2' });
    fireEvent.click(saisie.getByRole('button', { name: 'Créer' }));
    await waitFor(() =>
      expect(createContact).toHaveBeenCalledWith('demo', {
        prenom: 'Paul',
        nomFamille: 'Fictif',
        fonction: undefined,
        email: 'paul@acme.example',
        entrepriseId: 'e1',
      }),
    );
    expect(await v.findByRole('link', { name: 'Paul Fictif' })).toBeTruthy();
    expect(choisirContact).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('relie quand même l’échange si l’adresse saisie n’est plus celle du mail', async () => {
    lire(INCONNU);
    render(ecran());
    await volet();
    fireEvent.click(bouton('Créer le contact'));
    fireEvent.click(await screen.findByRole('button', { name: 'Créer' }));
    await waitFor(() => expect(choisirContact).toHaveBeenCalledWith('demo', 'b', 'c2'));
  });

  const chercher = async (ouvrir: string) => {
    fireEvent.click(bouton(ouvrir));
    const fenetre = within(await screen.findByRole('dialog'));
    fireEvent.change(fenetre.getByRole('textbox'), { target: { value: 'cla' } });
    fireEvent.click(await fenetre.findByRole('button', { name: 'Claire Inventée Acme' }));
  };

  it('ajoute l’adresse à une fiche existante : tous ses mails sont reliés', async () => {
    lire(INCONNU);
    render(ecran());
    const v = within(await volet());
    lire({ etat: 'connu', id: 'c9', nom: 'Claire Inventée', choisi: false });
    await chercher('Relier à une fiche existante');
    await waitFor(() =>
      expect(ajouterEmailContact).toHaveBeenCalledWith('demo', 'c9', 'paul@acme.example'),
    );
    expect(await v.findByRole('link', { name: 'Claire Inventée' })).toBeTruthy();
    expect(choisirContact).not.toHaveBeenCalled();
  });

  it('relie ce seul échange quand la fiche refuse l’adresse', async () => {
    lire(INCONNU);
    vi.mocked(ajouterEmailContact).mockRejectedValue(
      new ApiError('L’adresse principale se change dans HubSpot.', 400, {}),
    );
    render(ecran());
    const v = within(await volet());
    await chercher('Relier à une fiche existante');
    expect((await v.findByRole('status')).textContent).toBe(
      'L’adresse principale se change dans HubSpot. Seul cet échange est relié.',
    );
    expect(choisirContact).toHaveBeenCalledWith('demo', 'b', 'c9');
  });

  it('fait choisir entre deux fiches qui partagent une adresse', async () => {
    lire({
      etat: 'plusieurs',
      candidats: [
        { id: 'c1', nom: 'Alice Fictive', entreprise: null },
        { id: 'c2', nom: 'Bruno Fictif', entreprise: 'Acme' },
      ],
    });
    render(ecran());
    await volet();
    fireEvent.click(bouton('Bruno Fictif Acme'));
    await waitFor(() => expect(choisirContact).toHaveBeenCalledWith('demo', 'b', 'c2'));
  });

  it('change de fiche, puis revient au choix automatique', async () => {
    render(ecran());
    const v = within(await volet());
    await v.findByText('Aucune affaire ouverte');
    lire({ ...PAUL, choisi: true });
    await chercher('Ce n’est pas la bonne personne');
    expect(choisirContact).toHaveBeenCalledWith('demo', 'b', 'c9');
    expect(ajouterEmailContact).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Revenir au choix automatique' }));
    await waitFor(() => expect(choisirContact).toHaveBeenLastCalledWith('demo', 'b', null));
  });

  it('laisse relier un mail automatique', async () => {
    lire({ etat: 'aucun' });
    render(ecran());
    const v = within(await volet());
    expect(v.getByText('Cet échange n’est relié à personne.')).toBeTruthy();
    await chercher('Choisir un contact');
    expect(choisirContact).toHaveBeenCalledWith('demo', 'b', 'c9');
  });

  it('dit quand la fiche ne se charge pas, ou qu’un choix n’est pas enregistré', async () => {
    vi.mocked(fetchFiche).mockRejectedValueOnce(new Error('panne'));
    render(ecran());
    const v = within(await volet());
    expect(await v.findByText('La fiche ne se charge pas.')).toBeTruthy();
    fireEvent.click(bouton('Réessayer'));
    expect(await v.findByText('Aucune affaire ouverte')).toBeTruthy();
    vi.mocked(choisirContact).mockRejectedValue(new Error('panne'));
    await chercher('Ce n’est pas la bonne personne');
    expect((await v.findByRole('alert')).textContent).toMatch(/n’a pas été enregistré/);
  });

  it('ne montre jamais la fiche d’un autre', async () => {
    const { rerender } = render(ecran());
    const v = within(await volet());
    await v.findByText('Directeur commercial');
    vi.mocked(fetchFiche).mockReturnValue(new Promise(() => undefined));
    lire({ etat: 'connu', id: 'c9', nom: 'Claire Inventée', choisi: false });
    rerender(ecran(1));
    await v.findByRole('link', { name: 'Claire Inventée' });
    expect(v.queryByText('Directeur commercial')).toBeNull();
  });
});
