import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { contacts, opportunites, rdvContacts, rendezVous, taches } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { propositions } from '../propositions/schema.js';
import { reglageParDefaut } from '../prospection/campagnes.js';
import { prospectionBrouillons, prospectionCampagnes } from '../prospection/schema.js';
import { lotDeRelances, relancesDuJour } from './lot-relances.js';

const JOUR = '2027-01-12';
const le = (jour: string) => new Date(`${jour}T09:00:00Z`);

describe('Lot des relances à préparer', () => {
  let t: TestApp;
  let instance: Instance;
  beforeAll(async () => {
    t = await setupTestApp();
    instance = await createInstance(t.owner.db, { slug: 'lot', nom: 'Lot', type: 'propre' });
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    for (const table of [propositions, prospectionCampagnes, taches, opportunites, rendezVous])
      await t.owner.db.delete(table);
    await t.owner.db.delete(contacts);
  });

  const contact = async (
    nom: string,
    email: string | null = `${nom.toLowerCase()}@exemple.test`,
  ) => {
    const [c] = await t.owner.db
      .insert(contacts)
      .values({ instanceId: instance.id, nom, email })
      .returning();
    return c!.id;
  };
  const tache = async (v: Partial<typeof taches.$inferInsert> = {}) => {
    const [r] = await t.owner.db
      .insert(taches)
      .values({
        instanceId: instance.id,
        titre: 'Relancer',
        canal: 'email',
        type: 'email',
        echeance: le(JOUR),
        ...v,
      })
      .returning();
    return r!.id;
  };
  const proposer = async (
    type: string,
    contenu: Record<string, unknown>,
    v: Partial<typeof propositions.$inferInsert> = {},
  ) => {
    const [p] = await t.owner.db
      .insert(propositions)
      .values({ instanceId: instance.id, type, contenu, auteur: 'agent', niveau: 'L1', ...v })
      .returning();
    return p!.id;
  };
  const lot = (max = 8, retardMaxJours = 30) =>
    withInstance(t.app.db, instance.id, (tx) =>
      lotDeRelances(tx, { max, retardMaxJours, jour: JOUR }),
    );
  const noms = async (max?: number) => (await lot(max)).personnes.map((p) => p.contact);

  it('prend les affaires avancées d’abord, puis les tâches les plus anciennes, sans dépasser le maximum', async () => {
    const affaire = async (contactId: string, etape: string) => {
      const [o] = await t.owner.db
        .insert(opportunites)
        .values({ instanceId: instance.id, titre: 'Affaire', etape, contactId })
        .returning();
      return o!.id;
    };
    const [ancien, recent, avance, debut] = [
      await contact('Ancien'),
      await contact('Recent'),
      await contact('Avance'),
      await contact('Debut'),
    ];
    await tache({ contactId: recent, echeance: le('2027-01-11') });
    await tache({ contactId: ancien, echeance: le('2027-01-04') });
    // Le contact vient de l'affaire quand la tâche ne le porte pas.
    await tache({ opportuniteId: await affaire(avance, 'proposition') });
    await tache({ contactId: debut, opportuniteId: await affaire(debut, 'detection') });
    expect(await noms()).toEqual(['Avance', 'Ancien', 'Recent', 'Debut']);
    const petit = await lot(2);
    expect(petit.personnes.map((p) => p.contact)).toEqual(['Avance', 'Ancien']);
    expect(petit.restantes).toBe(2);
    expect(petit.personnes[0]).toMatchObject({
      contactId: avance,
      email: 'avance@exemple.test',
      affaire: { titre: 'Affaire', avancee: true },
    });
  });

  it('réunit les tâches d’une même personne, et deux fiches qui partagent une adresse', async () => {
    const a = await contact('Alice');
    const double = await contact('Alice bis', 'ALICE@exemple.test');
    const ids = [await tache({ contactId: a }), await tache({ contactId: a })];
    ids.push(await tache({ contactId: double }));
    const r = await lot();
    expect(r.personnes).toHaveLength(1);
    expect(r.personnes[0]?.taches.map((x) => x.id).sort()).toEqual([...ids].sort());
  });

  it('laisse de côté ce qui ne se prépare pas', async () => {
    await tache({ contactId: await contact('Sans adresse', null) });
    await tache({ contactId: await contact('Appel'), canal: 'appel', type: 'appel' });
    await tache({ contactId: await contact('Faite'), faitAt: new Date() });
    await tache({ contactId: await contact('Demain'), echeance: le('2027-01-13') });
    await tache({ contactId: await contact('Trop ancienne'), echeance: le('2026-11-01') });
    await tache({ contactId: await contact('Déjà en messagerie'), prepare: true });
    const rdv = await contact('Rendez-vous');
    await tache({ contactId: rdv });
    const [r] = await t.owner.db
      .insert(rendezVous)
      .values({
        instanceId: instance.id,
        eventId: 'e1',
        statut: 'rdv',
        debut: new Date(Date.now() + 86_400_000),
      })
      .returning();
    await t.owner.db
      .insert(rdvContacts)
      .values({ instanceId: instance.id, rendezVousId: r!.id, contactId: rdv });
    const campagne = await contact('Campagne');
    const tacheId = await tache({ contactId: campagne });
    const [c] = await t.owner.db
      .insert(prospectionCampagnes)
      .values({
        instanceId: instance.id,
        mode: 'relance',
        statut: 'relecture',
        reglage: reglageParDefaut(),
      })
      .returning();
    await t.owner.db.insert(prospectionBrouillons).values({
      instanceId: instance.id,
      campagneId: c!.id,
      tacheId,
      contactNom: 'Campagne',
      contactEmail: 'campagne@exemple.test',
      etat: 'pret',
    });
    expect(await noms()).toEqual([]);
  });

  it('compte ce qui attend déjà la relecture : la pile ne grossit pas d’un matin à l’autre', async () => {
    const [a, b, c, d] = [
      await contact('Alice'),
      await contact('Bruno'),
      await contact('Carole'),
      await contact('Denis'),
    ];
    const [ta, tb] = [await tache({ contactId: a }), await tache({ contactId: b })];
    await tache({ contactId: c });
    await tache({ contactId: d });
    // Proposé il y a dix jours, jamais relu.
    await proposer(
      'email.brouillon',
      { to: 'alice@exemple.test', contactId: a, tacheIds: [ta], raison: 'Devis sans réponse' },
      { createdAt: new Date(Date.now() - 10 * 86_400_000) },
    );
    await proposer('relance.ecartee', { contactId: b, tacheIds: [tb], raison: 'A répondu' });
    const r = await lot(3);
    expect(r).toMatchObject({ enAttente: 2, restantes: 1 });
    expect(r.personnes.map((p) => p.contact)).toEqual(['Carole']);
    expect(await lot(2)).toMatchObject({ personnes: [], enAttente: 2, restantes: 2 });
  });

  it('un mail prêt pour une tâche reportée ne prend pas la place d’un autre, et n’est pas refait', async () => {
    const a = await contact('Alice');
    const reportee = await tache({ contactId: a, echeance: le('2027-01-20') });
    await tache({ contactId: await contact('Bruno') });
    await proposer('email.brouillon', {
      to: 'alice@exemple.test',
      contactId: a,
      tacheIds: [reportee],
      raison: 'Devis',
    });
    expect(await lot(1)).toMatchObject({ enAttente: 0, personnes: [{ contact: 'Bruno' }] });
    await t.owner.db
      .update(taches)
      .set({ echeance: le(JOUR) })
      .where(eq(taches.id, reportee));
    expect(await lot(1)).toMatchObject({ enAttente: 1, personnes: [] });
  });

  it('ne refait pas un mail pour une tâche que Marc vient de traiter, mais bien pour la suivante', async () => {
    const a = await contact('Alice');
    const ta = await tache({ contactId: a });
    const decide = (jours: number) => ({
      statut: 'ecartee' as const,
      decidePar: 'pilote',
      decideAt: new Date(Date.now() - jours * 86_400_000),
    });
    const id = await proposer(
      'email.brouillon',
      { to: 'alice@exemple.test', contactId: a, tacheIds: [ta], raison: 'Devis' },
      decide(3),
    );
    expect(await noms()).toEqual([]);
    const suite = await tache({ contactId: a });
    expect((await lot()).personnes[0]?.taches.map((x) => x.id)).toEqual([suite]);
    await t.owner.db.delete(taches).where(eq(taches.id, suite));
    await t.owner.db.update(propositions).set(decide(15)).where(eq(propositions.id, id));
    expect(await noms()).toEqual(['Alice']);
    // « Ne pas relancer » : close, elle ne revient pas ; reportée, elle revient à sa date.
    const conseil = (suiteConseil: object) =>
      proposer(
        'relance.ecartee',
        { contactId: a, tacheIds: [ta], raison: 'x', suite: suiteConseil },
        { ...decide(1), statut: 'appliquee' },
      );
    await conseil({ action: 'reporter', date: '2027-01-12' });
    expect(await noms()).toEqual(['Alice']);
    await conseil({ action: 'clore' });
    expect(await noms()).toEqual([]);
  });

  it('range un mail préparé dont la tâche est faite, ou resté trop longtemps', async () => {
    const a = await contact('Alice');
    const b = await contact('Bruno');
    const [faite, ouverte] = [
      await tache({ contactId: a, faitAt: new Date() }),
      await tache({ contactId: b }),
    ];
    const orphelin = await proposer('email.brouillon', {
      to: 'alice@exemple.test',
      contactId: a,
      tacheIds: [faite],
      raison: 'Devis',
    });
    // Un brouillon d'ailleurs reste à valider dans l'Inbox.
    const autre = await proposer('email.brouillon', { to: 'x@exemple.test', tacheId: faite });
    const utile = await proposer('relance.ecartee', { tacheIds: [faite, ouverte], raison: 'x' });
    const ancien = await proposer(
      'email.brouillon',
      { to: 'bruno@exemple.test', contactId: b, tacheIds: [ouverte], raison: 'Devis' },
      { createdAt: new Date(Date.now() - 15 * 86_400_000) },
    );
    await lot();
    const statuts = new Map(
      (await t.owner.db.select().from(propositions)).map((p) => [p.id, p.statut]),
    );
    expect(statuts.get(orphelin)).toBe('ecartee');
    expect(statuts.get(autre)).toBe('proposee');
    expect(statuts.get(utile)).toBe('proposee');
    expect(statuts.get(ancien)).toBe('ecartee');
    // Rangé par l'OS, il ne bloque pas la rédaction d'un mail à jour.
    await t.owner.db.delete(propositions).where(eq(propositions.id, utile));
    expect(await noms()).toEqual(['Bruno']);
  });

  it('un conseil de report dont la date est arrivée ne vaut plus : la personne revient', async () => {
    const id = await contact('Alice');
    const tacheId = await tache({ contactId: id });
    const conseil = (date: string) =>
      proposer('relance.ecartee', {
        contactId: id,
        tacheIds: [tacheId],
        raison: 'Elle a écrit hier.',
        suite: { action: 'reporter', date },
      });
    const pretes = async () =>
      (
        await withInstance(t.app.db, instance.id, (tx) =>
          relancesDuJour(tx, { retardMaxJours: 30, jour: JOUR }),
        )
      ).pretes.size;
    await conseil('2027-01-20');
    expect(await pretes()).toBe(1);
    expect(await noms()).toEqual([]);
    await t.owner.db.delete(propositions);
    await conseil(JOUR);
    expect(await pretes()).toBe(0);
    expect(await noms()).toEqual(['Alice']);
  });

  it('dit au Cockpit ce qui est prêt et ce que Claude préparera', async () => {
    const [a, b, c] = [await contact('Alice'), await contact('Bruno'), await contact('Carole')];
    await contact('Sans tâche');
    const ta = await tache({ contactId: a });
    const tb = await tache({ contactId: b });
    const tc = await tache({ contactId: c });
    await proposer('email.brouillon', {
      to: 'alice@exemple.test',
      contactId: a,
      tacheIds: [ta],
      raison: 'Devis',
    });
    await proposer('relance.ecartee', { contactId: b, tacheIds: [tb], raison: 'A répondu' });
    const r = await withInstance(t.app.db, instance.id, (tx) =>
      relancesDuJour(tx, { retardMaxJours: 30, jour: JOUR }),
    );
    expect(r.pretes).toEqual(
      new Map([
        [ta, a],
        [tb, b],
      ]),
    );
    expect(r.attendues).toEqual(new Map([[tc, c]]));
  });

  const duJour = () =>
    withInstance(t.app.db, instance.id, (tx) =>
      relancesDuJour(tx, { retardMaxJours: 30, jour: JOUR }),
    );

  it('une tâche échue depuis la réponse en attente relève de la même réponse', async () => {
    const a = await contact('Alice');
    const ta = await tache({ contactId: a });
    await proposer('relance.ecartee', { contactId: a, tacheIds: [ta], raison: 'A répondu' });
    const suivante = await tache({ contactId: a });
    // Le travail propre de Marc n'est pas emporté par la réponse.
    await tache({ contactId: a, titre: 'Envoyer le devis' });
    const r = await duJour();
    expect(r.pretes).toEqual(
      new Map([
        [ta, a],
        [suivante, a],
      ]),
    );
    expect(r.attendues.size).toBe(0);
  });

  it('le contact d’une tâche corrigé, la réponse préparée pour l’ancien ne vaut plus', async () => {
    const [a, b] = [await contact('Alice'), await contact('Bruno')];
    const id = await tache({ contactId: a });
    await proposer('email.brouillon', {
      to: 'alice@exemple.test',
      contactId: a,
      tacheIds: [id],
      raison: 'Devis',
    });
    await t.owner.db
      .update(contacts)
      .set({ email: 'a.nouvelle@exemple.test' })
      .where(eq(contacts.id, a));
    expect((await duJour()).pretes).toEqual(new Map([[id, a]]));
    await t.owner.db.update(taches).set({ contactId: b }).where(eq(taches.id, id));
    const r = await duJour();
    expect(r.pretes.size).toBe(0);
    expect(r.attendues).toEqual(new Map([[id, b]]));
    expect(await noms()).toEqual(['Bruno']);
  });

  it('deux fiches, une adresse : une seule personne, dans le lot comme au Cockpit', async () => {
    const a = await contact('Alice');
    const double = await contact('Alice bis', ' ALICE@exemple.test ');
    const [ta, td] = [await tache({ contactId: a }), await tache({ contactId: double })];
    const memes = new Map([
      [ta, a],
      [td, a],
    ]);
    expect((await duJour()).attendues).toEqual(memes);
    // Un conseil n'a pas d'adresse : c'est celle de sa fiche qui compte.
    await proposer('relance.ecartee', { contactId: a, tacheIds: [ta], raison: 'A répondu' });
    expect((await duJour()).pretes).toEqual(memes);
    expect(await noms()).toEqual([]);
    await t.owner.db.delete(propositions);
    const [r] = await t.owner.db
      .insert(rendezVous)
      .values({
        instanceId: instance.id,
        eventId: 'double',
        titre: 'Point',
        debut: new Date(Date.now() + 86_400_000),
      })
      .returning();
    await t.owner.db
      .insert(rdvContacts)
      .values({ instanceId: instance.id, rendezVousId: r!.id, contactId: double });
    expect(await noms()).toEqual([]);
  });

  it('ne prend que des relances, sans heure fixée ce jour-là', async () => {
    await tache({ contactId: await contact('Devis'), titre: 'Envoyer le devis' });
    await tache({ contactId: await contact('Heure'), avecHeure: true });
    await tache({
      contactId: await contact('Hier'),
      titre: 'RELANCE par mail',
      avecHeure: true,
      echeance: le('2027-01-11'),
    });
    expect(await noms()).toEqual(['Hier']);
  });

  it('une clôture refusée par le CRM ne fait pas disparaître la personne', async () => {
    const a = await contact('Alice');
    await proposer(
      'relance.ecartee',
      {
        contactId: a,
        tacheIds: [await tache({ contactId: a })],
        raison: 'A signé ailleurs',
        suite: { action: 'clore' },
      },
      { statut: 'echec', decidePar: 'pilote', decideAt: new Date() },
    );
    expect(await noms()).toEqual(['Alice']);
  });
});
