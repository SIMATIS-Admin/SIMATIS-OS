// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Fiche } from './Fiche.js';

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
// Present (null or a mandate) only for a deal of the own activity.
let mandat: { slug: string; nom: string } | null | undefined;
let droitTransfert = false;
let notesAutis: unknown[] = [];
let mailsFiche: { mails: unknown[]; adresses: number; message?: string } = {
  mails: [],
  adresses: 0,
};

const affaire = () => ({
  kind: 'affaire',
  fiche: {
    id: 'o1',
    titre: 'Structuration commerciale',
    montant: 14000,
    echeance: '2026-11-15',
    etape: 'qualifiedtobuy',
    clos: null,
    origine: 'hubspot',
    origineCommerciale: 'Réseau professionnel',
    qualification: null,
  },
  liens: {
    entreprise: { id: 'e1', nom: 'Fonderie Vallière' },
    contact: { id: 'c1', nom: 'Agathe Vallière' },
  },
  rendezVous: [],
  aVenir: [
    {
      id: 't1',
      titre: 'Relancer Agathe',
      type: 'appel',
      canal: 'appel',
      echeance: '2026-10-16T08:00:00.000Z',
      fait: false,
      origine: 'hubspot',
      avecHeure: false,
      dureeMinutes: null,
      occupe: false,
      notes: null,
      contact: null,
      opportunite: null,
    },
  ],
  historique: [
    {
      id: 'n1',
      type: 'note',
      titre: null,
      texte: 'Budget validé',
      at: '2026-10-03T14:00:00.000Z',
      origine: 'hubspot',
    },
    {
      id: 'a1',
      type: 'appel',
      titre: 'Appel découverte',
      texte: null,
      at: '2026-09-28T09:00:00.000Z',
      origine: 'hubspot',
    },
    {
      id: 'etape-q',
      type: 'etape',
      titre: 'Qualifié',
      texte: null,
      at: '2026-10-01T08:00:00.000Z',
      origine: 'hubspot',
    },
  ],
  etapes: [
    { id: 'cible', label: 'Cible', probabilite: 5, jours: 2 },
    { id: 'lead', label: 'Lead identifié', probabilite: 10, jours: 9 },
    { id: 'qualifiedtobuy', label: 'Qualifié', probabilite: 40, jours: 13 },
    { id: 'presentationscheduled', label: 'Proposition', probabilite: 60, jours: null },
  ],
  ecrit: true,
});

let avecSeparation = false;
let historique: unknown[] = [];
const contact = () => ({
  kind: 'contact',
  fiche: {
    id: 'c1',
    nom: avecSeparation ? 'Marie Agathe Vallière' : 'Agathe Vallière',
    ...(avecSeparation ? { prenom: 'Marie Agathe', nomFamille: 'Vallière' } : {}),
    email: 'a@fonderie.example',
    emails: [
      { email: 'a@fonderie.example', principal: true },
      { email: 'agathe@perso.example', principal: false },
    ],
    origine: 'os',
  },
  diagnostics: [{ id: 'd1', nom: 'Fonderie Vallière', etape: 3, statut: null, date: null }],
  ateliers: [{ id: 'a1', titre: 'Atelier de lancement', etape: 4, date: '2026-10-27' }],
  liens: {
    entreprise: { id: 'e1', nom: 'Fonderie Vallière' },
    affaires: [{ id: 'o1', titre: 'Structuration', etape: 'q', clos: null, montant: 14000 }],
  },
  aVenir: [],
  rendezVous: [
    { id: 'evt-9', titre: 'Réunion fictive', debut: '2026-10-12T12:00:00.000Z', compteRendu: true },
  ],
  historique,
  ecrit: true,
});

let devisFiche: unknown[] = [];
let etapeAffaire: string | null = null;

function fakeFetch(url: string, init?: { method?: string; body?: string }) {
  const method = init?.method ?? 'GET';
  calls.push({ url, method, body: init?.body ? (JSON.parse(init.body) as unknown) : undefined });
  const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
  if (url.includes('/api/autis/')) return json(notesAutis);
  if (url.includes('/recherche'))
    return json({
      affaires: [],
      personnes: [{ id: 'c2', nom: 'Agathe Vallière (doublon)', entreprise: null }],
      organisations: [],
    });
  if (url.endsWith('/devis')) return json(devisFiche);
  if (url.includes('/agenda/depart'))
    return json({
      invites: [{ adresse: 'a@fonderie.example', nom: 'Agathe Vallière' }],
      confirme: null,
      reponse: null,
    });
  if (url.includes('/agenda/invites')) return json({ hote: 'Simatis', gens: [], themes: [] });
  if (url.includes('/agenda?')) return Promise.resolve(new Response('{}', { status: 502 }));
  if (url.includes('/prospection/signatures')) return json([]);
  if (url.endsWith('/transfert/droit')) return json({ autorise: droitTransfert });
  if (url.endsWith('/mails')) return json(mailsFiche);
  if (url.includes('/emails')) return json({ emails: [] });
  if (url.includes('/fiches/contact/')) return json(contact());
  if (url.endsWith('/mandat') || url.endsWith('/mandat/lier'))
    return json({ slug: 'beta', nom: 'Beta', type: 'mandat', phase: 'closing' });
  if (url === '/api/instances')
    return json([
      { slug: 'simatis', nom: 'SIMATIS', type: 'propre', phase: null },
      { slug: 'beta', nom: 'Beta', type: 'mandat', phase: 'en_cours' },
      { slug: 'demo', nom: 'Démo', type: 'prospect', phase: null },
    ]);
  if (url.includes('/fiches/affaire/') && mandat !== undefined)
    return json({ ...affaire(), mandat });
  if (url.includes('/opportunites/')) return json({ opportunite: {}, simulation: false });
  if (url.includes('/preferences')) return json({ favoris: [], options: { ensuite: true } });
  if (etapeAffaire) {
    const a = affaire();
    return json({ ...a, fiche: { ...a.fiche, etape: etapeAffaire } });
  }
  return json(affaire());
}

const patch = (fin: string) => calls.find((c) => c.method === 'PATCH' && c.url.endsWith(fin));

describe('Fiche page : pastille d’instance', () => {
  beforeEach(() => {
    calls = [];
    mandat = undefined;
    avecSeparation = false;
    droitTransfert = false;
    mailsFiche = { mails: [], adresses: 0 };
    vi.stubGlobal('fetch', vi.fn(fakeFetch));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('montre la pastille au super-administrateur dans l’instance propre', async () => {
    droitTransfert = true;
    render(<Fiche slug="simatis" kind="affaire" id="o1" />);
    expect(await screen.findByRole('button', { name: 'SIMATIS' })).toBeTruthy();
  });

  it('ne la montre pas sans le droit de transférer', async () => {
    render(<Fiche slug="simatis" kind="affaire" id="o1" />);
    await screen.findAllByText('Structuration commerciale');
    expect(screen.queryByRole('button', { name: 'SIMATIS' })).toBeNull();
  });
});

describe('Fiche page', () => {
  beforeEach(() => {
    calls = [];
    mandat = undefined;
    avecSeparation = false;
    droitTransfert = false;
    mailsFiche = { mails: [], adresses: 0 };
    vi.stubGlobal('fetch', vi.fn(fakeFetch));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('mène aux notes Autis rattachées, et n’affiche rien quand il n’y en a pas', async () => {
    notesAutis = [
      { id: 'n-1', titre: 'Jardin partagé', creeLe: '2026-12-01T10:00:00Z', synthese: true },
      { id: 'n-2', titre: '', creeLe: '2026-11-20T10:00:00Z', synthese: false },
    ];
    const vue = render(<Fiche slug="simatis" kind="contact" id="c1" />);
    const note = await screen.findByRole('link', { name: 'Jardin partagé' });
    expect(note.getAttribute('href')).toBe('/autis/?note=n-1');
    expect(screen.getByRole('link', { name: 'Sans titre' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Notes Autis (2)' })).toBeTruthy();
    expect(calls.some((x) => x.url.endsWith('/api/autis/fiches/contact/c1/notes'))).toBe(true);
    vue.unmount();
    notesAutis = [];
    render(<Fiche slug="simatis" kind="contact" id="c1" />);
    await screen.findByRole('heading', { name: 'Agathe Vallière' });
    expect(screen.queryByRole('heading', { name: /Notes Autis/ })).toBeNull();
  });

  it('invite en visio depuis la fiche d’une personne, pas depuis une affaire', async () => {
    const vue = render(<Fiche slug="simatis" kind="contact" id="c1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Visio' }));
    const fenetre = await screen.findByRole('dialog', { name: 'Nouvelle visio' });
    expect(within(fenetre).getByText('à a@fonderie.example')).toBeTruthy();
    expect(calls.some((x) => x.url.endsWith('/agenda/depart?contact=c1'))).toBe(true);
    vue.unmount();
    render(<Fiche slug="simatis" kind="affaire" id="o1" />);
    await screen.findAllByText('Structuration commerciale');
    expect(screen.queryByRole('button', { name: 'Visio' })).toBeNull();
  });

  it('shows a deal with its stage bar, days per stage, links and history', async () => {
    render(<Fiche slug="simatis" kind="affaire" id="o1" />);
    expect(await screen.findByRole('heading', { name: 'Structuration commerciale' })).toBeTruthy();
    expect(calls[0]?.url).toBe('/api/i/simatis/fiches/affaire/o1');
    expect(screen.getByText('2 j')).toBeTruthy();
    expect(screen.getByText('9 j')).toBeTruthy();
    expect(screen.getByText('13 j')).toBeTruthy();
    for (const a of screen.getAllByRole('link', { name: 'Fonderie Vallière' })) {
      expect(a.getAttribute('href')).toBe('#/simatis/fiche/entreprise/e1');
    }
    expect(screen.getByText('Relancer Agathe')).toBeTruthy();
    expect(screen.getByText('Budget validé')).toBeTruthy();
  });

  it('shows « + Ajouter » on the people and deals cards, even empty', async () => {
    render(<Fiche slug="simatis" kind="contact" id="c1" />);
    expect(await screen.findByRole('heading', { name: 'Agathe Vallière' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Organisations (1)' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Affaires (1)' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: '+ Ajouter' })).toHaveLength(2);
  });

  it('lists every person and organisation of a deal', async () => {
    render(<Fiche slug="simatis" kind="affaire" id="o1" />);
    expect(await screen.findByRole('heading', { name: 'Contacts (1)' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Organisations (1)' })).toBeTruthy();
  });

  it('creates the mandate of a deal of the own activity in two clicks', async () => {
    mandat = null;
    render(<Fiche slug="simatis" kind="affaire" id="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Créer le mandat' }));
    expect(calls.some((c) => c.url.endsWith('/mandat'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer la création' }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        url: '/api/i/simatis/opportunites/o1/mandat',
        method: 'POST',
        body: { crm: 'hubspot' },
      }),
    );
  });

  it('links the deal to an existing mandate, demos excluded', async () => {
    mandat = null;
    render(<Fiche slug="simatis" kind="affaire" id="o1" />);
    const choix = await screen.findByLabelText('Mandat existant');
    expect(within(choix).queryByText('Démo')).toBeNull();
    fireEvent.change(choix, { target: { value: 'beta' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lier à un mandat existant' }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        url: '/api/i/simatis/opportunites/o1/mandat/lier',
        method: 'POST',
        body: { slug: 'beta' },
      }),
    );
  });

  it('shows the linked mandate instead of the buttons', async () => {
    mandat = { slug: 'beta', nom: 'Beta' };
    render(<Fiche slug="simatis" kind="affaire" id="o1" />);
    const lienMandat = await screen.findByRole('link', { name: 'Beta' });
    expect(lienMandat.getAttribute('href')).toBe('#/beta/cockpit');
    expect(screen.queryByRole('button', { name: 'Créer le mandat' })).toBeNull();
  });

  it('offers no mandate panel outside the own activity or on a contact', async () => {
    render(<Fiche slug="helioval" kind="affaire" id="o1" />);
    await screen.findByRole('heading', { name: 'Structuration commerciale' });
    expect(screen.queryByRole('button', { name: 'Créer le mandat' })).toBeNull();
    cleanup();
    mandat = null;
    render(<Fiche slug="simatis" kind="contact" id="c1" />);
    await screen.findByRole('heading', { name: 'Agathe Vallière' });
    expect(screen.queryByRole('button', { name: 'Créer le mandat' })).toBeNull();
  });

  it('moves the deal to a stage from the bar', async () => {
    render(<Fiche slug="simatis" kind="affaire" id="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: "Passer à l'étape Proposition" }));
    await waitFor(() => expect(patch('/opportunites/o1')).toBeTruthy());
    expect(patch('/opportunites/o1')?.body).toEqual({ etape: 'presentationscheduled' });
  });

  it('edits a field in place with the pencil, Enter saves', async () => {
    render(<Fiche slug="simatis" kind="affaire" id="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier Valeur' }));
    const champ = screen.getByLabelText('Valeur');
    fireEvent.change(champ, { target: { value: '18000' } });
    fireEvent.keyDown(champ, { key: 'Enter' });
    await waitFor(() => expect(patch('/fiches/affaire/o1')).toBeTruthy());
    expect(patch('/fiches/affaire/o1')?.body).toEqual({ montant: 18000 });
  });

  it('shows the Pipeline universe and edits the commercial origin', async () => {
    render(<Fiche slug="simatis" kind="affaire" id="o1" />);
    expect(await screen.findByText('Pipeline')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Modifier Origine commerciale' }));
    const champ = screen.getByLabelText('Origine commerciale');
    fireEvent.change(champ, { target: { value: 'Salon fictif' } });
    fireEvent.keyDown(champ, { key: 'Enter' });
    await waitFor(() => expect(patch('/fiches/affaire/o1')).toBeTruthy());
    expect(patch('/fiches/affaire/o1')?.body).toEqual({ origineCommerciale: 'Salon fictif' });
  });

  it('shows the stage probability, and sets then clears a manual one', async () => {
    render(<Fiche slug="simatis" kind="affaire" id="o1" />);
    expect(await screen.findByText('40 % (standard de l’étape)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Modifier Probabilité' }));
    const champ = screen.getByLabelText('Probabilité');
    fireEvent.change(champ, { target: { value: '85' } });
    fireEvent.keyDown(champ, { key: 'Enter' });
    await waitFor(() => expect(patch('/fiches/affaire/o1')).toBeTruthy());
    expect(patch('/fiches/affaire/o1')?.body).toEqual({ probabiliteManuelle: 85 });
  });

  it('adds a note, also in HubSpot by default for a HubSpot record', async () => {
    render(<Fiche slug="simatis" kind="affaire" id="o1" />);
    fireEvent.change(await screen.findByLabelText('Note'), { target: { value: 'Devis envoyé' } });
    expect(screen.getByLabelText<HTMLInputElement>('Aussi dans HubSpot').checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la note' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/notes'))).toBe(true));
    expect(calls.find((c) => c.url.endsWith('/notes'))?.body).toEqual({
      corps: 'Devis envoyé',
      hubspot: true,
    });
  });

  it('edits a note of the history and sends the new text', async () => {
    render(<Fiche slug="simatis" kind="affaire" id="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier la note' }));
    const champ = screen.getByLabelText<HTMLTextAreaElement>('Modifier la note');
    expect(champ.value).toBe('Budget validé');
    fireEvent.change(champ, { target: { value: 'Budget validé en comité' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(patch('/fiches/affaire/o1/notes/n1')).toBeTruthy());
    expect(patch('/fiches/affaire/o1/notes/n1')?.body).toEqual({
      corps: 'Budget validé en comité',
    });
  });

  it('asks the reason before marking the deal lost', async () => {
    render(<Fiche slug="simatis" kind="affaire" id="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Perdue' }));
    const modal = await screen.findByRole('dialog');
    fireEvent.change(within(modal).getByLabelText('Motif'), {
      target: { value: 'Projet abandonné' },
    });
    fireEvent.click(within(modal).getByText('Clôturer'));
    await waitFor(() => expect(patch('/opportunites/o1')).toBeTruthy());
    expect(patch('/opportunites/o1')?.body).toEqual({ clos: 'perdu', motif: 'Projet abandonné' });
  });

  it('filters the history by kind', async () => {
    render(<Fiche slug="simatis" kind="affaire" id="o1" />);
    await screen.findByText('Budget validé');
    fireEvent.click(screen.getByRole('button', { name: 'Appels' }));
    expect(screen.queryByText('Budget validé')).toBeNull();
    expect(screen.getByText('Appel découverte')).toBeTruthy();
  });

  it('contact : sans séparation, le crayon propose un découpage à corriger et envoie les deux champs', async () => {
    render(<Fiche slug="simatis" kind="contact" id="c1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier le nom' }));
    expect(screen.getByLabelText<HTMLInputElement>('Prénom').value).toBe('Agathe');
    expect(screen.getByLabelText<HTMLInputElement>('Nom de famille').value).toBe('Vallière');
    fireEvent.change(screen.getByLabelText('Nom de famille'), {
      target: { value: 'Vallière-Roux' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le nom' }));
    await waitFor(() => expect(patch('/fiches/contact/c1')).toBeTruthy());
    expect(patch('/fiches/contact/c1')?.body).toEqual({
      prenom: 'Agathe',
      nomFamille: 'Vallière-Roux',
    });
  });

  it('contact : séparé, le crayon reprend le prénom et le nom de famille tels quels, et rien ne part sans changement', async () => {
    avecSeparation = true;
    render(<Fiche slug="simatis" kind="contact" id="c1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier le nom' }));
    expect(screen.getByLabelText<HTMLInputElement>('Prénom').value).toBe('Marie Agathe');
    expect(screen.getByLabelText<HTMLInputElement>('Nom de famille').value).toBe('Vallière');
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le nom' }));
    expect(patch('/fiches/contact/c1')).toBeUndefined();
    expect(screen.queryByLabelText('Prénom')).toBeNull();
  });

  it('contact : le nom ne s’enregistre pas vide', async () => {
    render(<Fiche slug="simatis" kind="contact" id="c1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier le nom' }));
    fireEvent.change(screen.getByLabelText('Prénom'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Nom de famille'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le nom' }));
    expect(patch('/fiches/contact/c1')).toBeUndefined();
  });

  it('contact : liste les adresses, en ajoute, en retire et change la principale', async () => {
    render(<Fiche slug="simatis" kind="contact" id="c1" />);
    expect(await screen.findByText('agathe@perso.example')).toBeTruthy();
    expect(screen.getByText('Principale')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Nouvelle adresse email'), {
      target: { value: 'nouvelle@exemple.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une adresse email' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/c1/emails'))?.body).toEqual({
        email: 'nouvelle@exemple.test',
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Rendre principale' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.method === 'PUT' && c.url.endsWith('/emails/principal'))?.body,
      ).toEqual({
        email: 'agathe@perso.example',
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Retirer agathe@perso.example' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.method === 'DELETE' && c.url.endsWith('/c1/emails'))?.body,
      ).toEqual({
        email: 'agathe@perso.example',
      }),
    );
  });

  it('contact : montre ses diagnostics, chacun ouvrant le projet', async () => {
    render(<Fiche slug="simatis" kind="contact" id="c1" />);
    expect(await screen.findByRole('heading', { name: 'Diagnostics (1)' })).toBeTruthy();
    const liens = screen.getAllByRole('link', { name: 'Fonderie Vallière' });
    expect(liens.some((l) => l.getAttribute('href') === '#/simatis/diagnostics/ouvrir/d1')).toBe(
      true,
    );
  });

  it('contact : montre les ateliers de son entreprise, chacun ouvrant l’atelier', async () => {
    render(<Fiche slug="simatis" kind="contact" id="c1" />);
    expect(await screen.findByRole('heading', { name: 'Ateliers stratégiques (1)' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Atelier de lancement' }).getAttribute('href')).toBe(
      '#/simatis/atelier/ouvrir/a1',
    );
  });

  it('affaire : pas de bloc Ateliers stratégiques', async () => {
    render(<Fiche slug="simatis" kind="affaire" id="o1" />);
    await screen.findAllByText('Structuration commerciale');
    expect(screen.queryByRole('heading', { name: /^Ateliers stratégiques/ })).toBeNull();
  });

  it('affaire : pas de bloc Diagnostics', async () => {
    render(<Fiche slug="simatis" kind="affaire" id="o1" />);
    await screen.findAllByText('Structuration commerciale');
    expect(screen.queryByRole('heading', { name: /^Diagnostics/ })).toBeNull();
  });

  it('shows a contact with its company and deals as links', async () => {
    render(<Fiche slug="simatis" kind="contact" id="c1" />);
    expect(await screen.findByRole('heading', { name: 'Agathe Vallière' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Structuration' }).getAttribute('href')).toBe(
      '#/simatis/fiche/affaire/o1',
    );
    expect(screen.queryByLabelText('Aussi dans HubSpot')).toBeNull();
  });

  it('dit qu’un compte rendu de l’historique n’est pas relu, et mène à son rendez-vous', async () => {
    const cr = (x: object) => ({
      type: 'compte_rendu',
      titre: 'Point fictif',
      at: '2026-10-12T14:00:00.000Z',
      origine: 'os',
      ...x,
    });
    historique = [
      cr({ id: 'h1', texte: '**Décisions**\n- Budget fictif', aRelire: 'os:v 1' }),
      cr({ id: 'h2', texte: 'Écrit par Marc.' }),
    ];
    render(<Fiche slug="simatis" kind="contact" id="c1" />);
    expect(await screen.findAllByText(/Rédigé par Claude, non relu/)).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Relire' }).getAttribute('href')).toBe(
      '#/simatis/fiche/rdv/os%3Av%201',
    );
    expect(screen.getByRole('heading', { name: 'Décisions' })).toBeTruthy();
    historique = [];
  });

  it('lists the meetings linked to a record, each opening its own page', async () => {
    render(<Fiche slug="simatis" kind="contact" id="c1" />);
    const lienRdv = await screen.findByRole('link', { name: 'Réunion fictive' });
    expect(lienRdv.getAttribute('href')).toBe('#/simatis/fiche/rdv/evt-9');
    expect(screen.getByRole('heading', { name: 'Rendez-vous (1)' })).toBeTruthy();
    expect(screen.getByText(/compte rendu fait/)).toBeTruthy();
  });

  it('deletes the record after a confirmation', async () => {
    render(<Fiche slug="simatis" kind="contact" id="c1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Supprimer' }));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer la suppression' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'DELETE')?.url).toBe(
        '/api/i/simatis/fiches/contact/c1',
      ),
    );
  });

  it('merges with another record found by name, keeping the chosen one', async () => {
    render(<Fiche slug="simatis" kind="contact" id="c1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Fusionner avec…' }));
    fireEvent.change(screen.getByLabelText('Rechercher la fiche à fusionner'), {
      target: { value: 'agathe' },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Agathe Vallière (doublon)' }));
    const confirmer = screen.getByRole('button', { name: 'Confirmer la fusion' });
    expect((confirmer as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Agathe Vallière (doublon)'));
    fireEvent.click(confirmer);
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/fusion'))).toMatchObject({
        url: '/api/i/simatis/fiches/contact/c2/fusion',
        body: { absorbeId: 'c1' },
      }),
    );
    expect(location.hash).toBe('#/simatis/fiche/contact/c2');
  });

  it('merges the mails read from the mailbox into the history, newest first', async () => {
    mailsFiche = {
      adresses: 1,
      mails: [
        {
          id: 'mail-m1',
          type: 'email',
          titre: 'Envoyé · Relance fictive',
          texte: 'Bonjour, je reviens vers vous',
          at: '2026-10-20T08:00:00.000Z',
          origine: 'os',
          compte: 'marque@exemple.test',
        },
      ],
    };
    render(<Fiche slug="simatis" kind="contact" id="c1" />);
    expect(await screen.findByText('Envoyé · Relance fictive')).toBeTruthy();
    expect(screen.getByText(/marque@exemple\.test/)).toBeTruthy();
    expect(screen.getByText('Bonjour, je reviens vers vous')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Emails' }));
    expect(screen.getByText('Envoyé · Relance fictive')).toBeTruthy();
  });

  it('says why no mail is shown when the mailbox cannot be read', async () => {
    mailsFiche = {
      mails: [],
      adresses: 1,
      message: 'Aucune messagerie connectée à cette instance.',
    };
    render(<Fiche slug="simatis" kind="contact" id="c1" />);
    expect(await screen.findByText('Aucune messagerie connectée à cette instance.')).toBeTruthy();
  });
});

describe('Fiche page : devis de l’affaire', () => {
  beforeEach(() => {
    calls = [];
    mandat = undefined;
    avecSeparation = false;
    droitTransfert = false;
    devisFiche = [];
    etapeAffaire = null;
    mailsFiche = { mails: [], adresses: 0 };
    vi.stubGlobal('fetch', vi.fn(fakeFetch));
    location.hash = '';
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('propose « Préparer un devis » quand le module devis est actif', async () => {
    render(<Fiche slug="simatis" kind="affaire" id="o1" devisAutorise />);
    fireEvent.click(await screen.findByRole('button', { name: 'Préparer un devis' }));
    expect(location.hash).toBe('#/simatis/devis/affaire/o1');
  });

  it('propose « Ouvrir le devis » quand l’affaire en a déjà un', async () => {
    devisFiche = [{ id: 'd1', opportuniteId: 'o1' }];
    render(<Fiche slug="simatis" kind="affaire" id="o1" devisAutorise />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir le devis' }));
    expect(location.hash).toBe('#/simatis/devis/ouvrir/d1');
  });

  it('n’affiche aucun bouton pour une affaire encore au Radar', async () => {
    etapeAffaire = 'cible';
    render(<Fiche slug="simatis" kind="affaire" id="o1" devisAutorise />);
    await screen.findAllByText('Structuration commerciale');
    expect(screen.queryByRole('button', { name: /devis/i })).toBeNull();
  });

  it('n’affiche aucun bouton sans le module devis', async () => {
    render(<Fiche slug="simatis" kind="affaire" id="o1" />);
    await screen.findAllByText('Structuration commerciale');
    expect(screen.queryByRole('button', { name: /devis/i })).toBeNull();
    expect(calls.some((c) => c.url.endsWith('/devis'))).toBe(false);
  });
});
