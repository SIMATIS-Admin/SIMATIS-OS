// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  banc,
  champ,
  cliquer,
  colonne,
  envoyes,
  glisser,
  installer,
  LUNDI,
  ouvrir,
  pave,
  periodes,
  point,
  ranger,
  touche,
} from './banc.js';
import { agendaFictif, BOREAL, evenement, MARC, periode, semaineTaches, tache } from './essais.js';

beforeEach(installer);
afterEach(ranger);

/* ---------- Lire ---------- */
it('la semaine montre chaque rendez-vous à son jour et à son heure', async () => {
  banc.evenements = [BOREAL, evenement('point', { agendaId: 'pierre', titre: 'Point chantier' })];
  await ouvrir();
  expect(periodes()).toEqual([`du=${LUNDI}&au=2027-01-10`]);
  const jour = within(colonne('2027-01-06') as HTMLElement);
  const rdv = jour.getByRole('button', { name: /Boréal Énergie.*11\sh/ });
  expect(rdv.style.top).toBe('661px');
  // L'agenda d'un autre reste un ruban sur le côté.
  expect(jour.getByRole('button', { name: /Point chantier/ }).className).toContain('ruban');
  expect(within(colonne(LUNDI) as HTMLElement).queryAllByRole('button')).toHaveLength(0);
});

it('on change de période au bouton et au clavier, et la vue choisie se retrouve', async () => {
  await ouvrir();
  cliquer('Semaine suivante');
  await waitFor(() => expect(periodes()).toContain('du=2027-01-11&au=2027-01-17'));
  touche('k');
  touche('k');
  await waitFor(() => expect(periodes()).toContain('du=2026-12-28&au=2027-01-03'));
  touche('t');
  touche('d');
  expect(document.querySelectorAll('[data-jour]')).toHaveLength(2);
  touche('m');
  await waitFor(() => expect(periodes().at(-1)).toMatch(/^du=2026-12-28&au=2027-01-31/));
  cleanup();
  await ouvrir();
  expect(screen.getByRole('region', { name: /janvier 2027/ })).toBeTruthy();
});

it('la prochaine visio se rejoint d’un clic, même depuis une autre semaine', async () => {
  vi.setSystemTime(new Date('2027-01-06T09:20:00Z'));
  await ouvrir();
  const lien = () => screen.getByRole('link', { name: 'Rejoindre' }).getAttribute('href');
  expect(lien()).toBe('https://visio.exemple.example/salle');
  cliquer('Semaine suivante');
  await act(async () => {});
  expect(lien()).toBe('https://visio.exemple.example/salle');
});

it('une panne garde ce qui a été lu et le dit ; un agenda jamais branché mène aux Paramètres', async () => {
  banc.repondre = (a) =>
    a.chemin.startsWith('agenda?')
      ? {
          corps: {
            ...periode(banc.evenements, banc.agendas),
            etat: 'erreur',
            erreur: 'Google ne répond pas.',
          },
        }
      : undefined;
  await ouvrir();
  expect(screen.getByRole('alert').textContent).toMatch(/Google ne répond pas\..*10\sh/);
  expect(pave('boreal')).toBeTruthy();
  cleanup();
  banc.repondre = (a) =>
    a.chemin.startsWith('agenda?')
      ? { corps: { etat: 'non_configure', releveLe: null, agendas: [], evenements: [] } }
      : undefined;
  await ouvrir();
  expect(screen.getByRole('link', { name: /Paramètres/ })).toBeTruthy();
});

/* ---------- La fiche ---------- */
it('la fiche s’ouvre sur le rendez-vous et Échap rend le clavier où il était', async () => {
  banc.fiche = {
    participants: [
      {
        adresse: 'lea@boreal.example',
        nom: 'Léa Dupont',
        reponse: 'oui',
        contact: { id: 'c1', nom: 'Léa Dupont' },
      },
    ],
    description: '<p>Ordre du jour</p>',
  };
  await ouvrir();
  fireEvent.click(pave('boreal'));
  const f = await screen.findByRole('dialog', { name: /Boréal Énergie/ });
  expect(
    (await within(f).findByRole('link', { name: 'Léa Dupont' })).getAttribute('href'),
  ).toContain('/fiche/contact/c1');
  expect(within(f).getByText('a accepté')).toBeTruthy();
  expect(within(f).getByText('Ordre du jour')).toBeTruthy();
  fireEvent.keyDown(f, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(pave('boreal'));
});

it('mène au compte rendu que Claude a rangé, à relire', async () => {
  banc.evenements = [evenement('boreal', { statut: 'rdv', rdvId: 'os:v1' })];
  banc.fiche = { compteRendu: true, aRelire: true };
  await ouvrir();
  fireEvent.click(pave('boreal'));
  const f = await screen.findByRole('dialog');
  fireEvent.click(await within(f).findByRole('button', { name: 'Autres actions' }));
  expect(
    within(f).getByRole('link', { name: 'Relire le compte rendu' }).getAttribute('href'),
  ).toContain('/fiche/rdv/');
});

it('une série se supprime pour une date ou en entier', async () => {
  banc.evenements = [evenement('serie', { serie: true })];
  await ouvrir();
  fireEvent.click(pave('serie'));
  const f = await screen.findByRole('dialog');
  fireEvent.click(await within(f).findByRole('button', { name: 'Autres actions' }));
  cliquer('Supprimer', within(f));
  expect(envoyes('DELETE')).toHaveLength(0);
  cliquer('Toute la série', within(f));
  await waitFor(() =>
    expect(envoyes('DELETE')[0]?.corps).toEqual({ version: 'v-serie', portee: 'tout' }),
  );
  expect(await screen.findByText('Série supprimée.')).toBeTruthy();
});

/* ---------- Créer ---------- */
it('tracer un créneau ouvre le formulaire à cette heure, et l’enregistre', async () => {
  await ouvrir();
  glisser(colonne('2027-01-07'), ['2027-01-07', 842], ['2027-01-07', 928]);
  expect(champ('Jour').value).toBe('2027-01-07');
  expect(champ('Heure').value).toBe('14:00');
  expect(champ('Durée').value).toBe('90');
  expect(screen.getByText(/Vous êtes libre jeudi 7 janvier/)).toBeTruthy();
  fireEvent.change(champ('Nom dans l’agenda'), { target: { value: 'Point fictif' } });
  cliquer('Enregistrer');
  await waitFor(() => expect(envoyes('POST')).toHaveLength(1));
  const { id, ...corps } = envoyes('POST')[0]!.corps;
  expect(id).toMatch(/^[\da-f-]{36}$/);
  expect(corps).toMatchObject({
    agendaId: 'marc',
    saisie: {
      titre: 'Point fictif',
      debut: '2027-01-07T13:00:00.000Z',
      fin: '2027-01-07T14:30:00.000Z',
      occupe: true,
    },
  });
  expect(await screen.findByText(/^Point fictif, jeudi 7 janvier/)).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('le formulaire dit ce qui gêne et propose une heure libre', async () => {
  await ouvrir();
  fireEvent.click(colonne('2027-01-06'), { clientY: 680 });
  expect(screen.getByText(/En même temps que V - Boréal Énergie x SIMATIS.*, 11\sh/)).toBeTruthy();
  const libre = within(document.querySelector<HTMLElement>('.agenda-aussi')!).getAllByRole(
    'button',
  )[0]!;
  fireEvent.click(libre);
  expect(screen.getByText(/Vous êtes libre/)).toBeTruthy();
});

it('une saisie fermée revient à la création suivante, à la nouvelle heure', async () => {
  await ouvrir();
  fireEvent.click(colonne('2027-01-07'), { clientY: 840 });
  fireEvent.change(champ('Nom dans l’agenda'), { target: { value: 'À finir' } });
  cliquer('Fermer', within(screen.getByRole('dialog')));
  fireEvent.click(colonne('2027-01-08'), { clientY: 600 });
  expect(champ('Nom dans l’agenda').value).toBe('À finir');
  expect(champ('Jour').value).toBe('2027-01-08');
  cliquer('Repartir de zéro');
  expect(champ('Nom dans l’agenda').value).toBe('');
  expect(champ('Heure').value).toBe('10:00');
});

/* ---------- Déplacer ---------- */
it('un rendez-vous glissé change tout de suite, puis l’OS demande s’il faut prévenir', async () => {
  banc.repondre = (a) =>
    a.methode === 'PATCH'
      ? { corps: { id: 'boreal', jeton: 'j1', prevenir: ['Léa Dupont'] } }
      : a.chemin.endsWith('/prevenir')
        ? { corps: { id: 'm1', envoyerLe: new Date(Date.now() + 400).toISOString() } }
        : a.chemin === 'mails/redactions/m1'
          ? { statut: 404, corps: { erreur: 'introuvable' } }
          : undefined;
  await ouvrir();
  glisser(pave('boreal'), ['2027-01-06', 680], ['2027-01-07', 861]);
  expect(colonne('2027-01-07').contains(pave('boreal'))).toBe(true);
  // Lâcher n'ouvre pas la fiche.
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() =>
    expect(envoyes('PATCH')[0]?.corps).toEqual({
      version: 'v-boreal',
      portee: 'une',
      saisie: {
        debut: '2027-01-07T13:00:00.000Z',
        fin: '2027-01-07T14:00:00.000Z',
        journee: false,
      },
    }),
  );
  const question = await screen.findByRole('group', { name: 'Prévenir les invités' });
  expect(question.textContent).toContain('Prévenir Léa Dupont par mail ?');
  expect(envoyes('POST')).toHaveLength(0);
  cliquer('Prévenir', within(question));
  await waitFor(() => expect(envoyes('POST')[0]?.chemin).toBe('agenda/gestes/j1/prevenir'));
  expect(await screen.findByText(/il part dans 10 secondes/)).toBeTruthy();
  cliquer('Annuler');
  await waitFor(() => expect(envoyes('POST')[1]?.chemin).toBe('agenda/gestes/j1/annuler'));
  // Le mail retiré n'existe plus : son absence ne veut pas dire qu'il est parti.
  await screen.findByText('C’est annulé.');
  cliquer('Fermer ce message');
  await new Promise((r) => setTimeout(r, 700));
  expect(screen.queryByText(/Mail envoyé/)).toBeNull();
});

it('le mail aux invités n’est dit envoyé que lorsqu’il l’est', async () => {
  let etat: object = { etat: 'envoye', erreur: null };
  banc.repondre = (a) => {
    if (a.methode === 'PATCH')
      return { corps: { id: 'boreal', jeton: 'j1', prevenir: ['Léa Dupont'] } };
    if (a.chemin.endsWith('/prevenir'))
      return { corps: { id: 'm1', envoyerLe: '2027-01-06T08:30:00.000Z' } };
    return a.chemin === 'mails/redactions/m1' ? { corps: etat } : undefined;
  };
  const prevenir = async () => {
    await ouvrir();
    glisser(pave('boreal'), ['2027-01-06', 680], ['2027-01-07', 680]);
    cliquer('Prévenir', within(await screen.findByRole('group', { name: 'Prévenir les invités' })));
  };
  await prevenir();
  expect(await screen.findByText('Mail envoyé à Léa Dupont.')).toBeTruthy();
  cleanup();
  etat = { etat: 'echec', erreur: 'L’adresse a été refusée.' };
  await prevenir();
  const refus = (await screen.findByRole('alert')).textContent;
  expect(refus).toMatch(/pas parti\. L’adresse a été refusée\..*brouillons/);
  expect(screen.queryByText(/Mail envoyé/)).toBeNull();
  cleanup();
  etat = { etat: 'a_envoyer', erreur: 'Le serveur d’envoi ne répond pas.' };
  await prevenir();
  const attente = (await screen.findByText(/pas encore parti/)).textContent;
  expect(attente).toMatch(/ne répond pas\. L’OS réessaie tout seul\./);
});

it('un déplacement refusé remet le rendez-vous à sa place et dit pourquoi', async () => {
  banc.repondre = (a) =>
    a.methode === 'PATCH' ? { statut: 502, corps: { error: 'Google ne répond pas.' } } : undefined;
  await ouvrir();
  glisser(pave('boreal'), ['2027-01-06', 680], ['2027-01-07', 680]);
  expect((await screen.findByRole('alert')).textContent).toBe('Google ne répond pas.');
  expect(colonne('2027-01-06').contains(pave('boreal'))).toBe(true);
});

it('Échap abandonne un déplacement, et un simple clic n’en est pas un', async () => {
  await ouvrir();
  fireEvent.pointerDown(pave('boreal'), point('2027-01-06', 680));
  fireEvent.pointerMove(window, point('2027-01-07', 800));
  fireEvent.keyDown(window, { key: 'Escape' });
  fireEvent.pointerUp(window, point('2027-01-07', 800));
  expect(colonne('2027-01-06').contains(pave('boreal'))).toBe(true);
  glisser(pave('boreal'), ['2027-01-06', 680], ['2027-01-06', 682]);
  expect(envoyes('PATCH')).toHaveLength(0);
});

it('un rendez-vous changé ailleurs garde la saisie et s’enregistre au second essai', async () => {
  banc.repondre = (a) => {
    if (a.methode !== 'PATCH' || a.corps.version !== 'v-boreal') return undefined;
    banc.evenements = [{ ...BOREAL, version: 'v2' }];
    return { statut: 409, corps: { error: 'Ce rendez-vous a changé.' } };
  };
  await ouvrir();
  fireEvent.click(pave('boreal'));
  await waitFor(() =>
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Modifier' }).disabled).toBe(
      false,
    ),
  );
  cliquer('Modifier');
  fireEvent.change(champ('Lieu'), { target: { value: 'Salle fictive' } });
  cliquer('Enregistrer');
  expect((await screen.findByRole('alert')).textContent).toMatch(/a changé ailleurs/);
  expect(champ('Lieu').value).toBe('Salle fictive');
  cliquer('Enregistrer');
  await waitFor(() =>
    expect(envoyes('PATCH')[1]?.corps).toEqual({
      version: 'v2',
      portee: 'une',
      saisie: { lieu: 'Salle fictive' },
    }),
  );
});

/* ---------- Mois et téléphone ---------- */
it('le mois tient trois lignes par jour, les agendas des autres en dernier, et la suite dans la journée', async () => {
  localStorage.setItem('agenda.vue', 'mois');
  const tot = { debut: '2027-01-06T07:00:00.000Z', agendaId: 'pierre' };
  banc.evenements = [evenement('p', tot), ...['a', 'b', 'c'].map((id) => evenement(id))];
  await ouvrir();
  const jour = within(screen.getByRole('group', { name: 'mercredi 6 janvier' }));
  expect(
    jour
      .getAllByRole('button', { name: /^Rendez-vous/ })
      .map((b) => b.querySelector('b')!.textContent),
  ).toEqual(['Rendez-vous a', 'Rendez-vous b']);
  cliquer('2 de plus', jour);
  await waitFor(() => expect(document.querySelectorAll('[data-jour]').length).toBeGreaterThan(0));
  expect(colonne('2027-01-06')).toBeTruthy();
});

it('un téléphone montre la journée, et le mois avec la liste du jour choisi', async () => {
  banc.etroit = true;
  await ouvrir();
  expect(document.querySelectorAll('[data-jour]')).toHaveLength(1);
  cliquer('Affichage : Jour');
  expect(screen.queryByRole('menuitemradio', { name: /Semaine/ })).toBeNull();
  touche('Escape');
  cleanup();
  localStorage.setItem('agenda.vue', 'mois');
  await ouvrir();
  const liste = screen.getByRole('region', { name: 'mercredi 6 janvier' });
  expect(within(liste).getByRole('button', { name: /Boréal Énergie/ })).toBeTruthy();
  cliquer(/^jeudi 7 janvier/, within(document.querySelector<HTMLElement>('.agenda-mois-g')!));
  expect(screen.getByText('Rien ce jour-là.')).toBeTruthy();
});

/* ---------- Tâches ---------- */
it('une tâche se place au premier créneau libre, et s’annule', async () => {
  const t = tache('devis', { titre: 'Relire le devis fictif' });
  banc.taches = semaineTaches({ sansEcheance: [t] });
  banc.repondre = (a) => (a.chemin.startsWith('taches/') ? { corps: t } : undefined);
  await ouvrir();
  cliquer(/Tâches à placer/);
  cliquer(/Placer « Relire le devis fictif » mercredi 6 janvier à 9\sh\s30/);
  await waitFor(() =>
    expect(envoyes('PATCH')[0]).toMatchObject({
      chemin: 'taches/devis',
      corps: { echeance: '2027-01-06T08:30:00.000Z', avecHeure: true, dureeMinutes: 30 },
    }),
  );
  await screen.findByText(/« Relire le devis fictif », mercredi 6 janvier/);
  touche('z');
  await waitFor(() =>
    expect(envoyes('PATCH')[1]?.corps).toEqual({
      echeance: null,
      avecHeure: false,
      dureeMinutes: null,
    }),
  );
});

it('au clavier, une tâche placée laisse la main à la suivante, puis au panneau', async () => {
  let reste = [tache('une'), tache('deux')];
  banc.taches = semaineTaches({ sansEcheance: reste });
  banc.repondre = (a) => {
    if (!a.chemin.startsWith('taches/')) return undefined;
    reste = reste.filter((t) => a.chemin !== `taches/${t.id}`);
    banc.taches = semaineTaches({ sansEcheance: reste });
    return { corps: tache('x') };
  };
  await ouvrir();
  cliquer(/Tâches à placer/);
  const placer = (nom: RegExp) => {
    const b = screen.getByRole('button', { name: nom });
    b.focus();
    fireEvent.click(b);
  };
  placer(/^Placer « Tâche une »/);
  await waitFor(() =>
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Placer « Tâche deux »/),
  );
  placer(/^Placer « Tâche deux »/);
  await waitFor(() =>
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Fermer les tâches'),
  );
});

it('une tâche se glisse dans l’agenda, et les retards se reportent d’un coup', async () => {
  const retard = ['a', 'b'].map((id) => tache(id, { echeance: '2026-12-30T08:00:00.000Z' }));
  banc.taches = semaineTaches({ enRetard: retard, sansEcheance: [tache('libre')] });
  banc.repondre = (a) => (a.chemin.startsWith('taches/') ? { corps: tache('x') } : undefined);
  await ouvrir();
  cliquer(/Tâches à placer/);
  expect(screen.getAllByText('En retard de 7 jours')).toHaveLength(2);
  const ligne = screen.getByRole('button', { name: 'Tâche libre' }).closest('li')!;
  glisser(ligne, ['2027-01-08', -200], ['2027-01-08', 915]);
  await waitFor(() =>
    expect(envoyes('PATCH')[0]).toMatchObject({
      chemin: 'taches/libre',
      corps: { echeance: '2027-01-08T14:15:00.000Z', avecHeure: true },
    }),
  );
  cliquer('Tout reporter à aujourd’hui');
  cliquer('Reporter');
  await waitFor(() => expect(envoyes('PATCH')).toHaveLength(3));
  expect(envoyes('PATCH')[2]!.corps).toEqual({ echeance: '2027-01-06T08:00:00.000Z' });
  expect(await screen.findByText('2 tâches reportées à aujourd’hui.')).toBeTruthy();
});

it('ce que HubSpot n’a que simulé se dit, sans annoncer que c’est fait', async () => {
  banc.taches = semaineTaches({ sansEcheance: [tache('hub')], hubspot: true });
  banc.repondre = (a) =>
    a.chemin.startsWith('taches/')
      ? { corps: { simulation: true, message: 'Simulation : rien n’a changé.' } }
      : undefined;
  await ouvrir();
  cliquer(/Tâches à placer/);
  cliquer(/^Placer/);
  expect((await screen.findByRole('alert')).textContent).toBe('Simulation : rien n’a changé.');
  await act(async () => {});
  expect(screen.queryByText(/« Tâche hub »,/)).toBeNull();
});

/* ---------- Agendas ---------- */
it('masquer un agenda retire ses rendez-vous tout de suite', async () => {
  banc.evenements = [BOREAL, evenement('point', { agendaId: 'pierre' })];
  await ouvrir();
  fireEvent.click(champ('Pierre'));
  expect(pave('point')).toBeNull();
  await waitFor(() =>
    expect(envoyes('PATCH')[0]).toMatchObject({
      chemin: 'agendas/pierre',
      corps: { affiche: false },
    }),
  );
});

it('un agenda s’ajoute par une adresse, un lien, ou dans l’OS', async () => {
  await ouvrir();
  const ajouter = async (remplir: () => void) => {
    cliquer('Ajouter un agenda');
    remplir();
    cliquer('Ajouter', within(screen.getByRole('dialog')));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    return envoyes('POST').at(-1)!.corps;
  };
  const ou = (value: string) =>
    fireEvent.change(champ(/^Adresse mail ou lien/), { target: { value } });
  expect(await ajouter(() => ou('pierre@exemple.example'))).toEqual({
    identifiant: 'pierre@exemple.example',
  });
  expect(await ajouter(() => ou('webcal://agenda.example/a.ics'))).toEqual({
    lien: 'webcal://agenda.example/a.ics',
  });
  expect(
    await ajouter(() => {
      fireEvent.click(champ(/^Une salle/));
      fireEvent.change(champ('Nom'), { target: { value: 'Salle du haut' } });
    }),
  ).toMatchObject({ genre: 'salle', nom: 'Salle du haut' });
});

it('un agenda retiré peut revenir', async () => {
  banc.agendas = [
    MARC,
    agendaFictif('salle', { nom: 'Salle', sorte: 'os', fournisseur: 'os', supprimable: true }),
  ];
  await ouvrir();
  cliquer('Réglages de l’agenda Salle');
  cliquer('Supprimer');
  expect(await screen.findByText('Salle est retiré.')).toBeTruthy();
  cliquer('Annuler');
  await waitFor(() => expect(envoyes('POST')[0]?.chemin).toBe('agendas/salle/retour'));
});
