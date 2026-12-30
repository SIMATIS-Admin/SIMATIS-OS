// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DossierRdv, PropositionItem, SujetVue } from '../../../api.js';
import { EcranEssai } from './EcranEssai.js';
import { entree, revenir, serveur } from './essais.js';

const contact = { id: 'k1', nom: 'Camille Exemple' };
const preparee = (x: Partial<NonNullable<SujetVue['reponsePreparee']>> = {}) => ({
  objet: null,
  texte: 'Bonjour Camille, jeudi me va.',
  lienBrouillon: null,
  prepareeLe: '2027-01-05T08:00:00.000Z',
  ...x,
});
const aRepondre: Partial<SujetVue> = {
  type: 'mail_a_repondre',
  origine: 'linkedin',
  lien: 'https://www.linkedin.example/fil',
  reponsePreparee: preparee(),
};
const aClasser: SujetVue['tri'] = {
  decision: 'classer',
  raison: 'Information',
  echeance: null,
  doublonDe: null,
};
const pause = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));
const copier = vi.fn<(t: string) => Promise<void>>();
const ouvrirPage = vi.fn();

const ouvrir = async (x: Partial<SujetVue>, ...suite: SujetVue[]) => {
  const s = serveur([entree({ id: 'a', titre: 'Celle-ci', contact, ...x }), ...suite]);
  vi.stubGlobal('fetch', vi.fn(s.fetch));
  history.replaceState(null, '', '#/simatis/messages/entree/a');
  render(<EcranEssai />);
  await screen.findByRole('region', { name: 'Celle-ci' });
  return s;
};
const pied = () => screen.getByRole('group', { name: 'Décider' });
const bouton = (nom: string | RegExp, dans: HTMLElement = document.body) =>
  within(dans).getByRole('button', { name: nom });
const principal = () => {
  const [seul, ...autres] = pied().querySelectorAll<HTMLElement>('.primary');
  expect(autres).toEqual([]);
  return seul!;
};
const texte = (nom: string) => screen.getByLabelText<HTMLTextAreaElement>(nom);
const partie = (s: Awaited<ReturnType<typeof ouvrir>>, morceau: string) =>
  waitFor(() => {
    const [appel] = s.vers(morceau);
    expect(appel).toBeTruthy();
    return appel!.corps;
  });

describe('Inbox : ce que montre chaque nature', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-06T09:00:00Z') });
    localStorage.clear();
    copier.mockReset().mockResolvedValue(undefined);
    ouvrirPage.mockReset();
    vi.stubGlobal('open', ouvrirPage);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: copier },
    });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('mail avec brouillon : l’ouvrir, ou copier la réponse', async () => {
    await ouvrir({
      type: 'mail_a_repondre',
      origine: 'messagerie',
      reponsePreparee: preparee({ lienBrouillon: 'https://mail.exemple.example/b1' }),
    });
    expect(principal().textContent).toContain('Ouvrir le brouillon');
    expect(principal().getAttribute('href')).toBe('https://mail.exemple.example/b1');
    fireEvent.click(bouton('Copier la réponse', pied()));
    await waitFor(() => expect(copier).toHaveBeenCalledWith('Bonjour Camille, jeudi me va.'));
  });

  it('mail sans brouillon : répondre dans sa boîte, ou dire que c’est fait', async () => {
    const s = await ouvrir({
      type: 'mail_a_repondre',
      origine: 'messagerie',
      lien: 'https://mail.exemple.example/m1',
    });
    expect(principal().textContent).toContain('Répondre dans votre messagerie');
    expect(principal().getAttribute('href')).toBe('https://mail.exemple.example/m1');
    fireEvent.click(bouton('C’est déjà fait', pied()));
    expect(await partie(s, '/ranger')).toEqual({ lignes: [{ id: 'a', rangement: 'fait' }] });
  });

  it('nomme la boîte où mène le lien, jamais une autre', async () => {
    for (const [lien, nom] of [
      ['https://mail.infomaniak.com/', 'Infomaniak'],
      ['https://mail.google.com/mail/#all/1', 'Gmail'],
      ['https://mail.exemple.example/m1', 'votre messagerie'],
    ] as const) {
      const mail = { type: 'mail_a_repondre', origine: 'messagerie', lien } as const;
      await ouvrir({ ...mail, reponsePreparee: preparee() });
      expect(principal().textContent).toBe(`Copier et ouvrir ${nom}`);
      expect(document.body.textContent).toContain(`À coller dans ${nom}`);
      cleanup();
      await ouvrir(mail);
      expect(principal().textContent).toContain(`Répondre dans ${nom}`);
      cleanup();
      await ouvrir({ ...mail, reponsePreparee: preparee({ lienBrouillon: lien }) });
      expect(document.body.textContent).toContain(`Elle se corrige dans ${nom}`);
      cleanup();
    }
  });

  it('mail copié dans l’OS : la réponse se relit et part des mails', async () => {
    const mail: Partial<SujetVue> = {
      type: 'mail_a_repondre',
      origine: 'messagerie',
      lien: 'https://mail.exemple.example/m1',
      conversation: 'c1',
    };
    await ouvrir(mail);
    expect(principal().textContent).toBe('Répondre');
    expect(principal().getAttribute('href')).toBe('#/simatis/messages/mail/c1');
    expect(document.body.textContent).not.toContain('Gmail');
    cleanup();
    await ouvrir({
      ...mail,
      reponsePreparee: preparee({ lienBrouillon: 'https://mail.exemple.example/b1' }),
    });
    expect(principal().textContent).toBe('Relire et envoyer');
    expect(principal().getAttribute('href')).toBe('#/simatis/messages/mail/c1');
    // Le texte se corrige là où il part.
    expect(texte('Votre réponse').readOnly).toBe(true);
    expect(texte('Votre réponse').value).toBe('Bonjour Camille, jeudi me va.');
    expect(bouton('C’est déjà fait', pied())).toBeTruthy();
    expect(document.body.textContent).not.toContain('Gmail');
  });

  it('LinkedIn : copier et ouvrir, puis attendre la confirmation, même après un rechargement', async () => {
    const x: Partial<SujetVue> = {
      type: 'mail_a_repondre',
      origine: 'linkedin',
      lien: 'https://www.linkedin.example/fil',
      contenu: 'Le message reçu, en entier, avec sa dernière phrase.',
      reponsePreparee: preparee(),
    };
    const s = await ouvrir(x);
    expect(screen.getByText('Le message reçu, en entier, avec sa dernière phrase.')).toBeTruthy();
    fireEvent.change(texte('Votre réponse'), { target: { value: 'Réponse retouchée.' } });
    fireEvent.click(principal());
    await waitFor(() => expect(copier).toHaveBeenCalledWith('Réponse retouchée.'));
    await waitFor(() =>
      expect(ouvrirPage).toHaveBeenCalledWith(
        'https://www.linkedin.example/fil',
        '_blank',
        'noopener',
      ),
    );
    await waitFor(() =>
      expect(s.appels.some((a) => a.corps.copiee === true && a.url.includes('/corriger'))).toBe(
        true,
      ),
    );
    expect(await screen.findByText('Réponse copiée. L’avez-vous envoyée ?')).toBeTruthy();
    cleanup();
    const apres = await ouvrir({ ...x, reponseCopieeLe: '2027-01-06T08:00:00.000Z' });
    expect(screen.getByText('Réponse copiée. L’avez-vous envoyée ?')).toBeTruthy();
    fireEvent.click(bouton('Pas encore', pied()));
    await waitFor(() => expect(apres.vers('/corriger')[0]?.corps).toEqual({ copiee: false }));
    fireEvent.click(await within(pied()).findByRole('button', { name: /^Copier et ouvrir/ }));
    fireEvent.click(await within(pied()).findByRole('button', { name: 'Oui, classer' }));
    expect(await partie(apres, '/ranger')).toEqual({ lignes: [{ id: 'a', rangement: 'fait' }] });
  });

  it('ne dit pas « copiée » quand le navigateur a refusé la copie', async () => {
    copier.mockRejectedValue(new Error('non'));
    const s = await ouvrir({
      type: 'mail_a_repondre',
      origine: 'linkedin',
      lien: 'https://www.linkedin.example/fil',
      reponsePreparee: preparee(),
    });
    fireEvent.click(principal());
    expect((await within(pied()).findByRole('alert')).textContent).toContain('Copie impossible');
    expect(ouvrirPage).not.toHaveBeenCalled();
    expect(s.appels.some((a) => a.corps.copiee === true)).toBe(false);
  });

  it('partenaire : envoie la réponse, puis passe à la suivante', async () => {
    const s = await ouvrir(
      {
        type: 'mail_a_repondre',
        origine: 'partenaire',
        partage: { chemin: 'q1' },
        titre: 'Celle-ci',
        reponsePreparee: preparee({ objet: 'Re : la question' }),
      },
      entree({ id: 'b', titre: 'La suivante' }),
    );
    s.autres.set('/repondre', () => {
      s.ouvertes = s.ouvertes.filter((e) => e.id !== 'a');
      return {};
    });
    fireEvent.change(texte('Votre réponse'), { target: { value: 'Oui, c’est entendu.' } });
    expect(principal().textContent).toBe('Envoyer la réponse');
    fireEvent.click(principal());
    expect(await partie(s, '/repondre')).toEqual({
      sujet: 'Re : la question',
      corps: 'Oui, c’est entendu.',
    });
    expect(await screen.findByRole('region', { name: 'La suivante' })).toBeTruthy();
    expect(screen.getByText('Camille Exemple : réponse envoyée.')).toBeTruthy();
  });

  it('partenaire : un envoi refusé garde le texte et l’entrée ouverte', async () => {
    const s = await ouvrir({
      type: 'mail_a_repondre',
      origine: 'partenaire',
      partage: { chemin: 'q1' },
      reponsePreparee: preparee({ objet: 'Re : la question' }),
    });
    s.enPanne = true;
    fireEvent.click(principal());
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(texte('Votre réponse').value).toBe('Bonjour Camille, jeudi me va.');
    await waitFor(() => expect(principal().hasAttribute('disabled')).toBe(false));
  });

  it('livre blanc : demande confirmation avant l’envoi, et montre une simulation telle quelle', async () => {
    const s = await ouvrir({
      type: 'mail_a_repondre',
      origine: 'site',
      livreBlanc: { email: 'camille@exemple.example', nom: 'Camille Exemple' },
    });
    s.autres.set('/livre-blanc', () => ({
      simulation: true,
      message: 'Simulation : rien envoyé.',
    }));
    fireEvent.change(screen.getByLabelText('Livre blanc'), { target: { value: '2' } });
    fireEvent.click(principal());
    expect(s.vers('/livre-blanc')).toEqual([]);
    expect(pied().textContent).toContain('Envoyer le n° 2 à camille@exemple.example ?');
    fireEvent.click(bouton('Confirmer l’envoi', pied()));
    expect(await partie(s, '/livre-blanc')).toEqual({ numero: 2 });
    expect(await screen.findByText('Simulation : rien envoyé.')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Celle-ci' })).toBeTruthy();
  });

  it('proposition : la valider avec le texte corrigé, ou l’écarter', async () => {
    const proposition = {
      id: 'p1',
      type: 'email.brouillon',
      niveau: 'L1',
      statut: 'proposee',
      contenu: { objet: 'Suite', corps: 'Texte proposé', to: 'camille@exemple.example' },
      contact: null,
    } as unknown as PropositionItem;
    const s = await ouvrir({ type: 'a_valider', proposition });
    s.autres.set('/decision', () => {
      s.ouvertes = [];
      return { ...proposition, statut: 'appliquee' };
    });
    expect(screen.queryByRole('button', { name: 'Classer sans suite' })).toBeNull();
    expect(principal().textContent).toBe('Créer le brouillon');
    fireEvent.click(bouton('Modifier le texte'));
    fireEvent.change(texte('Texte du mail'), { target: { value: 'Texte corrigé' } });
    fireEvent.click(principal());
    expect(await partie(s, '/decision')).toEqual({
      decision: 'valider',
      contenu: { objet: 'Suite', corps: 'Texte corrigé', to: 'camille@exemple.example' },
    });
  });

  it('compte rendu : le range sur son rendez-vous', async () => {
    const s = await ouvrir({ type: 'compte_rendu', origine: 'agenda' });
    s.autres.set('/compte-rendu', () => {
      s.ouvertes = [];
      return {};
    });
    await waitFor(() => expect(principal().hasAttribute('disabled')).toBe(false));
    fireEvent.click(principal());
    expect((await within(pied()).findByRole('alert')).textContent).toContain('Écrivez');
    expect(s.vers('/compte-rendu')).toEqual([]);
    fireEvent.change(texte('Compte rendu'), { target: { value: 'Bon échange fictif.' } });
    fireEvent.click(principal());
    expect(await partie(s, '/compte-rendu')).toEqual({
      eventId: 'r1',
      texte: 'Bon échange fictif.',
    });
  });

  it('suite de visio : ne fait que ce qui est coché, tel que corrigé', async () => {
    const dossier: DossierRdv = {
      sessionVisioId: 'v1',
      sourceRdvEventId: 'r1',
      rdv: { eventId: 'r1', titre: 'Point fictif', debut: '2027-01-05T09:00:00.000Z' },
      rdvCertain: true,
      candidats: [],
      interlocuteurs: [
        { contactId: 'k1', nom: 'Camille Exemple', entreprise: 'Atelier fictif', principal: true },
      ],
      suite: [
        { genre: 'diagnostic', nom: 'Diagnostic fictif', coche: false, existant: null },
        { genre: 'relance', titre: 'Rappeler Camille', echeance: '2027-01-12', coche: true },
      ],
    };
    const s = await ouvrir({
      type: 'compte_rendu',
      origine: 'os',
      compteRenduPrepare: { texte: 'Texte rédigé.', prepareeLe: '2027-01-05', dossier },
    });
    s.autres.set('/compte-rendu', () => {
      s.ouvertes = [];
      return {};
    });
    expect(principal().textContent).toBe('Valider ces 2 choix');
    fireEvent.click(bouton('Modifier : Créer la tâche « Rappeler Camille »'));
    fireEvent.change(screen.getByLabelText('Tâche'), { target: { value: 'Rappeler vendredi' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /second cerveau/ }));
    expect(principal().textContent).toBe('Valider ce choix');
    fireEvent.click(principal());
    expect(await partie(s, '/compte-rendu')).toEqual({
      eventId: 'r1',
      texte: 'Texte rédigé.',
      cerveau: false,
      contactId: 'k1',
      vu: '2027-01-05',
      suite: { relance: { titre: 'Rappeler vendredi', echeance: '2027-01-12' } },
    });
  });

  it('suite d’une visio dont le compte rendu est déjà rangé : ne décide que de la suite', async () => {
    const dossier: DossierRdv = {
      sessionVisioId: 'v1',
      sourceRdvEventId: 'r1',
      rdv: { eventId: 'r1', titre: 'Point fictif', debut: '2027-01-05T09:00:00.000Z' },
      rdvCertain: true,
      candidats: [],
      interlocuteurs: [],
      suite: [{ genre: 'relance', titre: 'Rappeler Camille', echeance: '2027-01-12', coche: true }],
      range: true,
    };
    const ouvrirSuite = async () => {
      const s = await ouvrir({
        type: 'compte_rendu',
        origine: 'os',
        contact: null,
        compteRenduPrepare: { texte: 'Texte rangé.', prepareeLe: '2027-01-05', dossier },
      });
      s.autres.set('/compte-rendu', () => {
        s.ouvertes = [];
        return {};
      });
      return s;
    };
    const s = await ouvrirSuite();
    expect(screen.getByText(/Compte rendu rangé/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Changer de rendez-vous' })).toBeNull();
    fireEvent.click(principal());
    expect(await partie(s, '/compte-rendu')).toEqual({
      cerveau: true,
      contactId: null,
      vu: '2027-01-05',
      suite: { relance: { titre: 'Rappeler Camille', echeance: '2027-01-12' } },
    });
    cleanup();
    // Corrigé ici, le texte part ; tout décoché, il ne reste qu'à classer l'entrée.
    const t = await ouvrirSuite();
    fireEvent.click(screen.getByRole('checkbox', { name: /second cerveau/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Rappeler Camille/ }));
    expect(principal().textContent).toBe('Ne rien ajouter');
    fireEvent.click(bouton('Modifier le texte'));
    fireEvent.change(texte('Compte rendu'), { target: { value: 'Texte corrigé.' } });
    expect(principal().textContent).toBe('Ranger la correction');
    fireEvent.click(principal());
    expect(await partie(t, '/compte-rendu')).toEqual({
      texte: 'Texte corrigé.',
      cerveau: false,
      contactId: null,
      vu: '2027-01-05',
    });
  });

  it('suite d’une visio : un second enregistrement se voit, et complète la correction de Marc', async () => {
    const dossier: DossierRdv = {
      sessionVisioId: 'v1',
      sourceRdvEventId: 'r1',
      rdv: { eventId: 'r1', titre: 'Point fictif', debut: '2027-01-05T09:00:00.000Z' },
      rdvCertain: true,
      candidats: [],
      interlocuteurs: [],
      suite: [],
      range: true,
    };
    const prepare = { texte: 'Première.', prepareeLe: 'avant', dossier };
    const s = await ouvrir({
      type: 'compte_rendu',
      origine: 'os',
      contact: null,
      compteRenduPrepare: prepare,
    });
    s.autres.set('/compte-rendu', () => ({}));
    expect(screen.getByText('Rédigé par Claude, à relire')).toBeTruthy();
    fireEvent.click(bouton('Modifier le texte'));
    fireEvent.change(texte('Compte rendu'), { target: { value: 'Première, corrigée.' } });
    s.ouvertes = s.ouvertes.map((e) => ({
      ...e,
      compteRenduPrepare: { ...prepare, texte: 'Première.\n\nSeconde.', prepareeLe: 'apres' },
    }));
    act(revenir);
    await screen.findByText(/vient d’être complété/);
    await waitFor(() =>
      expect(texte('Compte rendu').value).toBe('Première, corrigée.\n\nSeconde.'),
    );
    fireEvent.click(principal());
    expect(await partie(s, '/compte-rendu')).toMatchObject({
      texte: 'Première, corrigée.\n\nSeconde.',
      vu: 'apres',
    });
  });

  it('un compte rendu écrit par Marc ne se dit pas de Claude', async () => {
    const dossier: DossierRdv = {
      sessionVisioId: 'v1',
      sourceRdvEventId: 'r1',
      rdv: null,
      rdvCertain: true,
      candidats: [],
      interlocuteurs: [],
      range: true,
    };
    await ouvrir({
      type: 'compte_rendu',
      origine: 'os',
      compteRenduPrepare: { texte: 'Mon texte.', prepareeLe: 'x', deMarc: true, dossier },
    });
    expect(screen.getByText('Écrit par vous')).toBeTruthy();
    expect(screen.queryByText(/Rédigé par Claude/)).toBeNull();
  });

  it('devis et diagnostic : mènent à leur écran', async () => {
    await ouvrir({ type: 'devis' });
    expect(principal().textContent).toBe('Écrire le devis');
    expect(principal().getAttribute('href')).toBe('#/simatis/devis');
    cleanup();
    await ouvrir({ type: 'diagnostic' });
    expect(principal().textContent).toBe('Ouvrir les diagnostics');
    expect(principal().getAttribute('href')).toBe('#/simatis/diagnostics');
  });

  it('réunion enregistrée : la relie, puis la laisse ouverte', async () => {
    const s = await ouvrir({
      type: 'autre',
      origine: 'wispr',
      contact: null,
      reunion: {
        critique: false,
        transcriptStocke: false,
        participants: ['Personne fictive'],
        resume: null,
        dejaRelie: true,
      },
    });
    s.autres.set('/contacts?', () => [{ id: 'k9', nom: 'Dominique Fictif', entreprise: null }]);
    s.autres.set('/entreprises?', () => []);
    s.autres.set('/reunion', () => ({}));
    expect(screen.getByText(/Personne fictive/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Avec qui était cette réunion ?'), {
      target: { value: 'dominique' },
    });
    fireEvent.click(await screen.findByRole('button', { name: /Dominique Fictif/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /transcription/ }));
    fireEvent.click(principal());
    expect(await partie(s, '/reunion')).toEqual({
      contactId: 'k9',
      entrepriseId: null,
      critique: true,
    });
    expect(screen.getByRole('region', { name: 'Celle-ci' })).toBeTruthy();
  });

  it('autre : en faire une tâche sur place', async () => {
    const s = await ouvrir({ type: 'autre' });
    expect(principal().textContent).toBe('En faire une tâche');
    fireEvent.click(principal());
    fireEvent.click(bouton('Créer la tâche'));
    expect(await partie(s, '/ranger')).toEqual({
      lignes: [{ id: 'a', rangement: 'tache', titre: 'Celle-ci', echeance: null }],
    });
  });

  it('ce que Claude propose de ranger : l’accepter, ou laisser dans la liste', async () => {
    const s = await ouvrir({
      type: 'autre',
      tri: { decision: 'classer', raison: 'Lettre d’information', echeance: null, doublonDe: null },
    });
    expect(screen.getByText(/Lettre d’information/)).toBeTruthy();
    expect(principal().textContent).toBe('Classer sans suite');
    fireEvent.click(bouton('La laisser dans la liste', pied()));
    expect(await partie(s, '/ranger')).toEqual({ lignes: [{ id: 'a', rangement: 'garder' }] });
    await waitFor(() => expect(principal().textContent).toBe('En faire une tâche'));
  });

  it('garde la réponse retouchée quand la liste se relit et quand on passe à une autre entrée', async () => {
    const s = await ouvrir(
      {
        type: 'mail_a_repondre',
        origine: 'linkedin',
        lien: 'https://www.linkedin.example/fil',
        reponsePreparee: preparee(),
      },
      entree({ id: 'b', titre: 'La suivante' }),
    );
    fireEvent.change(texte('Votre réponse'), { target: { value: 'Ma version' } });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(s.vers('/inbox?').length).toBeGreaterThan(1));
    expect(texte('Votre réponse').value).toBe('Ma version');
    fireEvent.click(bouton('Entrée suivante'));
    await screen.findByRole('region', { name: 'La suivante' });
    await waitFor(() =>
      expect(s.appels.some((a) => a.corps.brouillon === 'Ma version')).toBe(true),
    );
    fireEvent.click(bouton('Entrée précédente'));
    await screen.findByRole('region', { name: 'Celle-ci' });
    expect(texte('Votre réponse').value).toBe('Ma version');
  });

  it('montre la réponse réécrite par Claude à la place du texte retouché', async () => {
    const s = await ouvrir({
      type: 'mail_a_repondre',
      origine: 'linkedin',
      lien: 'https://www.linkedin.example/fil',
      brouillon: 'Ma version',
      reponsePreparee: preparee(),
    });
    expect(texte('Votre réponse').value).toBe('Ma version');
    s.ouvertes = s.ouvertes.map((e) => ({
      ...e,
      brouillon: null,
      reponsePreparee: preparee({ texte: 'Bref.' }),
    }));
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(texte('Votre réponse').value).toBe('Bref.'));
  });

  it('dit que le texte n’est pas gardé quand le serveur ne répond pas, et réessaie', async () => {
    const s = await ouvrir({
      type: 'mail_a_repondre',
      origine: 'linkedin',
      lien: 'https://www.linkedin.example/fil',
      reponsePreparee: preparee(),
    });
    s.enPanne = true;
    fireEvent.change(texte('Votre réponse'), { target: { value: 'Ma version' } });
    expect(await screen.findByText(/pas encore gardé/, {}, { timeout: 3000 })).toBeTruthy();
    s.enPanne = false;
    await waitFor(() => expect(s.ouvertes[0]?.brouillon).toBe('Ma version'), { timeout: 6000 });
    await waitFor(() => expect(screen.queryByText(/pas encore gardé/)).toBeNull());
  }, 12_000);

  it('ne remplace pas un texte en cours par ce que Claude propose de ranger', async () => {
    const s = await ouvrir(aRepondre, entree({ id: 'b', titre: 'La suivante' }));
    const zone = texte('Votre réponse');
    zone.focus();
    fireEvent.change(zone, { target: { value: 'Bonjour, j' } });
    s.ouvertes = s.ouvertes.map((e) => (e.id === 'a' ? { ...e, tri: aClasser } : e));
    act(revenir);
    await pause(100);
    expect(texte('Votre réponse')).toBe(zone);
    expect(document.activeElement).toBe(zone);
    // Le texte gardé, l'entrée n'est plus proposée au rangement.
    await waitFor(() => expect(s.ouvertes[0]?.brouillon).toBe('Bonjour, j'));
    fireEvent.click(screen.getByRole('link', { name: 'Retour à la liste' }));
    await screen.findByRole('link', { name: /Celle-ci/ });
    expect(screen.queryByText(/Claude propose d’en ranger/)).toBeNull();
  });

  it('⌘ Entrée n’envoie pas la réponse depuis un formulaire de l’entrée', async () => {
    const s = await ouvrir(
      { ...aRepondre, origine: 'partenaire', partage: { chemin: 'q1' } },
      entree({ id: 'b', titre: 'La suivante' }),
    );
    s.autres.set('/repondre', () => ({}));
    const valider = (champ: HTMLElement) =>
      fireEvent.keyDown(champ, { key: 'Enter', metaKey: true });
    fireEvent.click(bouton('Autres actions'));
    fireEvent.click(bouton('Corriger le titre, la nature ou le client'));
    const formulaire = screen.getByRole('group', { name: 'Corriger cette entrée' });
    const titre = within(formulaire).getByLabelText('Titre');
    fireEvent.change(titre, { target: { value: 'Nouveau titre' } });
    valider(titre);
    await screen.findByRole('region', { name: 'Nouveau titre' });
    fireEvent.click(bouton('En faire une tâche'));
    valider(screen.getByLabelText('Tâche pour Camille Exemple'));
    expect(await partie(s, '/ranger')).toMatchObject({ lignes: [{ id: 'a', rangement: 'tache' }] });
    expect(s.vers('/repondre')).toEqual([]);
  });

  it('garde le texte écrit pendant une coupure, même en changeant d’entrée', async () => {
    const s = await ouvrir(aRepondre, entree({ id: 'b', titre: 'La suivante' }));
    s.enPanne = true;
    fireEvent.change(texte('Votre réponse'), { target: { value: 'Ma version longue' } });
    fireEvent.click(bouton('Entrée suivante'));
    await screen.findByRole('region', { name: 'La suivante' });
    expect((await screen.findByRole('alert')).textContent).toContain('Camille Exemple');
    fireEvent.click(bouton('Entrée précédente'));
    await screen.findByRole('region', { name: 'Celle-ci' });
    expect(texte('Votre réponse').value).toBe('Ma version longue');
    fireEvent.click(bouton('Entrée suivante'));
    await screen.findByRole('region', { name: 'La suivante' });
    s.enPanne = false;
    await waitFor(() => expect(s.ouvertes[0]?.brouillon).toBe('Ma version longue'), {
      timeout: 9_000,
    });
  }, 15_000);

  it('n’envoie pas l’ancien texte pendant que Claude le réécrit', async () => {
    const s = await ouvrir({ ...aRepondre, origine: 'partenaire', partage: { chemin: 'q1' } });
    const demandeLe = new Date().toISOString();
    s.autres.set('/inbox/assistant', () => ({
      messages: [],
      enCours: { demandeLe, ids: ['a'], mode: 'entree' },
    }));
    expect(bouton('Envoyer la réponse').hasAttribute('disabled')).toBe(false);
    fireEvent.click(bouton('Plus court'));
    await screen.findByRole('button', { name: 'Ne plus attendre' });
    expect(bouton('Envoyer la réponse').hasAttribute('disabled')).toBe(true);
  });

  it('montre le message d’origine en entier', async () => {
    const long = `Début. ${'Une phrase de plus. '.repeat(60)}Fin du message.`;
    await ouvrir({ type: 'mail_a_repondre', origine: 'messagerie', contenu: long });
    expect(screen.getByRole('figure').textContent).toContain('Fin du message.');
  });
});
