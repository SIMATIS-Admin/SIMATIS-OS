import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { opportunites } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import { instances } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { prospectionOccurrences } from '../prospection/schema.js';
import { salesnavActions, salesnavReglages } from '../salesnav/schema.js';
import { affairesRecurrentes, compterEntonnoir, quotaSalesnav, rythmeReel } from './mesures.js';
import { OBJECTIF_DEFAUT } from './objectif.js';
import { eq } from 'drizzle-orm';

const jour = (j: string) => new Date(`${j}T10:00:00Z`);
const DEBUT = jour('2026-11-01');
const FIN = jour('2026-12-01');
const DANS = jour('2026-11-15');
const AVANT = jour('2026-09-01');

describe('Mesures réelles du cockpit', () => {
  let t: TestApp;
  let a: string;
  let b: string;

  beforeAll(async () => {
    t = await setupTestApp();
    a = (await createInstance(t.owner.db, { slug: 'mes-a', nom: 'Verrerie Alpha', type: 'propre' }))
      .id;
    b = (await createInstance(t.owner.db, { slug: 'mes-b', nom: 'Mandat B', type: 'propre' })).id;
    // Pipeline natif par défaut : detection, prospection, qualification, proposition, negociation.
    await t.owner.db
      .update(instances)
      .set({
        config: { objectif: { etapes: { rdv: 'qualification', proposition: 'proposition' } } },
      })
      .where(eq(instances.id, a));
  });

  afterAll(async () => {
    await t.drop();
  });

  const instance = async (id: string) => {
    const [i] = await t.owner.db.select().from(instances).where(eq(instances.id, id));
    if (!i) throw new Error('instance introuvable');
    return i;
  };

  const occurrence = (
    instanceId: string,
    etat: 'brouillon' | 'envoye' | 'reponse' | 'rdv',
    at: Date,
  ) => ({
    instanceId,
    mode: 'froid' as const,
    contactNom: 'Contact Fictif',
    theme: 'theme',
    etat,
    envoyeAt: etat === 'brouillon' ? null : at,
  });

  const affaire = (
    instanceId: string,
    etape: string,
    surcharge: Partial<typeof opportunites.$inferInsert> = {},
  ) => ({ instanceId, titre: 'Affaire fictive', etape, ...surcharge });

  it('mails, demandes et réponses de la période, sans les brouillons ni les actions hors période', async () => {
    await t.owner.db
      .insert(prospectionOccurrences)
      .values([
        occurrence(a, 'envoye', DANS),
        occurrence(a, 'envoye', DANS),
        occurrence(a, 'envoye', DANS),
        occurrence(a, 'envoye', DANS),
        occurrence(a, 'reponse', DANS),
        occurrence(a, 'brouillon', DANS),
        occurrence(a, 'envoye', AVANT),
      ]);
    await t.owner.db.insert(salesnavActions).values([
      { instanceId: a, type: 'demande_envoyee', createdAt: DANS },
      { instanceId: a, type: 'demande_envoyee', createdAt: DANS },
      { instanceId: a, type: 'demande_envoyee', createdAt: DANS },
      { instanceId: a, type: 'reponse_recue', createdAt: DANS },
      { instanceId: a, type: 'demande_recue', createdAt: DANS },
      { instanceId: a, type: 'demande_envoyee', createdAt: AVANT },
    ]);
    // L'autre instance ne doit jamais être comptée.
    await t.owner.db.insert(prospectionOccurrences).values([occurrence(b, 'envoye', DANS)]);
    await t.owner.db
      .insert(salesnavActions)
      .values([{ instanceId: b, type: 'demande_envoyee', createdAt: DANS }]);
    // Affaires de B datées dans la période : sur une fuite, les totaux de A en tête de ce fichier
    // (rdv 5, propositions 3, signés 1) deviendraient 7, 5 et 2.
    await t.owner.db.insert(opportunites).values([
      affaire(b, 'proposition', {
        etapesDates: {
          qualification: '2026-11-06T09:00:00Z',
          proposition: '2026-11-14T09:00:00Z',
        },
      }),
      affaire(b, 'negociation', {
        clos: 'gagne',
        modeFacturation: 'recurrent',
        montant: 7777,
        debutEngagement: '2026-11-12',
        etapesDates: {
          qualification: '2026-11-04T09:00:00Z',
          proposition: '2026-11-09T09:00:00Z',
        },
      }),
    ]);

    const r = await rythmeReel(t.app.db, await instance(a), DEBUT, FIN);
    expect(r).toMatchObject({
      mails: 5,
      demandes: 3,
      reponses: 2,
      rdv: 0,
      propositions: 0,
      signes: 0,
    });

    const e = await compterEntonnoir(
      t.app.db,
      await instance(a),
      { ...OBJECTIF_DEFAUT },
      DEBUT,
      FIN,
    );
    expect(e.contact).toEqual({ depart: 8, arrivee: 2 });
    // Aucune étape réglée : pas de mesure au-delà de la réponse.
    expect(e.reponse).toBeUndefined();
    expect(e.rdv).toBeUndefined();
    expect(e.proposition).toBeUndefined();
  });

  it('compte les messages envoyés comme des contacts, et une occurrence en rendez-vous comme une réponse', async () => {
    const [c] = await t.owner.db
      .insert(instances)
      .values({ slug: 'mes-c', nom: 'Mandat C', type: 'propre' })
      .returning();
    const id = c?.id ?? '';
    await t.owner.db
      .insert(prospectionOccurrences)
      .values([occurrence(id, 'envoye', DANS), occurrence(id, 'rdv', DANS)]);
    await t.owner.db.insert(salesnavActions).values([
      { instanceId: id, type: 'message_envoye', createdAt: DANS },
      { instanceId: id, type: 'demande_envoyee', createdAt: DANS },
    ]);
    const e = await compterEntonnoir(t.app.db, await instance(id), OBJECTIF_DEFAUT, DEBUT, FIN);
    expect(e.contact).toEqual({ depart: 4, arrivee: 1 });
    const r = await rythmeReel(t.app.db, await instance(id), DEBUT, FIN);
    expect(r).toMatchObject({ mails: 2, demandes: 1, reponses: 1 });
  });

  it('rdv et propositions : affaires ayant atteint l’étape réglée, gagnées et perdues comprises', async () => {
    const daté = (etape: string, j: string) => ({ [etape]: `${j}T09:00:00Z` });
    await t.owner.db.insert(opportunites).values([
      // Étape actuelle qualification : rdv seulement.
      affaire(a, 'qualification', { etapesDates: daté('qualification', '2026-11-10') }),
      // Étape proposition : rdv et proposition.
      affaire(a, 'proposition', { etapesDates: daté('proposition', '2026-11-20') }),
      // Gagnée récurrente : a tout atteint, comptée aussi en signé.
      affaire(a, 'negociation', {
        clos: 'gagne',
        modeFacturation: 'recurrent',
        montant: 3000,
        debutEngagement: '2026-11-25',
        dureeEngagementMois: 12,
        etapesDates: {
          ...daté('qualification', '2026-11-05'),
          ...daté('proposition', '2026-11-12'),
        },
      }),
      // Gagnée spot : rdv et proposition, jamais signée au sens du récurrent.
      affaire(a, 'negociation', {
        clos: 'gagne',
        modeFacturation: 'spot',
        montant: 500,
        etapesDates: {
          ...daté('qualification', '2026-11-06'),
          ...daté('proposition', '2026-11-13'),
        },
      }),
      // Perdue à la qualification : rdv.
      affaire(a, 'qualification', {
        clos: 'perdu',
        etapesDates: daté('qualification', '2026-11-08'),
      }),
      // Détection : n'a rien atteint.
      affaire(a, 'detection'),
      // Qualification atteinte hors période : ignorée.
      affaire(a, 'qualification', { etapesDates: daté('qualification', '2026-09-10') }),
    ]);
    const inst = await instance(a);
    const r = await rythmeReel(t.app.db, inst, DEBUT, FIN);
    expect(r.rdv).toBe(5);
    expect(r.propositions).toBe(3);
    expect(r.signes).toBe(1);

    const objectif = {
      ...OBJECTIF_DEFAUT,
      etapes: { rdv: 'qualification', proposition: 'proposition' },
    };
    const e = await compterEntonnoir(t.app.db, inst, objectif, DEBUT, FIN);
    expect(e.contact).toEqual({ depart: 8, arrivee: 2 });
    expect(e.reponse).toEqual({ depart: 2, arrivee: 5 });
    expect(e.rdv).toEqual({ depart: 5, arrivee: 3 });
    expect(e.proposition).toEqual({ depart: 3, arrivee: 1 });
  });

  it('une étape réglée absente du pipeline ne donne aucune mesure', async () => {
    const objectif = {
      ...OBJECTIF_DEFAUT,
      etapes: { rdv: 'inconnue', proposition: 'proposition' },
    };
    const e = await compterEntonnoir(t.app.db, await instance(a), objectif, DEBUT, FIN);
    expect(e.reponse).toBeUndefined();
    expect(e.rdv).toBeUndefined();
    expect(e.proposition).toBeDefined();
  });

  it('affairesRecurrentes : seules les affaires récurrentes gagnées, de cette instance', async () => {
    await t.owner.db.insert(opportunites).values([
      affaire(b, 'negociation', {
        clos: 'gagne',
        modeFacturation: 'recurrent',
        montant: 9999,
        debutEngagement: '2026-10-01',
      }),
      affaire(a, 'negociation', { modeFacturation: 'recurrent', montant: 1234 }),
    ]);
    const liste = await affairesRecurrentes(t.app.db, await instance(a));
    expect(liste).toEqual([
      { montant: 3000, debutEngagement: '2026-11-25', dureeEngagementMois: 12 },
    ]);
  });

  it('quotaSalesnav : le quota réglé, sinon celui par défaut', async () => {
    expect(await quotaSalesnav(t.app.db, await instance(a))).toBe(8);
    await withInstance(t.app.db, a, (tx) =>
      tx.insert(salesnavReglages).values({ instanceId: a, quotaJour: 12 }),
    );
    expect(await quotaSalesnav(t.app.db, await instance(a))).toBe(12);
    expect(await quotaSalesnav(t.app.db, await instance(b))).toBe(8);
  });
});
