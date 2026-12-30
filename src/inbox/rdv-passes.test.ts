import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { agendaEvenements, agendas } from '../agenda/schema.js';
import { configureConnexion } from '../connexions/service.js';
import { connexions } from '../connexions/schema.js';
import { contacts, rdvContacts, rendezVous } from '../crm/schema.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { enregistrementsVisio } from '../visio/schema.js';
import { deposerSujet } from './depot.js';
import { dejaDocumentes, demanderComptesRendus, startComptesRendus } from './rdv-passes.js';
import { reunionsWispr, sujets } from './schema.js';

// Jeudi 7 janvier 2027, 16 h à Paris.
const MAINTENANT = new Date('2027-01-07T15:00:00Z');
const MINUTE = 60_000;
const HEURE = 60 * MINUTE;
const INES = { nom: 'Inès Fictive', adresse: 'ines@acme.example' };
const INCONNU = { nom: null, adresse: 'inconnu@ailleurs.example' };

describe('Inbox : le compte rendu d’un rendez-vous passé se demande tout seul', () => {
  let t: TestApp;
  let siege: Instance;
  let mandat: Instance;
  let autre: Instance;
  const agendaDe = new Map<string, string>();
  const pannes: string[] = [];

  const dans = <T>(i: Instance, fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, i.id, fn);
  const passer = async (maintenant = MAINTENANT) => {
    const demandes = await demanderComptesRendus(
      t.app.db,
      {
        secretsDir: '/nulle-part',
        ouvrir: () => Promise.reject(new Error('Agenda injoignable')),
        prenom: 'Marc',
        onError: (_e, slug) => pannes.push(slug),
      },
      maintenant,
    );
    expect(pannes).toEqual([]);
    return demandes;
  };
  const entrees = (i: Instance) =>
    dans(i, (tx) => tx.select().from(sujets).where(eq(sujets.type, 'compte_rendu')));

  type Rdv = {
    id?: string;
    fini?: number;
    duree?: number;
    invites?: (typeof INES | typeof INCONNU)[];
    plus?: Partial<typeof agendaEvenements.$inferInsert>;
  };
  // Un événement de l'agenda, fini depuis tant de minutes.
  const agenda = (
    i: Instance,
    { id = 'e1', fini = 120, duree = 60, invites = [INES], plus = {} }: Rdv = {},
  ) => {
    const fin = new Date(MAINTENANT.getTime() - fini * MINUTE);
    return dans(i, (tx) =>
      tx.insert(agendaEvenements).values({
        instanceId: currentInstance,
        agendaId: agendaDe.get(i.id)!,
        eventId: id,
        cle: id,
        uid: id,
        titre: 'Point Acme',
        debut: new Date(fin.getTime() - duree * MINUTE),
        fin,
        invites: invites.map((p) => ({ ...p, reponse: 'oui' as const })),
        version: '1',
        ...plus,
      }),
    );
  };
  // Ce que l'OS garde d'un rendez-vous.
  const fiche = (i: Instance, plus: Partial<typeof rendezVous.$inferInsert> = {}) =>
    dans(i, async (tx) => {
      const [r] = await tx
        .insert(rendezVous)
        .values({
          instanceId: currentInstance,
          eventId: 'e1',
          titre: 'Point Acme',
          debut: new Date(MAINTENANT.getTime() - 3 * HEURE),
          fin: new Date(MAINTENANT.getTime() - 2 * HEURE),
          statut: 'rdv',
          ...plus,
        })
        .returning();
      return r!.id;
    });
  const enregistre = (
    i: Instance,
    rdv: string,
    plus: Partial<typeof enregistrementsVisio.$inferInsert> = {},
  ) =>
    dans(i, (tx) =>
      tx.insert(enregistrementsVisio).values({
        instanceId: currentInstance,
        rendezVousId: rdv,
        statut: 'transcrit',
        debutAt: new Date(MAINTENANT.getTime() - 3 * HEURE),
        finAt: new Date(MAINTENANT.getTime() - 2 * HEURE),
        transcript: 'Un échange fictif.',
        secondes: 3600,
        ...plus,
      }),
    );

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    mandat = await createInstance(t.owner.db, { slug: 'mandat', nom: 'Mandat', type: 'mandat' });
    autre = await createInstance(t.owner.db, { slug: 'autre', nom: 'Autre', type: 'mandat' });
    for (const i of [siege, mandat, autre])
      await dans(i, async (tx) => {
        await configureConnexion(tx, {
          kind: 'agenda',
          fournisseur: 'google-agenda',
          reglages: { adresses: ['moi@exemple.example'] },
        });
        const [a] = await tx
          .insert(agendas)
          .values({
            instanceId: currentInstance,
            fournisseur: 'google',
            cle: 'primary',
            nom: 'Marc',
            sorte: 'moi',
            droits: 'modification',
            principal: true,
            suivi: true,
            releveLe: MAINTENANT,
          })
          .returning();
        agendaDe.set(i.id, a!.id);
      });
    await dans(mandat, (tx) =>
      tx
        .insert(contacts)
        .values({ instanceId: currentInstance, nom: INES.nom, email: INES.adresse }),
    );
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    pannes.length = 0;
    for (const table of [
      reunionsWispr,
      sujets,
      enregistrementsVisio,
      rdvContacts,
      rendezVous,
      agendaEvenements,
    ])
      await t.owner.db.delete(table);
    await t.owner.db
      .update(connexions)
      .set({ etat: 'ok', derniereSynchro: MAINTENANT, derniereErreur: null });
  });

  it('dans l’espace qui connaît la personne, pour le lendemain ouvré, avec ses notes', async () => {
    await agenda(mandat);
    await fiche(mandat, { notes: 'Budget à confirmer.' });
    expect(await passer()).toBe(1);
    expect(await entrees(mandat)).toMatchObject([
      {
        sourceId: 'agenda:e1',
        source: 'routine',
        // Rien n'a été enregistré : l'Inbox ne doit pas dire « Visio enregistrée ».
        origine: 'agenda',
        statut: 'a_traiter',
        brouillon: 'Budget à confirmer.',
        echeance: new Date('2027-01-08T12:00:00Z'),
      },
    ]);
  });

  it('le vendredi, l’échéance passe le week-end', async () => {
    await agenda(mandat, { fini: -21 * 60 });
    await passer(new Date(MAINTENANT.getTime() + 23 * HEURE));
    expect((await entrees(mandat))[0]!.echeance).toEqual(new Date('2027-01-11T12:00:00Z'));
  });

  it('une seule fois, même après un second passage ou une fois l’entrée traitée', async () => {
    await agenda(mandat);
    expect(await passer()).toBe(1);
    const [avant] = await entrees(mandat);
    expect(await passer()).toBe(0);
    // Une entrée qui bouge repasserait au tri de Claude.
    expect((await entrees(mandat))[0]!.updatedAt).toEqual(avant!.updatedAt);
    await t.owner.db.update(sujets).set({ statut: 'traite', traiteAt: MAINTENANT });
    expect(await passer()).toBe(0);
    expect(await entrees(mandat)).toHaveLength(1);
  });

  it('un rendez-vous vu par plusieurs espaces ne se demande que là où la personne est connue', async () => {
    for (const i of [siege, autre, mandat]) await agenda(i);
    expect(await passer()).toBe(1);
    expect(await entrees(siege)).toEqual([]);
    expect(await entrees(autre)).toEqual([]);
    expect(await entrees(mandat)).toHaveLength(1);
  });

  // Google le lit dans l'espace du mandat, un lien d'abonnement dans Mon activité.
  it('le même, relu par un lien sous un autre identifiant : demandé une seule fois', async () => {
    await agenda(mandat, { id: 'g1', plus: { uid: 'g1@google.com' } });
    await agenda(siege, { id: 'ev:g1', plus: { uid: 'g1@google.com' } });
    expect(await passer()).toBe(1);
    expect(await entrees(siege)).toEqual([]);
    expect(await entrees(mandat)).toHaveLength(1);
    expect(await passer()).toBe(0);
  });

  it('le même, relu par un lien et déjà rédigé dans l’autre espace : rien', async () => {
    await agenda(mandat, { id: 'g1', plus: { uid: 'g1@google.com' } });
    await agenda(siege, { id: 'ev:g1', plus: { uid: 'g1@google.com' } });
    await fiche(mandat, { eventId: 'g1', compteRendu: 'Écrit par Marc.' });
    expect(await passer()).toBe(0);
    const faits = await dans(siege, (tx) => dejaDocumentes(t.app.db, tx, siege, ['ev:g1', 'e2']));
    expect([...faits]).toEqual(['ev:g1']);
  });

  it('deux dates d’une même série ne sont pas le même rendez-vous', async () => {
    const serie = (occurrence: string) => ({ plus: { uid: 's@google.com', occurrence } });
    await agenda(mandat, { id: 's_1', ...serie('2027-01-07T12:00:00.000Z') });
    await agenda(siege, { id: 'ev:s2', ...serie('2027-01-14T12:00:00.000Z') });
    await fiche(mandat, { eventId: 's_1', compteRendu: 'Écrit par Marc.' });
    const faits = await dans(siege, (tx) => dejaDocumentes(t.app.db, tx, siege, ['ev:s2']));
    expect(faits.size).toBe(0);
  });

  it('quelqu’un que personne ne connaît : dans Mon activité, jamais dans un mandat', async () => {
    for (const i of [siege, autre, mandat]) await agenda(i, { invites: [INCONNU] });
    expect(await passer()).toBe(1);
    expect(await entrees(siege)).toHaveLength(1);
    expect(await entrees(mandat)).toEqual([]);
  });

  it('déjà rédigé, enregistré ou demandé dans un autre espace : rien', async () => {
    await agenda(siege);
    const id = await fiche(mandat, { compteRendu: 'Écrit par Marc.' });
    expect(await passer()).toBe(0);
    await t.owner.db.update(rendezVous).set({ compteRendu: null });
    await enregistre(mandat, id);
    expect(await passer()).toBe(0);
    await t.owner.db.delete(enregistrementsVisio);
    await dans(mandat, (tx) =>
      deposerSujet(tx, {
        type: 'compte_rendu',
        titre: 'Compte rendu : Acme',
        origine: 'agenda',
        source: 'routine',
        sourceId: 'agenda:e1',
      }),
    );
    expect(await passer()).toBe(0);
    expect(await entrees(siege)).toEqual([]);
  });

  it.each([
    ['fini depuis moins d’une heure', { fini: 59 }],
    ['fini depuis plus d’un jour', { fini: 24 * 60 + 1 }],
    ['sans personne d’extérieur', { invites: [{ nom: null, adresse: 'eva@exemple.example' }] }],
    ['sans invité', { invites: [] }],
    ['un créneau de plus de deux heures', { duree: 121 }],
    ['une invitation refusée', { plus: { maReponse: 'non' as const } }],
    ['retiré de l’agenda', { plus: { supprimeLe: MAINTENANT } }],
  ])('%s : rien', async (_nom, rdv: Rdv) => {
    await agenda(siege, rdv);
    await agenda(mandat, rdv);
    expect(await passer()).toBe(0);
    expect([...(await entrees(siege)), ...(await entrees(mandat))]).toEqual([]);
  });

  it('juste une heure, ou presque un jour : oui', async () => {
    await agenda(mandat, { fini: 60 });
    await agenda(mandat, { id: 'e2', fini: 24 * 60 - 1 });
    expect(await passer()).toBe(2);
  });

  it('un créneau de plus de deux heures que Marc a défini comme rendez-vous : oui', async () => {
    await agenda(mandat, { duree: 180 });
    await fiche(mandat, { tri: 'manuel' });
    expect(await passer()).toBe(1);
  });

  it('écarté par Marc, ou déjà rédigé : rien', async () => {
    await agenda(mandat);
    const id = await fiche(mandat, { statut: 'ignore' });
    expect(await passer()).toBe(0);
    await t.owner.db
      .update(rendezVous)
      .set({ statut: 'rdv', compteRendu: 'Écrit par Marc.' })
      .where(eq(rendezVous.id, id));
    expect(await passer()).toBe(0);
  });

  it('enregistré : Claude s’en charge ; enregistrement vide : l’Inbox le demande', async () => {
    await agenda(mandat);
    const id = await fiche(mandat);
    await enregistre(mandat, id, { statut: 'en_cours', transcript: null, finAt: null });
    expect(await passer()).toBe(0);
    await t.owner.db
      .update(enregistrementsVisio)
      .set({ statut: 'transcrit', transcript: '', finAt: MAINTENANT });
    expect(await passer()).toBe(1);
  });

  describe('enregistré sans choisir le rendez-vous', () => {
    const libre = async (debut: number, plus: Parameters<typeof enregistre>[2] = {}) => {
      const debutAt = new Date(MAINTENANT.getTime() - 3 * HEURE + debut * MINUTE);
      const rdv = await fiche(siege, {
        eventId: 'os:libre',
        source: 'visio-libre',
        debut: debutAt,
      });
      await enregistre(siege, rdv, { debutAt, ...plus });
    };

    it.each([
      ['un peu avant l’heure', -10],
      ['en cours de réunion', 40],
    ])('%s : le résumé arrive tout seul, rien à demander', async (_cas, debut) => {
      await agenda(mandat);
      await libre(debut);
      expect(await passer()).toBe(0);
    });

    it.each<[string, number, Parameters<typeof enregistre>[2]]>([
      ['bien avant ou après', 61, {}],
      ['mais vide', 0, { transcript: '' }],
    ])('%s : l’Inbox le demande', async (_cas, debut, plus) => {
      await agenda(mandat);
      await libre(debut, plus);
      expect(await passer()).toBe(1);
    });
  });

  it('un rendez-vous qui se répète : rien, sauf si Marc l’a défini comme rendez-vous', async () => {
    await agenda(mandat, { plus: { occurrence: '2027-01-07T12:00:00Z' } });
    expect(await passer()).toBe(0);
    await fiche(mandat, { tri: 'manuel' });
    expect(await passer()).toBe(1);
  });

  it('écarté à la main dans un espace : écarté partout', async () => {
    await agenda(siege);
    await agenda(mandat);
    await fiche(mandat, { statut: 'ignore', tri: 'manuel' });
    expect(await passer()).toBe(0);
    await t.owner.db.update(rendezVous).set({ tri: 'auto' });
    expect(await passer()).toBe(1);
  });

  it('une réunion Wispr Flow de la même heure porte déjà l’entrée : rien', async () => {
    await agenda(mandat);
    await dans(siege, async (tx) => {
      const { id } = await deposerSujet(tx, {
        type: 'compte_rendu',
        titre: 'Compte rendu : point du jour',
        origine: 'wispr',
        source: 'wispr',
        sourceId: 'w1',
      });
      await tx.insert(reunionsWispr).values({
        instanceId: currentInstance,
        wisprId: 'w1',
        sujetId: id,
        titre: 'Point du jour',
        debutAt: new Date(MAINTENANT.getTime() - 3 * HEURE + 10 * MINUTE),
        participants: [],
      });
    });
    expect(await passer()).toBe(0);
  });

  describe('un rendez-vous créé dans l’OS', () => {
    const os = (plus: Partial<typeof rendezVous.$inferInsert> = {}) =>
      fiche(mandat, { eventId: 'os:1', participants: [INES.adresse], ...plus });
    const copie = (i: Instance, fini: number) =>
      agenda(i, { id: 'os:1', fini, plus: { idOs: 'os:1' } });

    it('se demande dans son espace, avec ou sans agenda', async () => {
      await os();
      await copie(siege, 120);
      expect(await passer()).toBe(1);
      expect(await entrees(siege)).toEqual([]);
      expect(await entrees(mandat)).toMatchObject([{ sourceId: 'agenda:os:1' }]);
    });

    it('déplacé dans l’agenda : c’est cette heure qui compte', async () => {
      await os();
      await copie(siege, -20 * 60);
      expect(await passer()).toBe(0);
    });

    it('sans invité, ses liens disent avec qui', async () => {
      const id = await os({ participants: [] });
      expect(await passer()).toBe(0);
      await dans(mandat, async (tx) => {
        const [c] = await tx.select().from(contacts);
        await tx
          .insert(rdvContacts)
          .values({ instanceId: currentInstance, rendezVousId: id, contactId: c!.id });
      });
      expect(await passer()).toBe(1);
    });

    it('un enregistrement lancé hors agenda, ou un rendez-vous écarté : rien', async () => {
      await os({ source: 'visio-libre' });
      expect(await passer()).toBe(0);
      await t.owner.db.update(rendezVous).set({ source: 'natif', statut: 'ignore' });
      expect(await passer()).toBe(0);
    });
  });

  it('une démonstration ne demande rien', async () => {
    const demo = await createInstance(t.owner.db, { slug: 'demo', nom: 'Démo', type: 'prospect' });
    await fiche(demo, { eventId: 'os:9', participants: [INES.adresse] });
    expect(await passer()).toBe(0);
  });

  it('le passage se répète, jusqu’à l’arrêt', async () => {
    const maintenant = Date.now();
    const arreter = startComptesRendus(t.app.db, {
      secretsDir: '/nulle-part',
      prenom: 'Marc',
      everyMs: 20,
      onError: (_e, slug) => pannes.push(slug),
    });
    const heures = {
      debut: new Date(maintenant - 3 * HEURE),
      fin: new Date(maintenant - 2 * HEURE),
    };
    await fiche(mandat, { eventId: 'os:3', participants: [INES.adresse], ...heures });
    await vi.waitFor(async () => expect(await entrees(mandat)).toHaveLength(1), 5_000);
    arreter();
    expect(pannes).toEqual([]);
  });

  it('un agenda illisible n’arrête pas les autres espaces', async () => {
    await agenda(mandat);
    await fiche(autre, { eventId: 'os:2', participants: [INES.adresse] });
    await dans(autre, (tx) => tx.update(connexions).set({ derniereSynchro: null, etat: 'erreur' }));
    expect(await passer()).toBe(2);
    expect(await entrees(mandat)).toHaveLength(1);
    expect(await entrees(autre)).toHaveLength(1);
  });
});
