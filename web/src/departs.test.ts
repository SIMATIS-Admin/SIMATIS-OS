// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Relance } from './envoiRelance.js';

const envoi = vi.hoisted(() => ({
  envoyerRelance: vi.fn(),
  cloreRelance: vi.fn(),
  decalerRelance: vi.fn(),
  rangerBrouillon: vi.fn(),
}));
vi.mock('./envoiRelance.js', () => envoi);

import {
  abandonner,
  annuler,
  confirmer,
  decaler,
  DELAI,
  departs,
  enPartance,
  feuilleRouverte,
  oublierPartis,
  oublierTout,
  programmer,
  reessayer,
  reprendreFeuille,
  retirer,
  rouvrir,
} from './departs.js';

const relance = (tache: string) => ({ espace: 'mandat-a', tacheIds: [tache] }) as Relance;
const partir = (id: string) =>
  programmer({ id, nom: `Camille ${id}`, relance: relance(id), adresse: '#/essai/page' });
const etats = () => departs().map((d) => [d.id, d.etat]);
const attendre = (ms: number) => vi.advanceTimersByTimeAsync(ms);
// Le navigateur demande confirmation quand la fermeture est retenue.
const retenue = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-01-12T09:00:00Z') });
  envoi.envoyerRelance.mockResolvedValue({ etat: 'parti', simulation: false });
  envoi.cloreRelance.mockResolvedValue({ simulation: false });
  envoi.decalerRelance.mockResolvedValue(undefined);
});
afterEach(() => {
  oublierTout();
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe('départs', () => {
  it('une liste relue oublie ce qui est parti avant elle, rien d’autre', async () => {
    partir('avant');
    await attendre(DELAI);
    const luLe = Date.now() + 1;
    await attendre(1_000);
    partir('après');
    await attendre(DELAI);
    envoi.envoyerRelance.mockResolvedValue({ etat: 'refuse', motif: 'non' });
    partir('refusé');
    await attendre(DELAI);
    partir('attend');
    oublierPartis(luLe);
    expect(etats()).toEqual([
      ['après', 'parti'],
      ['refusé', 'refuse'],
      ['attend', 'attente'],
    ]);
  });

  it('rien ne part avant trente secondes, puis un seul envoi', async () => {
    partir('a');
    expect(departs()[0]).toMatchObject({ etat: 'attente', partLe: Date.now() + DELAI });
    await attendre(DELAI - 1_000);
    expect(envoi.envoyerRelance).not.toHaveBeenCalled();
    await attendre(1_000);
    expect(envoi.envoyerRelance.mock.calls).toEqual([[relance('a')]]);
    expect(etats()).toEqual([['a', 'parti']]);
    await attendre(10 * DELAI);
    expect(envoi.envoyerRelance).toHaveBeenCalledTimes(1);
  });

  it('annulé, il ne part jamais ; trop tard dès que l’envoi a commencé', async () => {
    partir('a');
    expect(annuler('a')).toBe(true);
    await attendre(2 * DELAI);
    expect(envoi.envoyerRelance).not.toHaveBeenCalled();
    expect(departs()).toEqual([]);

    envoi.envoyerRelance.mockReturnValue(new Promise(() => {}));
    partir('b');
    await attendre(DELAI);
    expect(etats()).toEqual([['b', 'envoi']]);
    expect(annuler('b')).toBe(false);
    expect(etats()).toEqual([['b', 'envoi']]);
  });

  it('deux départs comptent chacun pour soi, et l’un ne retient pas l’autre', async () => {
    partir('a');
    await attendre(10_000);
    partir('b');
    annuler('a');
    await attendre(DELAI);
    expect(envoi.envoyerRelance.mock.calls).toEqual([[relance('b')]]);
  });

  it('le même mail ne se programme pas deux fois', async () => {
    partir('a');
    partir('a');
    await attendre(DELAI);
    partir('a');
    await attendre(DELAI);
    expect(envoi.envoyerRelance).toHaveBeenCalledTimes(1);
  });

  it('Mac endormi : au-delà de cinq minutes de retard, rien ne part', async () => {
    partir('a');
    vi.setSystemTime(Date.now() + DELAI + 6 * 60_000);
    await attendre(DELAI);
    expect(envoi.envoyerRelance).not.toHaveBeenCalled();
    expect(etats()).toEqual([['a', 'endormi']]);
    // Repris par le pilote, il repart pour trente secondes.
    partir('a');
    expect(etats()).toEqual([['a', 'attente']]);
  });

  it('le navigateur prévient tant qu’un départ attend ou part, pas après', async () => {
    expect(retenue()).toBe(false);
    partir('a');
    expect(retenue()).toBe(true);
    let finir: (x: unknown) => void = () => undefined;
    envoi.envoyerRelance.mockReturnValueOnce(new Promise((r) => (finir = r)));
    await attendre(DELAI);
    expect(etats()).toEqual([['a', 'envoi']]);
    expect(retenue()).toBe(true);
    finir({ etat: 'parti', simulation: false });
    await attendre(0);
    expect(retenue()).toBe(false);
  });

  // Fermé là, plus rien ne dirait que le mail est parti ou qu'il faut le vérifier.
  it.each(['sans_suite', 'incertain'])('%s : le navigateur prévient aussi', async (etat) => {
    envoi.envoyerRelance.mockResolvedValue({ etat, motif: 'HubSpot muet.' });
    partir('a');
    await attendre(DELAI);
    expect(retenue()).toBe(true);
    retirer('a');
    expect(retenue()).toBe(false);
  });

  it('une seule tâche en commun suffit : la même personne ne reçoit pas deux mails', () => {
    for (const tacheIds of [
      ['a', 'b'],
      ['b', 'c'],
    ])
      programmer({
        id: tacheIds.join(),
        nom: 'Camille',
        relance: { ...relance('a'), tacheIds },
        adresse: '',
      });
    expect(etats()).toEqual([['a,b', 'attente']]);
  });

  it('le même numéro de tâche dans un autre espace est une autre relance', () => {
    partir('a');
    programmer({
      id: 'ailleurs',
      nom: 'Dana',
      relance: { ...relance('a'), espace: 'mandat-b' },
      adresse: '',
    });
    expect(departs()).toHaveLength(2);
    expect([...enPartance(departs(), 0)]).toEqual(['mandat-a:a', 'mandat-b:a']);
  });

  it('la même tâche sous un autre nom : ni second départ, ni seconde ligne', async () => {
    const plus = () =>
      programmer({
        id: 'a+b',
        nom: 'Camille',
        relance: { ...relance('a'), tacheIds: ['a', 'b'] },
        adresse: '',
      });
    partir('a');
    plus();
    expect(etats()).toEqual([['a', 'attente']]);
    envoi.envoyerRelance.mockResolvedValue({ etat: 'refuse', motif: 'Non.' });
    await attendre(DELAI);
    plus();
    expect(etats()).toEqual([['a+b', 'attente']]);
  });

  it.each([
    { etat: 'refuse', motif: 'Adresse refusée.' },
    { etat: 'ferme' },
    { etat: 'incertain' },
  ])('garde la raison : %o', async (issue) => {
    envoi.envoyerRelance.mockResolvedValue(issue);
    partir('a');
    await attendre(DELAI);
    expect(departs()[0]).toMatchObject(issue);
    retirer('a');
    expect(departs()).toEqual([]);
  });

  it('parti sans sa suite : on réessaie la suite seule, jamais le mail', async () => {
    envoi.envoyerRelance.mockResolvedValue({ etat: 'sans_suite', motif: 'HubSpot muet.' });
    partir('a');
    await attendre(DELAI);
    partir('a');
    await attendre(DELAI);
    expect(etats()).toEqual([['a', 'sans_suite']]);
    envoi.cloreRelance.mockRejectedValueOnce(new Error('Toujours muet.'));
    await reessayer('a');
    expect(departs()[0]).toMatchObject({ etat: 'sans_suite', motif: 'Toujours muet.' });
    await reessayer('a');
    expect(envoi.cloreRelance).toHaveBeenLastCalledWith(relance('a'), { mailParti: true });
    expect(etats()).toEqual([['a', 'parti']]);
    expect(envoi.envoyerRelance).toHaveBeenCalledTimes(1);
  });

  it('parti sans sa suite : la tâche peut aussi se décaler', async () => {
    envoi.envoyerRelance.mockResolvedValue({ etat: 'sans_suite', motif: 'HubSpot muet.' });
    partir('a');
    await attendre(DELAI);
    await decaler('a');
    expect(envoi.decalerRelance).toHaveBeenCalledWith(relance('a'));
    expect(etats()).toEqual([['a', 'parti']]);
  });

  it('envoi incertain : dit parti par le pilote, il se règle comme un mail parti', async () => {
    const apres = vi.fn();
    envoi.envoyerRelance.mockResolvedValue({ etat: 'incertain' });
    programmer({ id: 'a', nom: 'a', relance: relance('a'), adresse: '', apres });
    await attendre(DELAI);
    expect(apres).not.toHaveBeenCalled();
    // Le texte de Claude se range même si la suite échoue : il ne doit pas revenir.
    envoi.cloreRelance.mockRejectedValueOnce(new Error('HubSpot muet.'));
    await confirmer('a');
    expect(apres).toHaveBeenCalledTimes(1);
    expect(envoi.rangerBrouillon).toHaveBeenCalledWith(relance('a'));
    expect(etats()).toEqual([['a', 'sans_suite']]);
    envoi.cloreRelance.mockResolvedValue({ simulation: true });
    await reessayer('a');
    expect(envoi.cloreRelance).toHaveBeenLastCalledWith(relance('a'), { mailParti: true });
    expect(departs()[0]).toMatchObject({ etat: 'parti', simulation: true });
    expect(apres).toHaveBeenCalledTimes(1);
  });

  it('rouvrir rend la feuille avec la raison ; trop tard pendant l’envoi', async () => {
    partir('a');
    rouvrir('a', 'Annulé.');
    expect(departs()).toEqual([]);
    expect(feuilleRouverte()).toMatchObject({ depart: { id: 'a' }, avis: 'Annulé.' });
    expect(location.hash).toBe('#/essai/page');
    // Refusé, il garde sa ligne tant que la feuille n'est pas retrouvée.
    envoi.envoyerRelance.mockResolvedValueOnce({ etat: 'refuse', motif: 'Non.' });
    partir('a');
    await attendre(DELAI);
    rouvrir('a', 'Non.');
    expect(etats()).toEqual([['a', 'refuse']]);
    reprendreFeuille();
    expect(departs()).toEqual([]);
    expect(feuilleRouverte()).toBeNull();
    // Parti, il ne se rouvre plus.
    partir('c');
    await attendre(DELAI);
    rouvrir('c');
    expect(etats()).toEqual([['c', 'parti']]);
    expect(feuilleRouverte()).toBeNull();
    // Ni celui dont seule la suite a manqué.
    envoi.envoyerRelance.mockResolvedValueOnce({ etat: 'sans_suite', motif: 'Non.' });
    partir('d');
    await attendre(DELAI);
    rouvrir('d');
    expect(feuilleRouverte()).toBeNull();
    retirer('d');
    retirer('c');
    envoi.envoyerRelance.mockClear();
    envoi.envoyerRelance.mockReturnValue(new Promise(() => {}));
    partir('b');
    await attendre(DELAI);
    rouvrir('b');
    expect(etats()).toEqual([['b', 'envoi']]);
    expect(envoi.envoyerRelance.mock.calls).toEqual([[relance('b')]]);
  });

  it('les listes cachent ce qui part, jusqu’à la lecture qui suit', async () => {
    const luLe = Date.now();
    partir('a');
    expect([...enPartance(departs(), luLe)]).toEqual(['mandat-a:a']);
    await attendre(DELAI);
    expect([...enPartance(departs(), luLe)]).toEqual(['mandat-a:a']);
    expect([...enPartance(departs(), Date.now() + 1)]).toEqual([]);
    // Parti sans sa suite, la tâche est encore ouverte : aucune relecture ne le sait.
    envoi.envoyerRelance.mockResolvedValue({ etat: 'sans_suite', motif: 'HubSpot muet.' });
    partir('c');
    await attendre(DELAI);
    expect([...enPartance(departs(), Date.now() + 1)]).toEqual(['mandat-a:c']);
    retirer('c');
    // Refusé, il redevient à faire.
    envoi.envoyerRelance.mockResolvedValue({ etat: 'refuse', motif: 'Non.' });
    partir('b');
    await attendre(DELAI);
    expect([...enPartance(departs(), Date.now() + 1)]).toEqual([]);
  });

  it('réglé à la main : ce qui attend ne part plus, un envoi commencé garde sa ligne', async () => {
    partir('attend');
    abandonner(['mandat-a:attend']);
    await attendre(DELAI);
    expect(envoi.envoyerRelance).not.toHaveBeenCalled();
    envoi.envoyerRelance.mockResolvedValue({ etat: 'sans_suite', motif: 'Non.' });
    partir('a');
    partir('b');
    await attendre(DELAI);
    abandonner(['mandat-a:a']);
    expect(etats()).toEqual([
      ['a', 'sans_suite'],
      ['b', 'sans_suite'],
    ]);
  });

  it('prévient l’écran une fois le mail parti, et seulement alors', async () => {
    const apres = vi.fn();
    const lancer = (id: string) =>
      programmer({ id, nom: id, relance: relance(id), adresse: '', apres });
    envoi.envoyerRelance.mockResolvedValueOnce({ etat: 'refuse', motif: 'Non.' });
    lancer('a');
    await attendre(DELAI);
    expect(apres).not.toHaveBeenCalled();
    lancer('b');
    await attendre(DELAI);
    expect(apres).toHaveBeenCalledTimes(1);
  });
});
