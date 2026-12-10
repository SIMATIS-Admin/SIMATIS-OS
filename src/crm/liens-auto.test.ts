import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import {
  affaireContacts,
  activites,
  contactEchangesMail,
  contacts,
  entreprises,
  opportunites,
} from './schema.js';
import { createOpportunite, ETAPES_NATIVES } from './pipeline.js';
import { affaireOuverte, completerLiensTache, contactParDefaut } from './liens-auto.js';

const jour = (n: number) => new Date(Date.UTC(2026, 0, n));

describe('Liens automatiques', () => {
  let t: TestApp;
  let inst: Instance;
  let autre: Instance;
  beforeAll(async () => {
    t = await setupTestApp();
    inst = await createInstance(t.owner.db, { slug: 'liens-a', nom: 'A', type: 'propre' });
    autre = await createInstance(t.owner.db, { slug: 'liens-b', nom: 'B', type: 'propre' });
  });
  afterAll(async () => {
    await t.drop();
  });

  const societe = async (nom: string, i = inst) =>
    (await t.owner.db.insert(entreprises).values({ instanceId: i.id, nom }).returning())[0]!;
  const personne = async (nom: string, entrepriseId: string | null, i = inst, cree = jour(1)) =>
    (
      await t.owner.db
        .insert(contacts)
        .values({ instanceId: i.id, nom, entrepriseId, createdAt: cree })
        .returning()
    )[0]!;
  const affaire = async (
    titre: string,
    liens: { contactId?: string | null; entrepriseId?: string | null },
    extra: { clos?: 'gagne' | 'perdu'; cree?: Date } = {},
    i = inst,
  ) =>
    (
      await t.owner.db
        .insert(opportunites)
        .values({
          instanceId: i.id,
          titre,
          etape: 'rdv',
          contactId: liens.contactId ?? null,
          entrepriseId: liens.entrepriseId ?? null,
          clos: extra.clos ?? null,
          createdAt: extra.cree ?? jour(1),
        })
        .returning()
    )[0]!;
  const lire = <T>(fn: Parameters<typeof withInstance<T>>[2], i = inst) =>
    withInstance(t.app.db, i.id, fn);

  describe('contactParDefaut', () => {
    it('prend le contact échangé le plus récemment', async () => {
      const e = await societe('Société Échange');
      const a = await personne('Alice Fictive', e.id);
      const b = await personne('Bruno Fictif', e.id);
      await t.owner.db
        .insert(activites)
        .values({ instanceId: inst.id, type: 'appel', contactId: a.id, at: jour(5) });
      await t.owner.db
        .insert(activites)
        .values({ instanceId: inst.id, type: 'appel', contactId: b.id, at: jour(9) });
      expect(await lire((tx) => contactParDefaut(tx, e.id))).toBe(b.id);
    });

    it('compte le dernier mail échangé', async () => {
      const e = await societe('Société Mail');
      const a = await personne('Alice Mail', e.id);
      const b = await personne('Bruno Mail', e.id);
      await t.owner.db
        .insert(activites)
        .values({ instanceId: inst.id, type: 'appel', contactId: b.id, at: jour(5) });
      await t.owner.db
        .insert(contactEchangesMail)
        .values({ instanceId: inst.id, contactId: a.id, dernierRecu: jour(12) });
      expect(await lire((tx) => contactParDefaut(tx, e.id))).toBe(a.id);
    });

    it('à défaut d’échange, prend le contact créé le plus récemment', async () => {
      const e = await societe('Société Récente');
      await personne('Ancien Fictif', e.id, inst, jour(2));
      const recent = await personne('Récent Fictif', e.id, inst, jour(8));
      expect(await lire((tx) => contactParDefaut(tx, e.id))).toBe(recent.id);
    });

    it('renvoie null quand l’entreprise n’a aucun contact', async () => {
      const e = await societe('Société Vide');
      expect(await lire((tx) => contactParDefaut(tx, e.id))).toBeNull();
    });

    it('ignore les contacts d’une autre instance', async () => {
      const e = await societe('Société Cloisonnée');
      await personne('Intrus Fictif', e.id, autre);
      expect(await lire((tx) => contactParDefaut(tx, e.id))).toBeNull();
    });
  });

  describe('affaireOuverte', () => {
    it('préfère l’affaire du contact à celle de l’entreprise', async () => {
      const e = await societe('Société Préférence');
      const c = await personne('Claire Fictive', e.id);
      await affaire('Affaire entreprise', { entrepriseId: e.id }, { cree: jour(20) });
      const duContact = await affaire('Affaire contact', { contactId: c.id, entrepriseId: e.id });
      expect(await lire((tx) => affaireOuverte(tx, { contactId: c.id, entrepriseId: e.id }))).toBe(
        duContact.id,
      );
    });

    it('trouve l’affaire reliée au contact par la table de liens', async () => {
      const e = await societe('Société Table');
      const c = await personne('Denis Fictif', e.id);
      const a = await affaire('Affaire liée', { entrepriseId: e.id });
      await t.owner.db
        .insert(affaireContacts)
        .values({ instanceId: inst.id, opportuniteId: a.id, contactId: c.id, principal: true });
      expect(await lire((tx) => affaireOuverte(tx, { contactId: c.id }))).toBe(a.id);
    });

    it('ignore une affaire gagnée ou perdue', async () => {
      const e = await societe('Société Close');
      await affaire('Gagnée', { entrepriseId: e.id }, { clos: 'gagne' });
      await affaire('Perdue', { entrepriseId: e.id }, { clos: 'perdu' });
      expect(await lire((tx) => affaireOuverte(tx, { entrepriseId: e.id }))).toBeNull();
    });

    it('prend la plus récente parmi plusieurs affaires ouvertes', async () => {
      const e = await societe('Société Plusieurs');
      await affaire('Ancienne', { entrepriseId: e.id }, { cree: jour(3) });
      const recente = await affaire('Récente', { entrepriseId: e.id }, { cree: jour(15) });
      expect(await lire((tx) => affaireOuverte(tx, { entrepriseId: e.id }))).toBe(recente.id);
    });

    it('ignore les affaires d’une autre instance', async () => {
      const e = await societe('Société Isolée');
      await affaire('Autre instance', { entrepriseId: e.id }, {}, autre);
      expect(await lire((tx) => affaireOuverte(tx, { entrepriseId: e.id }))).toBeNull();
    });
  });

  describe('completerLiensTache', () => {
    it('un contact seul reçoit son entreprise et son affaire ouverte', async () => {
      const e = await societe('Société Contact');
      const c = await personne('Émilie Fictive', e.id);
      const a = await affaire('Affaire Émilie', { contactId: c.id, entrepriseId: e.id });
      expect(await lire((tx) => completerLiensTache(tx, { contactId: c.id }))).toEqual({
        contactId: c.id,
        entrepriseId: e.id,
        opportuniteId: a.id,
      });
    });

    it('un contact et son entreprise reçoivent l’affaire', async () => {
      const e = await societe('Société Duo');
      const c = await personne('Fabien Fictif', e.id);
      const a = await affaire('Affaire Duo', { entrepriseId: e.id });
      expect(
        await lire((tx) => completerLiensTache(tx, { contactId: c.id, entrepriseId: e.id })),
      ).toEqual({ contactId: c.id, entrepriseId: e.id, opportuniteId: a.id });
    });

    it('une affaire seule reçoit son contact et son entreprise', async () => {
      const e = await societe('Société Affaire');
      const c = await personne('Gaëlle Fictive', e.id);
      const a = await affaire('Affaire Gaëlle', { contactId: c.id, entrepriseId: e.id });
      expect(await lire((tx) => completerLiensTache(tx, { opportuniteId: a.id }))).toEqual({
        contactId: c.id,
        entrepriseId: e.id,
        opportuniteId: a.id,
      });
    });

    it('une entreprise seule reçoit son affaire ouverte, sans contact', async () => {
      const e = await societe('Société Seule');
      await personne('Hugo Fictif', e.id);
      const a = await affaire('Affaire Seule', { entrepriseId: e.id });
      expect(await lire((tx) => completerLiensTache(tx, { entrepriseId: e.id }))).toEqual({
        contactId: null,
        entrepriseId: e.id,
        opportuniteId: a.id,
      });
    });

    it('un contact sans entreprise ne reçoit rien', async () => {
      const c = await personne('Inès Seule', null);
      expect(await lire((tx) => completerLiensTache(tx, { contactId: c.id }))).toEqual({
        contactId: c.id,
        entrepriseId: null,
        opportuniteId: null,
      });
    });

    it('ne remplace jamais un lien fourni', async () => {
      const e = await societe('Société Fournie');
      const a = await personne('Jules Fictif', e.id);
      const b = await personne('Karine Fictive', e.id);
      const deB = await affaire('Affaire de Karine', { contactId: b.id, entrepriseId: e.id });
      expect(
        await lire((tx) => completerLiensTache(tx, { contactId: a.id, opportuniteId: deB.id })),
      ).toEqual({ contactId: a.id, entrepriseId: e.id, opportuniteId: deB.id });
    });

    it('sans aucun lien, tout reste null', async () => {
      expect(await lire((tx) => completerLiensTache(tx, {}))).toEqual({
        contactId: null,
        entrepriseId: null,
        opportuniteId: null,
      });
    });
  });

  describe('createOpportunite', () => {
    const deps = { secretsDir: '/nonexistent', realWrites: false };
    const creer = (entrepriseId: string, contactId?: string, i = inst) =>
      createOpportunite(
        t.app.db,
        i,
        { titre: 'Affaire test', etape: ETAPES_NATIVES[0]!.id, entrepriseId, contactId },
        deps,
      ) as Promise<{ id: string; contactId: string | null }>;
    const liensContact = (oppId: string) =>
      lire((tx) =>
        tx
          .select({ contactId: affaireContacts.contactId, principal: affaireContacts.principal })
          .from(affaireContacts)
          .where(eq(affaireContacts.opportuniteId, oppId)),
      );

    it('relie le contact de l’entreprise quand aucun n’est précisé', async () => {
      const e = await societe('Société Création');
      const c = await personne('Laure Fictive', e.id);
      const row = await creer(e.id);
      expect(row.contactId).toBe(c.id);
      expect(await liensContact(row.id)).toEqual([{ contactId: c.id, principal: true }]);
    });

    it('garde le contact précisé', async () => {
      const e = await societe('Société Choix');
      const a = await personne('Marc Fictif', e.id);
      const b = await personne('Nadia Fictive', e.id);
      await t.owner.db
        .insert(activites)
        .values({ instanceId: inst.id, type: 'appel', contactId: a.id, at: jour(10) });
      const row = await creer(e.id, b.id);
      expect(row.contactId).toBe(b.id);
    });

    it('crée l’affaire sans contact quand l’entreprise n’en a pas', async () => {
      const e = await societe('Société Sans Contact');
      const row = await creer(e.id);
      expect(row.id).toBeTruthy();
      expect(row.contactId).toBeNull();
      expect(await liensContact(row.id)).toEqual([]);
    });

    it('ne prend jamais le contact d’une autre instance', async () => {
      const e = await societe('Société Voisine');
      await personne('Intrus Voisin', e.id, autre);
      expect((await creer(e.id)).contactId).toBeNull();
    });
  });
});
