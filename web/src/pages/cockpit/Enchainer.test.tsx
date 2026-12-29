// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CandidatCockpit } from '../../api.js';

const api = vi.hoisted(() => ({
  createTache: vi.fn(),
  decider: vi.fn(),
  envoyerMailRelanceProspection: vi.fn(),
  fetchBrouillonsPrepares: vi.fn(),
  fetchFiche: vi.fn(),
  fetchJourCockpit: vi.fn(),
  fetchMailsFiche: vi.fn(),
  fetchMasqueesRelance: vi.fn(),
  fetchProspection: vi.fn(),
  fetchTaches: vi.fn(),
  marquerTacheFaite: vi.fn(),
  masquerRelance: vi.fn(),
  updateTache: vi.fn(),
}));
vi.mock('../../api.js', () => api);

import { DELAI, oublierTout } from '../../departs.js';
import { Departs } from './Departs.js';
import { Enchainer } from './Enchainer.js';

// Mardi 12 janvier 2027, 10 h à Paris. Données fictives : deux contacts d'une même entreprise.
const JOUR = '2027-01-12';
const a = (heure: string) => `${JOUR}T${heure}:00.000Z`;
const relance = (id: string, c: Partial<CandidatCockpit> = {}): CandidatCockpit => ({
  id: `tache:${id}`,
  genre: 'tache',
  sourceId: id,
  espace: 'mandat-a',
  titre: `Relancer ${id}`,
  minutes: 5,
  estimee: true,
  urgence: null,
  echeance: a('08:00'),
  echeanceChoisie: false,
  mail: 'prete',
  personne: id,
  ...c,
});
const tache = (id: string) => ({
  id,
  titre: `Relancer ${id}`,
  canal: 'email',
  type: 'email',
  fait: false,
  echeance: a('08:00'),
  contact: {
    id,
    nom: `Camille ${id}`,
    email: `${id}@exemple.test`,
    telephone: null as string | null,
  },
  entreprise: { id: 'e1', nom: 'Société fictive' },
  opportunite: null,
  instance: { slug: 'mandat-a', nom: 'Mandat Alpha', couleur: null },
});
const brouillon = (id: string, contenu: Record<string, unknown> = {}) => ({
  id: `p-${id}`,
  type: 'email.brouillon',
  statut: 'proposee',
  contenu: {
    contactId: id,
    tacheIds: [id],
    to: `${id}@exemple.test`,
    objet: `Suite ${id}`,
    corps: `<p>Texte de Claude pour ${id}</p>`,
    raison: 'Sans réponse depuis trois semaines.',
    ...contenu,
  },
});
const conseil = (id: string, suite: Record<string, unknown>) => ({
  ...brouillon(id, { objet: undefined, corps: undefined, to: undefined, suite }),
  type: 'relance.ecartee',
});

const attendre = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const bouton = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const feuille = () => screen.getByRole('article');
const courante = () => document.querySelector('.en-liste [aria-current="step"]')?.textContent;
const etats = () => [...document.querySelectorAll('.en-liste .en-etat')].map((x) => x.textContent);
const objet = () => screen.getByLabelText<HTMLInputElement>('Objet');
const corps = () => screen.getByLabelText<HTMLTextAreaElement>(/^Mail préparé/);
const bilan = () => screen.getByRole('status').textContent;
// Un refus net, tel que le rend l'API.
const refus = (motif: string) => Object.assign(new Error(motif), { status: 400 });
const partis = () =>
  api.envoyerMailRelanceProspection.mock.calls.map((c) => (c[1] as { to: string }).to);

const lireJour = (candidats: CandidatCockpit[], enCours: CandidatCockpit | null = null) =>
  api.fetchJourCockpit.mockResolvedValue({
    selection: { candidats, enCours },
    attente: {
      inbox: { n: 0, natures: {}, proposees: 0 },
      mails: { n: 0, noms: [] },
      campagnes: [],
    },
    anciennes: 0,
    mandats: [{ slug: 'mandat-a', nom: 'Mandat Alpha', nomAgenda: null }],
  });
const afficher = async (lot = 'relances') => {
  location.hash = `#/simatis/cockpit/enchainer/${lot}`;
  const vue = render(
    <Enchainer slug="simatis" lot={lot} dansBoite="dans l’Inbox" lire={api.fetchJourCockpit} />,
  );
  await attendre(0);
  return vue;
};
const ouvrir = async (ids = ['m1', 'm2']) => {
  lireJour(ids.map((id) => relance(id)));
  api.fetchTaches.mockResolvedValue({ enRetard: ids.map(tache), taches: [] });
  return afficher();
};
// La feuille refuse les gestes pendant sa première seconde.
const cliquer = async (name: string | RegExp) => {
  await attendre(1_000);
  fireEvent.click(bouton(name));
  await attendre(0);
};
const envoyer = () => cliquer(/^Envoyer à /);
const suite = () => screen.getByLabelText<HTMLSelectElement>(/Ensuite/);
const libelleSuite = () => suite().selectedOptions[0]?.textContent;
// Une tâche de plus pour la même personne : sa ligne n'a plus la même liste de tâches.
const ajouterTache = () => {
  const { contact } = tache('m1');
  api.fetchTaches.mockResolvedValue({
    enRetard: [tache('m1'), { ...tache('m2'), contact }],
    taches: [],
  });
  lireJour([relance('m1'), relance('m2', { personne: 'm1' })]);
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(a('09:00')) });
  api.fetchBrouillonsPrepares.mockResolvedValue([]);
  api.fetchMasqueesRelance.mockResolvedValue({});
  api.fetchProspection.mockResolvedValue({ signatures: [] });
  api.fetchMailsFiche.mockResolvedValue({ mails: [], adresses: 1 });
  api.fetchFiche.mockResolvedValue(null);
  api.envoyerMailRelanceProspection.mockResolvedValue({ simulation: false });
  api.decider.mockResolvedValue({ statut: 'ecartee', resultat: null });
  for (const f of [api.createTache, api.marquerTacheFaite, api.masquerRelance, api.updateTache])
    f.mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  oublierTout();
  vi.useRealTimers();
  vi.resetAllMocks();
  location.hash = '';
});

describe('Enchainer', () => {
  it('liste les personnes et leur état ; la première est ouverte, rien ne part sans clic', async () => {
    api.fetchBrouillonsPrepares.mockResolvedValue([
      brouillon('m1'),
      conseil('m2', { action: 'clore' }),
    ]);
    await ouvrir(['m1', 'm2', 'm3']);
    expect(api.fetchTaches).toHaveBeenCalledWith('mandat-a', JOUR, JOUR);
    expect(etats()).toEqual(['Prêt', 'Ne pas relancer', 'À écrire']);
    expect(courante()).toContain('Camille m1');
    expect(courante()).toContain('Société fictive, Mandat Alpha');
    expect(within(feuille()).getByRole('heading', { name: 'Écrire à Camille m1' })).toBeTruthy();
    expect(within(feuille()).getByText('m1@exemple.test')).toBeTruthy();
    expect(bouton('Envoyer à Camille m1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pas pertinent' })).toBeNull();
    fireEvent.click(bouton(/^Camille m3/));
    expect(courante()).toContain('Camille m3');
    await attendre(60_000);
    expect(partis()).toEqual([]);
  });

  it('envoyer passe à la suivante et compte ; le mail part au bout de trente secondes', async () => {
    await ouvrir();
    await envoyer();
    expect(courante()).toContain('Camille m2');
    expect(etats()).toEqual(['Part bientôt', 'À écrire']);
    expect(screen.getByText('part dans 30 s')).toBeTruthy();
    await attendre(DELAI - 1_000);
    expect(partis()).toEqual([]);
    expect(api.marquerTacheFaite).not.toHaveBeenCalled();
    await attendre(1_000);
    expect(partis()).toEqual(['m1@exemple.test']);
    expect(api.marquerTacheFaite.mock.calls).toEqual([['mandat-a', 'm1']]);
    expect(api.masquerRelance).toHaveBeenCalledTimes(1);
    expect(etats()).toEqual(['Envoyé', 'À écrire']);
  });

  it('annuler rouvre la feuille avec son texte ; rien n’est parti', async () => {
    await ouvrir();
    fireEvent.change(corps(), { target: { value: 'Mon texte à moi' } });
    await envoyer();
    fireEvent.click(bouton('Annuler le mail à Camille m1'));
    await attendre(0);
    expect(courante()).toContain('Camille m1');
    expect(within(feuille()).getByText("Envoi annulé : rien n'est parti.")).toBeTruthy();
    expect(corps().value).toBe('Mon texte à moi');
    await attendre(60_000);
    expect(partis()).toEqual([]);
    await envoyer();
    await attendre(DELAI);
    expect(api.envoyerMailRelanceProspection.mock.calls[0]?.[1]).toMatchObject({
      corps: 'Mon texte à moi',
    });
  });

  it('annulé depuis un autre écran, il rouvre sa feuille au retour', async () => {
    const vue = await ouvrir();
    fireEvent.change(objet(), { target: { value: 'Un autre objet' } });
    await envoyer();
    vue.unmount();
    location.hash = '#/simatis/pipeline';
    const ailleurs = render(<Departs />);
    fireEvent.click(bouton('Annuler le mail à Camille m1'));
    expect(location.hash).toBe('#/simatis/cockpit/enchainer/relances');
    ailleurs.unmount();
    await ouvrir(['m2', 'm1']);
    expect(courante()).toContain('Camille m1');
    expect(objet().value).toBe('Un autre objet');
  });

  it('aller et venir ne perd aucun texte, même en quittant la page', async () => {
    const vue = await ouvrir();
    fireEvent.change(objet(), { target: { value: 'Objet repris' } });
    fireEvent.click(bouton(/^Camille m2/));
    expect(objet().value).not.toBe('Objet repris');
    fireEvent.click(bouton(/^Camille m1/));
    expect(objet().value).toBe('Objet repris');
    vue.unmount();
    await ouvrir();
    expect(objet().value).toBe('Objet repris');
    // Envoyé, le texte n'a plus à attendre personne.
    await envoyer();
    await attendre(DELAI);
    cleanup();
    await ouvrir();
    expect(objet().value).not.toBe('Objet repris');
  });

  it('le bouton d’envoi reste fermé une seconde à chaque feuille', async () => {
    api.fetchBrouillonsPrepares.mockResolvedValue([conseil('m2', { action: 'clore' })]);
    await ouvrir(['m1', 'm2', 'm3']);
    expect(bouton(/^Envoyer à /).disabled).toBe(true);
    await envoyer();
    // Un double clic ne suit pas non plus un conseil que personne n'a lu.
    expect(bouton('Clore la tâche').disabled).toBe(true);
    await attendre(1_000);
    expect(bouton('Clore la tâche').disabled).toBe(false);
    fireEvent.click(bouton('Passer'));
    expect(bouton(/^Envoyer à /).disabled).toBe(true);
    await attendre(1_000);
    expect(bouton(/^Envoyer à /).disabled).toBe(false);
  });

  it('un refus garde la feuille en cours, puis rend l’autre avec la raison et son texte', async () => {
    api.envoyerMailRelanceProspection.mockRejectedValue(refus('Adresse refusée.'));
    await ouvrir(['m1', 'm2', 'm3']);
    fireEvent.change(corps(), { target: { value: 'Mon texte' } });
    await envoyer();
    await attendre(DELAI);
    expect(etats()).toEqual(['Non envoyé', 'À écrire', 'À écrire']);
    expect(courante()).toContain('Camille m2');
    fireEvent.click(bouton('Rouvrir le mail à Camille m1'));
    await attendre(0);
    expect(courante()).toContain('Camille m1');
    expect(within(feuille()).getByText(/n'est pas parti\. Adresse refusée\./)).toBeTruthy();
    expect(corps().value).toBe('Mon texte');
    expect(api.marquerTacheFaite).not.toHaveBeenCalled();
    // Refusé pour une autre raison : c'est la dernière qui se lit.
    api.envoyerMailRelanceProspection.mockRejectedValue(refus('Boîte pleine.'));
    await envoyer();
    await attendre(DELAI);
    fireEvent.click(bouton(/^Camille m1/));
    expect(within(feuille()).getByText(/Boîte pleine\./)).toBeTruthy();
    expect(within(feuille()).queryByText(/Adresse refusée/)).toBeNull();
  });

  it('un mail refusé plus haut dans la liste ne remplace pas la feuille ouverte', async () => {
    api.envoyerMailRelanceProspection.mockRejectedValue(refus('Adresse refusée.'));
    await ouvrir(['m1', 'm2', 'm3']);
    fireEvent.click(bouton(/^Camille m2/));
    await envoyer();
    fireEvent.click(bouton(/^Camille m1/));
    await envoyer();
    expect(courante()).toContain('Camille m3');
    await attendre(DELAI);
    expect(etats()).toEqual(['Non envoyé', 'Non envoyé', 'À écrire']);
    expect(courante()).toContain('Camille m3');
  });

  it('passé puis rouvert : la feuille revient, et la ligne s’efface avec elle', async () => {
    api.envoyerMailRelanceProspection.mockRejectedValue(refus('Adresse refusée.'));
    await ouvrir();
    await envoyer();
    await attendre(DELAI);
    fireEvent.click(bouton(/^Camille m1/));
    fireEvent.click(bouton('Passer'));
    expect(courante()).toContain('Camille m2');
    fireEvent.click(bouton('Rouvrir le mail à Camille m1'));
    await attendre(0);
    expect(courante()).toContain('Camille m1');
    expect(within(feuille()).getByText(/Adresse refusée\./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Rouvrir/ })).toBeNull();
  });

  it.each([
    ['refusé', () => refus('Adresse refusée.'), /Adresse refusée\./],
    ['incertain', () => new TypeError('Failed to fetch'), /avant de recommencer/],
  ])('%s, puis une tâche de plus : texte et avertissement restent', async (_, e, raison) => {
    api.envoyerMailRelanceProspection.mockRejectedValue(e());
    const vue = await ouvrir(['m1']);
    fireEvent.change(corps(), { target: { value: 'Mon texte' } });
    await envoyer();
    await attendre(DELAI);
    vue.unmount();
    ajouterTache();
    await afficher();
    expect(corps().value).toBe('Mon texte');
    expect(within(feuille()).getByText(raison)).toBeTruthy();
    // Renvoyé, il ne laisse pas l'ancien refus derrière lui.
    api.envoyerMailRelanceProspection.mockResolvedValue({ simulation: false });
    await envoyer();
    await attendre(DELAI);
    expect(screen.queryByRole('button', { name: /^Rouvrir/ })).toBeNull();
    expect(api.marquerTacheFaite.mock.calls.map((c) => String(c[1]))).toEqual(['m1', 'm2']);
  });

  it('incertain, rouvert, puis quitté pour vérifier : l’avertissement attend le retour', async () => {
    api.envoyerMailRelanceProspection.mockRejectedValue(new TypeError('Failed to fetch'));
    const vue = await ouvrir(['m1']);
    await envoyer();
    await attendre(DELAI);
    fireEvent.click(bouton('Rouvrir le mail à Camille m1'));
    await attendre(0);
    vue.unmount();
    await afficher();
    expect(within(feuille()).getByText(/avant de recommencer/)).toBeTruthy();
    // Vérifié : il était bien parti, et ne se renvoie pas.
    await cliquer('Le mail à Camille m1 est parti');
    expect(partis()).toHaveLength(1);
    expect(screen.queryByRole('article')).toBeNull();
  });

  it('rouvert après un refus, une retouche plus récente l’emporte, le reste est celui relu', async () => {
    api.envoyerMailRelanceProspection.mockRejectedValue(refus('Adresse refusée.'));
    api.fetchBrouillonsPrepares.mockResolvedValue([brouillon('m1')]);
    const vue = await ouvrir(['m1', 'm2']);
    fireEvent.change(suite(), { target: { value: 'Aucune suite' } });
    await envoyer();
    await attendre(DELAI);
    fireEvent.click(bouton(/^Camille m1/));
    fireEvent.change(objet(), { target: { value: 'Objet repris' } });
    vue.unmount();
    api.fetchBrouillonsPrepares.mockResolvedValue([
      { ...brouillon('m1', { corps: '<p>Un autre texte</p>' }), id: 'p-neuf' },
    ]);
    const ailleurs = render(<Departs />);
    fireEvent.click(bouton('Rouvrir le mail à Camille m1'));
    ailleurs.unmount();
    await afficher();
    expect(objet().value).toBe('Objet repris');
    expect(corps().value).toBe('Texte de Claude pour m1');
    expect(suite().value).toBe('Aucune suite');
  });

  it('« Déjà envoyé » encore en route, puis « Envoyer » : le mail ne part pas', async () => {
    let finir: (x: unknown) => void = () => undefined;
    await ouvrir();
    api.marquerTacheFaite.mockReturnValueOnce(new Promise((r) => (finir = r)));
    await cliquer('Déjà envoyé');
    fireEvent.click(bouton(/^Camille m2/));
    fireEvent.click(bouton(/^Camille m1/));
    await envoyer();
    finir({});
    await attendre(DELAI);
    expect(partis()).toEqual([]);
    expect(etats()).toEqual(['Fait', 'À écrire']);
  });

  it('annulé sans retouche : le même texte revient, même si l’OS en prépare un autre', async () => {
    api.fetchBrouillonsPrepares.mockResolvedValue([brouillon('m1')]);
    const vue = await ouvrir(['m1']);
    await envoyer();
    vue.unmount();
    const ailleurs = render(<Departs />);
    fireEvent.click(bouton('Annuler le mail à Camille m1'));
    ailleurs.unmount();
    api.fetchBrouillonsPrepares.mockResolvedValue([]);
    await ouvrir(['m1']);
    expect(corps().value).toBe('Texte de Claude pour m1');
  });

  it('double-clic sur « Déjà envoyé » ou un report : la suivante n’est pas touchée', async () => {
    await ouvrir(['m1', 'm2', 'm3']);
    await cliquer('Déjà envoyé');
    fireEvent.click(bouton('Déjà envoyé'));
    fireEvent.click(bouton('+3 jours'));
    await attendre(0);
    expect(etats()).toEqual(['Fait', 'À écrire', 'À écrire']);
    expect(api.marquerTacheFaite).toHaveBeenCalledTimes(1);
    expect(api.updateTache).not.toHaveBeenCalled();
  });

  it('la suite choisie revient telle quelle, même avant le numéro de téléphone', async () => {
    const fiche = {
      kind: 'contact',
      fiche: { telephone: '0600000000' },
      liens: {},
      aVenir: [],
      rendezVous: [],
      historique: [],
    };
    api.fetchFiche.mockResolvedValue(fiche);
    await ouvrir();
    expect(libelleSuite()).toBe('appel dans 5 jours');
    fireEvent.change(suite(), { target: { value: 'Relancer par mail dans 14 jours' } });
    fireEvent.click(bouton(/^Camille m2/));
    await attendre(0);
    api.fetchFiche.mockReturnValue(new Promise(() => undefined));
    fireEvent.click(bouton(/^Camille m1/));
    await attendre(0);
    expect(libelleSuite()).toBe('mail dans 14 jours');
    // Un appel choisi, puis la fiche tarde : le choix reste.
    api.fetchFiche.mockResolvedValue(fiche);
    fireEvent.click(bouton(/^Camille m2/));
    await attendre(0);
    fireEvent.change(suite(), { target: { value: 'Relancer par téléphone dans 5 jours' } });
    fireEvent.click(bouton(/^Camille m1/));
    api.fetchFiche.mockReturnValue(new Promise(() => undefined));
    fireEvent.click(bouton(/^Camille m2/));
    await attendre(0);
    expect(libelleSuite()).toBe('appel dans 5 jours');
  });

  it('seule la suite est choisie : le texte que Claude prépare ensuite s’affiche', async () => {
    const vue = await ouvrir(['m1']);
    fireEvent.change(suite(), { target: { value: 'Aucune suite' } });
    vue.unmount();
    api.fetchBrouillonsPrepares.mockResolvedValue([brouillon('m1')]);
    await ouvrir(['m1']);
    expect(corps().value).toBe('Texte de Claude pour m1');
    expect(libelleSuite()).toBe('Aucune suite');
  });

  it('la suite proposée à la fin n’est pas une relance mise de côté', async () => {
    api.fetchTaches.mockResolvedValue({ enRetard: ['m1', 'm2'].map(tache), taches: [] });
    lireJour(['m1', 'm2'].map((id) => relance(id, { mail: 'relance' })));
    await afficher('contacts-mandat-a');
    await envoyer();
    fireEvent.click(bouton('Passer'));
    await attendre(0);
    expect(bilan()).toContain('À reprendre plus tard : Camille m2.');
    expect(screen.queryByText(/^Ensuite/)).toBeNull();
  });

  it('le dernier refusé après la fin : la feuille revient d’elle-même', async () => {
    api.envoyerMailRelanceProspection.mockResolvedValue({ simulation: true });
    await ouvrir(['m1']);
    await envoyer();
    expect(screen.getByRole('heading', { name: "C'est terminé" })).toBeTruthy();
    await attendre(DELAI);
    expect(within(feuille()).getByText(/Les envois réels sont fermés\./)).toBeTruthy();
    expect(api.marquerTacheFaite).not.toHaveBeenCalled();
  });

  it('refusé, puis passé : la fin n’annonce pas de départ', async () => {
    api.envoyerMailRelanceProspection.mockRejectedValue(refus('Adresse refusée.'));
    await ouvrir();
    await envoyer();
    await attendre(DELAI);
    await cliquer('Passer');
    await cliquer('Passer');
    expect(bilan()).toBe('À reprendre plus tard : Camille m1, Camille m2.');
  });

  it('à la fin : ce qui est parti, ce qui reste, et la suite', async () => {
    await ouvrir(['m1', 'm2', 'm3']);
    lireJour([
      relance('m1'),
      relance('m3'),
      relance('m8', { mail: 'relance' }),
      relance('m9', { mail: 'relance' }),
    ]);
    await envoyer();
    await cliquer('+3 jours');
    expect(api.updateTache).toHaveBeenCalledWith(
      'mandat-a',
      'm2',
      expect.objectContaining({ localSeul: true }),
    );
    fireEvent.click(bouton('Passer'));
    await attendre(0);
    expect(bilan()).toBe(
      '1 mail part dans quelques secondes.1 relance reportée.À reprendre plus tard : Camille m3.',
    );
    expect(etats()).toEqual(['Part bientôt', 'Reporté au 15 janvier', 'À reprendre']);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: "C'est vu" }));
    expect(screen.getByText('Ensuite : Relancer 2 contacts')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Continuer' }).getAttribute('href')).toBe(
      '#/simatis/cockpit/enchainer/contacts-mandat-a',
    );
    expect(screen.getByRole('link', { name: 'Revenir au Cockpit' }).getAttribute('href')).toBe(
      '#/simatis/cockpit',
    );
    await attendre(DELAI);
    expect(bilan()).toContain('1 mail envoyé.');
    // Une personne passée se reprend depuis la liste ; une relance envoyée, non.
    expect(screen.queryByRole('button', { name: /^Camille m1/ })).toBeNull();
    fireEvent.click(bouton(/^Camille m3/));
    expect(courante()).toContain('Camille m3');
  });

  it('sans rien d’autre à écrire, la fin ramène au Cockpit', async () => {
    await ouvrir(['m1']);
    lireJour([]);
    await cliquer('+7 jours');
    expect(screen.queryByText(/^Ensuite/)).toBeNull();
    expect(screen.queryByRole('link', { name: 'Continuer' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Revenir au Cockpit' })).toBeTruthy();
  });

  it('une tâche seule s’ouvre dans la même page, sans liste', async () => {
    const contact = { ...tache('m1').contact, telephone: '0600000000' };
    api.fetchTaches.mockResolvedValue({
      enRetard: [{ ...tache('m1'), type: 'appel', canal: 'appel', contact }],
      taches: [],
    });
    lireJour([relance('m1', { mail: undefined, appel: true }), relance('m2')]);
    await afficher('m1');
    expect(screen.getByText("Objectif de l'appel")).toBeTruthy();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Passer' })).toBeNull();
  });

  it('envoie la signature choisie, et note la relance dans la mémoire de l’aide', async () => {
    api.fetchProspection.mockResolvedValue({
      signatures: [
        { id: 's1', nom: 'Longue', defaut: true },
        { id: 's2', nom: 'Courte', defaut: false },
      ],
    });
    await ouvrir();
    fireEvent.change(screen.getByLabelText('Signature'), { target: { value: 's2' } });
    fireEvent.change(suite(), { target: { value: 'Aucune suite' } });
    await envoyer();
    await envoyer();
    await attendre(DELAI);
    expect(
      api.envoyerMailRelanceProspection.mock.calls.map(
        (c) => (c[1] as { signatureId: string }).signatureId,
      ),
    ).toEqual(['s2', 's1']);
    // Sans suite, l'aide attend quand même une semaine avant de reproposer.
    const jours = api.masquerRelance.mock.calls.map((c) =>
      Math.round((Number(c[2]) - Date.now()) / 86_400_000),
    );
    expect(jours).toEqual([7, 14]);
  });

  it('un lot sur plusieurs espaces : chaque mail se lit et s’écrit dans le sien', async () => {
    const mienne = { ...tache('m9'), instance: { slug: 'simatis', nom: 'Mon activité' } };
    api.fetchTaches.mockImplementation((espace: string) =>
      Promise.resolve({ enRetard: [espace === 'simatis' ? mienne : tache('m1')], taches: [] }),
    );
    lireJour([relance('m9', { espace: 'simatis' }), relance('m1')]);
    await afficher();
    await envoyer();
    await envoyer();
    await attendre(DELAI);
    expect(api.envoyerMailRelanceProspection.mock.calls.map((c) => c[0] as unknown)).toEqual([
      'simatis',
      'mandat-a',
    ]);
    expect(api.marquerTacheFaite.mock.calls).toEqual([
      ['simatis', 'm9'],
      ['mandat-a', 'm1'],
    ]);
  });

  it('deux fiches d’une même personne : un seul mail, qui règle les deux tâches', async () => {
    const double = tache('m2');
    double.contact.email = tache('m1').contact.email;
    api.fetchTaches.mockResolvedValue({ enRetard: [tache('m1')], taches: [double] });
    api.fetchBrouillonsPrepares.mockResolvedValue([brouillon('m1')]);
    lireJour([relance('m1'), relance('m2', { personne: 'm1' })]);
    await afficher();
    await envoyer();
    expect(screen.getByRole('heading', { name: "C'est terminé" })).toBeTruthy();
    await attendre(DELAI);
    expect(partis()).toEqual(['m1@exemple.test']);
    expect(api.marquerTacheFaite.mock.calls.map((c) => String(c[1]))).toEqual(['m1', 'm2']);
  });

  it('une tâche arrivée pour la même personne ne lui prépare pas un second mail', async () => {
    const vue = await ouvrir(['m1']);
    await envoyer();
    vue.unmount();
    ajouterTache();
    await afficher();
    expect(screen.queryByRole('article')).toBeNull();
    await attendre(DELAI);
    expect(partis()).toEqual(['m1@exemple.test']);
  });

  it('la tâche déjà en cours pour la même personne part avec les autres', async () => {
    const { contact } = tache('m1');
    api.fetchTaches.mockResolvedValue({
      enRetard: [tache('m1'), { ...tache('m2'), contact }],
      taches: [],
    });
    lireJour([relance('m2', { personne: 'm1' })], relance('m1'));
    await afficher();
    await envoyer();
    await attendre(DELAI);
    expect(partis()).toEqual(['m1@exemple.test']);
    expect(api.marquerTacheFaite).toHaveBeenCalledTimes(2);
  });

  it('parti, le mail ne se renvoie pas en revenant ; la tâche revenue plus tard, si', async () => {
    const vue = await ouvrir(['m1']);
    fireEvent.change(corps(), { target: { value: 'Mon texte' } });
    await envoyer();
    vue.unmount();
    const retour = await ouvrir(['m1']);
    expect(screen.queryByRole('article')).toBeNull();
    await attendre(DELAI + 1_000);
    expect(partis()).toHaveLength(1);
    retour.unmount();
    await ouvrir(['m1']);
    expect(corps().value).not.toBe('Mon texte');
    await envoyer();
    await attendre(DELAI);
    expect(partis()).toHaveLength(2);
  });

  it('un report refusé le dit, et la relance reste à l’écran', async () => {
    api.updateTache.mockRejectedValueOnce(new Error('hors ligne'));
    await ouvrir();
    await cliquer('+3 jours');
    expect(courante()).toContain('Camille m1');
    expect(within(feuille()).getByText(/n'a pas pu s'enregistrer\. hors ligne/)).toBeTruthy();
    await cliquer('+3 jours');
    expect(courante()).toContain('Camille m2');
  });

  it('changer de feuille pendant un report : elle reste ouverte', async () => {
    let finir: (r: unknown) => void = () => undefined;
    api.updateTache.mockReturnValueOnce(new Promise((r) => (finir = r)));
    await ouvrir(['m1', 'm2', 'm3']);
    await cliquer('+3 jours');
    expect(bouton('+3 jours').disabled).toBe(true);
    fireEvent.click(bouton(/^Camille m3/));
    finir({});
    await attendre(0);
    expect(etats()).toEqual(['Reporté au 15 janvier', 'À écrire', 'À écrire']);
    expect(courante()).toContain('Camille m3');
  });

  it('un envoi refusé, puis réglé à la main, ne se signale plus', async () => {
    api.envoyerMailRelanceProspection.mockRejectedValue(refus('Adresse refusée.'));
    await ouvrir();
    await envoyer();
    await attendre(DELAI);
    fireEvent.click(bouton(/^Camille m1/));
    await cliquer('Déjà envoyé');
    expect(etats()).toEqual(['Fait', 'À écrire']);
    expect(screen.queryByRole('button', { name: /^Rouvrir/ })).toBeNull();
  });

  it('passé minuit, la page ouverte garde sa liste et le texte son destinataire', async () => {
    vi.setSystemTime(new Date(a('22:50')));
    await ouvrir();
    fireEvent.click(bouton('Passer'));
    await attendre(20 * 60_000);
    expect(api.fetchTaches).toHaveBeenCalledTimes(1);
    expect(courante()).toContain('Camille m2');
    expect(within(feuille()).getByText('m2@exemple.test')).toBeTruthy();
  });

  it('« Déjà envoyé » clôt sans mail et range le texte préparé ; « Pas pertinent » est gardé', async () => {
    api.fetchBrouillonsPrepares.mockResolvedValue([brouillon('m1')]);
    api.fetchMasqueesRelance.mockResolvedValue({ 'mandat-a|ent:societe fictive': 8.64e15 });
    api.marquerTacheFaite.mockResolvedValue({ simulation: true });
    const vue = await ouvrir(['m1']);
    fireEvent.change(corps(), { target: { value: 'Mon texte' } });
    await cliquer('Déjà envoyé');
    expect(api.decider).toHaveBeenCalledWith('mandat-a', 'p-m1', 'ecarter');
    expect(partis()).toEqual([]);
    expect(bilan()).toBe(
      "1 relance faite autrement.1 dans l'OS seulement : HubSpot n'a pas été modifié.",
    );
    expect(api.masquerRelance).not.toHaveBeenCalled();
    // Revenue plus tard, la relance repart d'un texte neuf, et l'aide attend au moins une semaine.
    vue.unmount();
    api.fetchMasqueesRelance.mockResolvedValue({});
    await ouvrir(['m1']);
    expect(corps().value).not.toBe('Mon texte');
    fireEvent.change(suite(), { target: { value: 'Aucune suite' } });
    await cliquer('Déjà envoyé');
    const [, , jusqua] = api.masquerRelance.mock.calls[0] as [string, string, number];
    expect(jusqua).toBeGreaterThan(Date.now() + 6 * 86_400_000);
  });

  describe('préparées par Claude', () => {
    it('montre le mail, sa raison et ce qu’il faut vérifier ; parti, il quitte l’Inbox', async () => {
      api.fetchBrouillonsPrepares.mockResolvedValue([
        brouillon('m1', { controles: ['Date du devis incertaine.'] }),
        brouillon('m2'),
      ]);
      await ouvrir();
      expect(screen.getByText('Sans réponse depuis trois semaines.')).toBeTruthy();
      expect(
        within(screen.getByRole('list', { name: 'À vérifier avant d’envoyer' })).getByText(
          'Date du devis incertaine.',
        ),
      ).toBeTruthy();
      expect(etats()).toEqual(['À vérifier', 'Prêt']);
      expect(corps().value).toBe('Texte de Claude pour m1');
      await envoyer();
      expect(corps().value).toBe('Texte de Claude pour m2');
      expect(api.decider).not.toHaveBeenCalled();
      await attendre(DELAI);
      expect(api.decider).toHaveBeenCalledWith('mandat-a', 'p-m1', 'ecarter');
    });

    it('« ne pas relancer » : un clic applique la suite, sans mail, et le bilan le dit', async () => {
      api.decider.mockResolvedValue({ statut: 'appliquee', resultat: { simulation: false } });
      api.fetchBrouillonsPrepares.mockResolvedValue([
        conseil('m1', { action: 'reporter', date: '2027-01-25' }),
        conseil('m2', { action: 'clore' }),
      ]);
      await ouvrir();
      expect(screen.getByText('Ne pas relancer Camille m1')).toBeTruthy();
      await attendre(1_000);
      fireEvent.click(bouton('Reporter au lundi 25 janvier'));
      await attendre(0);
      await attendre(1_000);
      expect(api.decider).toHaveBeenCalledWith('mandat-a', 'p-m1', 'valider', undefined);
      fireEvent.click(bouton('Clore la tâche'));
      await attendre(0);
      expect(etats()).toEqual(['Reporté au 25 janvier', 'Clos']);
      expect(bilan()).toBe('1 relance reportée.1 relance close sans mail.');
      expect(partis()).toEqual([]);
      expect(api.updateTache).not.toHaveBeenCalled();
    });

    it('un conseil qui n’a pas pu s’appliquer le dit et reste à l’écran', async () => {
      api.decider.mockResolvedValue({ statut: 'echec', resultat: { erreur: 'CRM fermé' } });
      api.fetchBrouillonsPrepares.mockResolvedValue([conseil('m1', { action: 'clore' })]);
      await ouvrir();
      await attendre(1_000);
      fireEvent.click(bouton('Clore la tâche'));
      await attendre(0);
      expect(screen.getByRole('alert').textContent).toContain('CRM fermé');
      expect(courante()).toContain('Camille m1');
      // La décision est prise côté serveur : la rejouer ne donnerait qu'une seconde erreur.
      expect(bouton('Clore la tâche').disabled).toBe(true);
      expect(bouton('Relancer quand même').disabled).toBe(false);
    });

    it('relancer quand même : l’OS propose son texte, et le garde', async () => {
      api.fetchBrouillonsPrepares.mockResolvedValue([conseil('m1', { action: 'clore' })]);
      await ouvrir();
      await cliquer('Relancer quand même');
      expect(bouton(/^Envoyer à /).disabled).toBe(true);
      expect(
        screen.getByText(/^Claude conseille de ne pas relancer\. Sans réponse depuis/),
      ).toBeTruthy();
      fireEvent.change(corps(), { target: { value: 'Finalement, si.' } });
      fireEvent.click(bouton(/^Camille m2/));
      fireEvent.click(bouton(/^Camille m1/));
      expect(corps().value).toBe('Finalement, si.');
      await envoyer();
      await attendre(DELAI);
      expect(partis()).toEqual(['m1@exemple.test']);
      expect(api.decider).toHaveBeenCalledWith('mandat-a', 'p-m1', 'ecarter');
    });
  });

  it('sans objet ou sans texte, rien ne part : la feuille le dit tout de suite', async () => {
    await ouvrir();
    fireEvent.change(corps(), { target: { value: '  ' } });
    await envoyer();
    expect(courante()).toContain('Camille m1');
    expect(within(feuille()).getByText('Le texte du mail est vide.')).toBeTruthy();
    fireEvent.change(corps(), { target: { value: 'Mon texte' } });
    fireEvent.change(objet(), { target: { value: '' } });
    await envoyer();
    expect(within(feuille()).getByText("L'objet du mail est vide.")).toBeTruthy();
    await attendre(60_000);
    expect(partis()).toEqual([]);
  });

  it('sans les textes de Claude, le dit au lieu d’en proposer d’autres', async () => {
    api.fetchBrouillonsPrepares.mockRejectedValueOnce(new Error('hors ligne'));
    await ouvrir();
    expect(screen.queryByRole('article')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('hors ligne');
    api.fetchBrouillonsPrepares.mockResolvedValue([brouillon('m1')]);
    fireEvent.click(bouton('Réessayer'));
    await attendre(0);
    expect(corps().value).toBe('Texte de Claude pour m1');
  });

  it('préparation en échec : « Réessayer » ; tâches déjà faites ailleurs : le dit', async () => {
    lireJour([relance('m1')]);
    api.fetchTaches.mockRejectedValueOnce(new Error('hors ligne'));
    await afficher();
    expect(screen.getByRole('alert').textContent).toContain('hors ligne');
    api.fetchTaches.mockResolvedValue({ enRetard: [], taches: [] });
    fireEvent.click(bouton('Réessayer'));
    await attendre(0);
    expect(screen.getByRole('status').textContent).toBe(
      'Plus rien à écrire ici : tout a déjà été traité.',
    );
  });
});
