// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DossierRdv, PropositionItem, SujetVue } from '../../../api.js';
import { EcranEssai } from './EcranEssai.js';
import { entree, serveur } from './essais.js';

const mandat = { slug: 'mandat-fictif', nom: 'Mandat fictif', couleur: '#8a5cc2' };
const ouvrir = async (x: Partial<SujetVue>, autres: [string, () => unknown][] = []) => {
  const s = serveur([entree({ id: 'a', titre: 'Celle-ci', ...x })]);
  for (const [adresse, r] of autres) s.autres.set(adresse, r);
  vi.stubGlobal('fetch', vi.fn(s.fetch));
  history.replaceState(null, '', '#/simatis/messages/entree/a');
  render(<EcranEssai />);
  await screen.findByRole('region', { name: 'Celle-ci' });
  return s;
};
type Serveur = Awaited<ReturnType<typeof ouvrir>>;
const pied = () => screen.getByRole('group', { name: 'Décider' });
const bouton = (nom: string | RegExp, dans: HTMLElement = document.body) =>
  within(dans).getByRole('button', { name: nom });
const appel = (s: Serveur, morceau: string) =>
  waitFor(() => {
    const [a] = s.vers(morceau);
    expect(a).toBeTruthy();
    return a!;
  });
const choix = (nom: string) =>
  [...screen.getByLabelText<HTMLSelectElement>(nom).options].map((o) =>
    o.text.replaceAll('\u00a0', ' '),
  );

describe('Inbox : cas particuliers', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-06T09:00:00Z') });
    localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('un lien qui n’est pas une page web n’est jamais proposé', async () => {
    await ouvrir({ type: 'mail_a_repondre', origine: 'messagerie', lien: 'javascript:alert(1)' });
    expect(pied().querySelector('a')).toBeNull();
    expect(pied().querySelector('.primary')?.textContent).toBe('C’est déjà fait');
  });

  it('l’entrée d’un mandat se lit et s’écrit dans l’espace de ce mandat', async () => {
    const s = await ouvrir({ jamaisOuverte: true, instance: mandat });
    expect((await appel(s, '/corriger')).url).toBe('/api/i/mandat-fictif/sujets/a/corriger');
  });

  it('change une entrée d’espace, avec le droit de le faire et pas sans', async () => {
    const espaces = [
      { slug: 'simatis', nom: 'SIMATIS', type: 'propre', statut: 'active' },
      { slug: 'mandat-fictif', nom: 'Mandat fictif', type: 'mandat', statut: 'active' },
    ];
    await ouvrir({ instance: mandat }, [
      ['/droit', () => ({ autorise: true })],
      ['/api/instances', () => espaces],
    ]);
    fireEvent.click(await screen.findByRole('button', { name: 'Mandat fictif' }));
    expect(await screen.findByRole('menuitem', { name: 'SIMATIS' })).toBeTruthy();
    cleanup();
    const s = await ouvrir({ instance: mandat }, [['/droit', () => ({ autorise: false })]]);
    await appel(s, '/droit');
    expect(screen.queryByRole('button', { name: 'Mandat fictif' })).toBeNull();
  });

  it('réponse à une campagne : dit laquelle, et la rédige dans la Prospection', async () => {
    const campagne = { theme: 'Test fictif', touche: 2, etat: 'envoye' };
    const mail = { type: 'mail_a_repondre', origine: 'messagerie' } as const;
    const s = await ouvrir(mail, [
      ['/rediger', () => ({ campagneId: 'c42' })],
      ['/prospection/reponses/', () => ({ reponse: campagne })],
    ]);
    expect(
      await screen.findByText('Réponse à votre campagne « Test fictif », message 2.'),
    ).toBeTruthy();
    s.enPanne = true;
    fireEvent.click(bouton('Rédiger la réponse', pied()));
    expect(await within(pied()).findByRole('alert')).toBeTruthy();
    s.enPanne = false;
    fireEvent.click(bouton('Rédiger la réponse', pied()));
    await waitFor(() => expect(location.hash).toBe('#/simatis/prospection/ouvrir/c42'));
  });

  it('partenaire : une simulation se dit, et l’entrée reste à décider', async () => {
    await ouvrir(
      {
        type: 'mail_a_repondre',
        origine: 'partenaire',
        partage: { chemin: 'q1' },
        reponsePreparee: { objet: 'Re', texte: 'Oui.', lienBrouillon: null, prepareeLe: '' },
      },
      [['/repondre', () => ({ simulation: true, message: 'Simulation : rien déposé.' })]],
    );
    fireEvent.click(bouton('Envoyer la réponse', pied()));
    expect(await screen.findByText(/Simulation : rien déposé\./)).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Celle-ci' })).toBeTruthy();
  });

  describe('compte rendu', () => {
    const rdv = (id: string, x: object = {}) => ({
      eventId: id,
      titre: `Point ${id}`,
      debut: '2027-01-05T09:00:00.000Z',
      compteRendu: false,
      propose: false,
      ...x,
    });

    it('sans rien de préparé, part du résumé de la réunion et le dit', async () => {
      await ouvrir({
        type: 'compte_rendu',
        reunion: {
          critique: false,
          transcriptStocke: false,
          participants: [],
          resume: 'Résumé fictif de la réunion.',
          dejaRelie: true,
        },
      });
      expect(screen.getByLabelText<HTMLTextAreaElement>('Compte rendu').value).toBe(
        'Résumé fictif de la réunion.',
      );
      expect(screen.getByText('Résumé repris de Wispr Flow')).toBeTruthy();
    });

    it('prévient quand le rendez-vous en a déjà un, et laisse dire que c’est fait', async () => {
      const s = await ouvrir({ type: 'compte_rendu' }, [
        ['/rendez-vous', () => [rdv('r1', { compteRendu: true, propose: true })]],
      ]);
      expect(await screen.findByText(/a déjà un compte rendu/)).toBeTruthy();
      fireEvent.click(bouton('C’est déjà fait', pied()));
      expect((await appel(s, '/ranger')).corps).toEqual({
        lignes: [{ id: 'a', rangement: 'fait' }],
      });
    });

    const dossier = (x: Partial<DossierRdv>): Partial<SujetVue> => ({
      type: 'compte_rendu',
      origine: 'os',
      compteRenduPrepare: {
        texte: 'Texte rédigé.',
        prepareeLe: '2027-01-05',
        dossier: {
          sessionVisioId: 'v1',
          sourceRdvEventId: 'r0',
          rdv: null,
          rdvCertain: false,
          candidats: [],
          interlocuteurs: [],
          ...x,
        },
      },
    });
    const range = (s: Serveur) => {
      fireEvent.click(pied().querySelector('.primary')!);
      return appel(s, '/compte-rendu').then((a) => a.corps);
    };

    it('rendez-vous incertain : les propose, sans en choisir un à la place du pilote', async () => {
      const s = await ouvrir(dossier({ candidats: [rdv('r1'), rdv('r2')] }));
      expect(screen.getByLabelText<HTMLSelectElement>('Rendez-vous').value).toBe('');
      expect(choix('Rendez-vous')).toEqual([
        expect.stringMatching(/^Point r1, /),
        expect.stringMatching(/^Point r2, /),
        'Un rendez-vous absent de l’agenda',
      ]);
      fireEvent.change(screen.getByLabelText('Rendez-vous'), { target: { value: 'r2' } });
      expect(await range(s)).toMatchObject({ eventId: 'r2' });
    });

    it('rendez-vous certain : se change contre un autre de l’agenda', async () => {
      const s = await ouvrir(dossier({ rdv: rdv('r1'), rdvCertain: true }), [
        ['/rendez-vous', () => [rdv('r3')]],
      ]);
      fireEvent.click(bouton('Changer de rendez-vous'));
      await waitFor(() =>
        expect(choix('Rendez-vous')).toEqual([
          expect.stringMatching(/^Point r1, /),
          expect.stringMatching(/^Point r3, /),
          'Un rendez-vous absent de l’agenda',
        ]),
      );
      fireEvent.change(screen.getByLabelText('Rendez-vous'), { target: { value: 'r3' } });
      expect(await range(s)).toMatchObject({ eventId: 'r3' });
    });

    it('plusieurs personnes : la principale d’office, une autre ou personne au choix', async () => {
      const s = await ouvrir(
        dossier({
          interlocuteurs: [
            { contactId: 'k1', nom: 'Dominique', entreprise: null, principal: false },
            { contactId: 'k2', nom: 'Camille', entreprise: 'Atelier fictif', principal: true },
          ],
        }),
      );
      const qui = screen.getByLabelText<HTMLSelectElement>('Interlocuteur');
      expect(qui.value).toBe('k2');
      expect(choix('Interlocuteur')).toEqual(['Dominique', 'Camille, Atelier fictif', 'Personne']);
      fireEvent.change(qui, { target: { value: '' } });
      expect(await range(s)).toMatchObject({ contactId: null });
    });

    it('ce qui existe déjà se dit, sans case à cocher', async () => {
      const s = await ouvrir(
        dossier({
          suite: [
            {
              genre: 'diagnostic',
              nom: 'Diagnostic fictif',
              coche: true,
              existant: { id: 'd1', nom: 'Diagnostic de 2026' },
            },
            {
              genre: 'rdv',
              titre: 'Point suivant',
              debut: '2027-01-14T09:00:00.000Z',
              coche: true,
              dejaAgenda: rdv('r9'),
            },
          ],
        }),
      );
      expect(screen.getByText('Diagnostic déjà créé : Diagnostic de 2026')).toBeTruthy();
      expect(screen.getByText(/^Prochain rendez-vous déjà dans l’agenda : Point r9/)).toBeTruthy();
      expect(screen.getAllByRole('checkbox')).toHaveLength(1);
      expect(await range(s)).not.toHaveProperty('suite');
    });
  });

  describe('proposition', () => {
    const proposer = (
      type: string,
      contenu: Record<string, unknown>,
      x: Partial<PropositionItem> = {},
    ) =>
      ouvrir(
        {
          type: 'a_valider',
          proposition: {
            id: 'p1',
            auteur: 'agent',
            statut: 'proposee',
            niveau: 'L2',
            decidePar: null,
            resultat: null,
            createdAt: '2027-01-05T08:00:00.000Z',
            action: null,
            contact: null,
            type,
            contenu,
            ...x,
          },
        },
        [['/decision', () => ({ statut: 'appliquee', resultat: null })]],
      );
    const decide = (s: Serveur) => appel(s, '/decision').then((a) => a.corps.decision);
    const page = () =>
      screen.getByRole('region', { name: 'Celle-ci' }).textContent.replaceAll('\u00a0', ' ');

    it('rendez-vous : avec qui, quand, combien de temps et où', async () => {
      const s = await proposer(
        'rdv.creer',
        { debut: '2027-01-14T09:00:00.000Z', dureeMinutes: 30, lieu: 'Visio' },
        { contact: { id: 'k1', nom: 'Camille Exemple', entreprise: 'Atelier fictif' } },
      );
      expect(page()).toContain('Camille Exemple, Atelier fictif');
      expect(page()).toMatch(/Jeudi 14 janvier/);
      expect(page()).toContain('30 min');
      expect(page()).toContain('Visio');
      expect(page()).toContain('Il s’ajoute à votre agenda. Personne n’est prévenu.');
      fireEvent.click(bouton('Créer le rendez-vous', pied()));
      expect(await decide(s)).toBe('valider');
    });

    it('réservation suspecte du site : pourquoi elle l’est, et ce que « confirmer » fait', async () => {
      const s = await proposer('reservation.confirmer', {
        nom: 'Jeanne Fictive',
        entreprise: 'Atelier fictif',
        email: 'jeanne@atelier.example',
        telephone: null,
        debut: '2027-01-14T09:00:00.000Z',
        message: 'Voir ce lien',
        raisons: ['lien dans le message'],
      });
      for (const t of ['Jeanne Fictive, Atelier fictif', 'jeanne@atelier.example', 'Voir ce lien'])
        expect(page()).toContain(t);
      expect(page()).toContain('Lien dans le message');
      expect(page()).toMatch(/Jeudi 14 janvier/);
      expect(page()).not.toContain('Téléphone');
      expect(page()).toContain('l’invitation part avec le lien de la visio');
      // Prise entre-temps : le rendez-vous n'existe pas, l'écran ne dit pas « validée ».
      s.autres.set('/decision', () => ({ statut: 'appliquee', resultat: { suite: 'prise' } }));
      fireEvent.click(bouton('Confirmer le rendez-vous', pied()));
      expect((await screen.findByRole('alert')).textContent).toContain('n’est plus libre');
      expect(await decide(s)).toBe('valider');
    });

    it('message pour un partenaire : à qui, le sujet et le texte', async () => {
      const s = await proposer('partenaire.message', {
        partenaire: 'OS partenaire fictif',
        sujet: 'Atelier fictif',
        texte: 'Le compte rendu fictif est prêt.',
      });
      for (const t of [
        'OS partenaire fictif',
        'Atelier fictif',
        'Le compte rendu fictif est prêt.',
      ])
        expect(page()).toContain(t);
      fireEvent.click(bouton('Envoyer au partenaire', pied()));
      expect(await decide(s)).toBe('valider');
    });

    it('mission reçue d’un partenaire : l’accepter, ou la refuser', async () => {
      const s = await proposer('partenaire.mission_recue', {
        partenaire: 'OS partenaire fictif',
        consigne: 'Préparer un atelier fictif',
      });
      expect(page()).toContain('Préparer un atelier fictif');
      expect(bouton('Accepter la mission', pied())).toBeTruthy();
      fireEvent.click(bouton('Refuser', pied()));
      expect(await decide(s)).toBe('ecarter');
    });

    it('fiche supprimée chez le partenaire : rien ne disparaît ici sans l’accord du pilote', async () => {
      const s = await proposer('partenaire.suppression', { objet: 'affaire' });
      expect(bouton('Garder ici', pied())).toBeTruthy();
      expect(s.vers('/decision')).toEqual([]);
      fireEvent.click(bouton('Supprimer ici aussi', pied()));
      expect(await decide(s)).toBe('valider');
    });

    it('une note pour le second cerveau se lit mise en forme, et son bouton dit où elle va', async () => {
      await proposer('note.second_cerveau', { titre: 'Note', texte: '## Décisions\n- Un point' });
      expect(screen.getByRole('heading', { name: 'Décisions' })).toBeTruthy();
      expect(bouton('Ajouter au second cerveau', pied())).toBeTruthy();
    });

    it('validée mais pas appliquée : l’erreur se dit et l’entrée reste', async () => {
      const s = await proposer('rdv.creer', { debut: '2027-01-14T09:00:00.000Z' });
      s.autres.set('/decision', () => ({
        statut: 'echec',
        resultat: { erreur: 'L’agenda fictif ne répond pas.' },
      }));
      fireEvent.click(bouton('Créer le rendez-vous', pied()));
      expect((await screen.findByRole('alert')).textContent).toContain(
        'L’agenda fictif ne répond pas.',
      );
    });
  });
});
