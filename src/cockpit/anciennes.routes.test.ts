import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { configureConnexion } from '../connexions/service.js';
import { contacts, opportunites, taches } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { reglageParDefaut } from '../prospection/campagnes.js';
import { prospectionBrouillons, prospectionCampagnes } from '../prospection/schema.js';
import { modifierRoutine } from '../routines/service.js';
import { writeGoogleAppSecret } from '../secrets.js';
import type { Avant, TriDuCockpit } from './anciennes-service.js';
import { registerCockpitRoutes } from './routes.js';
import type { JourDuCockpit } from './service.js';

// Mardi 12 janvier 2027, 10 h à Paris. Données fictives.
const JOUR = '2027-01-12';
const MIDI = new Date('2027-01-12T11:00:00Z');
const off = (debut: string, fin: string) => ({
  id: `off-${debut}`,
  summary: 'Marc off',
  start: { date: debut },
  end: { date: fin },
});
type Reponse = { tri: TriDuCockpit; avant: Avant };

describe('Cockpit : tâches anciennes', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let secretsDir: string;
  let propre: Instance;
  let mandat: Instance;
  let evenements: unknown[] = [];

  const appel = async <T>(
    method: 'GET' | 'POST',
    url: string,
    payload?: object,
    slug = 'an-propre',
  ) => {
    const r = await app.inject({
      method,
      url: `/api/i/${slug}/cockpit/${url}`,
      ...(payload ? { payload } : {}),
    });
    return { status: r.statusCode, body: r.json<T>() };
  };
  const lire = async () => (await appel<TriDuCockpit>('GET', 'anciennes')).body;
  const decider = async (payload: object) =>
    (await appel<Reponse>('POST', 'anciennes', payload)).body;
  const annuler = (avant: Avant) =>
    appel<TriDuCockpit>('POST', 'anciennes/annuler', { taches: avant });

  const creer = async (
    instance: Instance,
    titre: string,
    v: Partial<typeof taches.$inferInsert> = {},
  ) => {
    const [l] = await withInstance(t.owner.db, instance.id, (tx) =>
      tx
        .insert(taches)
        .values({
          instanceId: instance.id,
          source: 'os',
          sourceId: titre,
          titre,
          canal: 'tache',
          type: 'tache',
          echeance: MIDI,
          createdAt: new Date('2027-01-08T09:00:00Z'),
          ...v,
        })
        .returning({ id: taches.id }),
    );
    return l!.id;
  };
  const tache = async (instance: Instance, id: string) => {
    const [l] = await withInstance(t.owner.db, instance.id, (tx) =>
      tx.select().from(taches).where(eq(taches.id, id)),
    );
    return l!;
  };
  const contact = async (n: number) => {
    const [c] = await withInstance(t.owner.db, mandat.id, (tx) =>
      tx
        .insert(contacts)
        .values({ instanceId: mandat.id, nom: `Contact ${n}`, email: `c${n}@exemple.test` })
        .returning({ id: contacts.id }),
    );
    return c!.id;
  };
  const campagne = async (tacheIds: string[]) =>
    withInstance(t.owner.db, mandat.id, async (tx) => {
      const [c] = await tx
        .insert(prospectionCampagnes)
        .values({
          instanceId: mandat.id,
          mode: 'froid',
          statut: 'relecture',
          reglage: reglageParDefaut(),
        })
        .returning();
      await tx.insert(prospectionBrouillons).values(
        tacheIds.map((tacheId, n) => ({
          instanceId: mandat.id,
          campagneId: c!.id,
          tacheId,
          contactNom: `Prospect ${n}`,
          contactEmail: `prospect-${n}@exemple.test`,
          etat: 'pret' as const,
        })),
      );
      return c!.id;
    });

  beforeAll(async () => {
    t = await setupTestApp();
    const creerInstance = (slug: string, nom: string, type: 'propre' | 'mandat') =>
      createInstance(t.owner.db, { slug, nom, type });
    propre = await creerInstance('an-propre', 'Activité fictive', 'propre');
    mandat = await creerInstance('an-mandat', 'Mandat fictif', 'mandat');
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-anciennes-'));
    await writeGoogleAppSecret(secretsDir, 'GOCSPX-fictif');
    await writeFile(path.join(secretsDir, 'an-propre.google.json'), '{"refresh_token":"r"}');
    await withInstance(t.owner.db, propre.id, (tx) =>
      configureConnexion(tx, { kind: 'agenda', fournisseur: 'google-agenda', reglages: {} }),
    );
    app = Fastify();
    registerCockpitRoutes(app, {
      db: t.app.db,
      connexionDeps: { secretsDir, realWrites: false },
      googleFetch: (url) =>
        Promise.resolve(
          new Response(
            JSON.stringify(
              url.includes('oauth2') ? { access_token: 'jeton-fictif' } : { items: evenements },
            ),
          ),
        ),
      maintenant: () => new Date('2027-01-12T09:00:00Z'),
    });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    evenements = [];
    for (const i of [propre, mandat])
      await withInstance(t.owner.db, i.id, async (tx) => {
        await tx.delete(prospectionCampagnes).where(eq(prospectionCampagnes.instanceId, i.id));
        await tx.delete(taches).where(eq(taches.instanceId, i.id));
        await tx.delete(opportunites).where(eq(opportunites.instanceId, i.id));
        await tx.delete(contacts).where(eq(contacts.instanceId, i.id));
      });
  });

  it('en congé, le tri prépare le prochain jour travaillé', async () => {
    const vieille = { echeanceChoisie: true, createdAt: new Date('2026-10-20T09:00:00Z') };
    await creer(propre, 'Rappeler le notaire fictif', {
      ...vieille,
      echeance: new Date('2027-01-15T11:00:00Z'),
    });
    expect(await lire()).toMatchObject({ jour: JOUR, aRegarder: [] });
    evenements = [off('2027-01-12', '2027-01-15')];
    const tri = await lire();
    expect(tri).toMatchObject({ jour: '2027-01-15', garderPour: '2027-01-18' });
    expect(tri.aRegarder.map((x) => x.titre)).toEqual(['Rappeler le notaire fictif']);
  });

  it('rendre à la campagne met la tâche de côté, sans toucher au mail ; annuler rend sa date', async () => {
    const froide = await creer(mandat, 'Relance à froid (MAIL), touche 2 : Ana Fictive', {
      canal: 'email',
      type: 'email',
    });
    const autre = await creer(propre, 'Tâche du jour');
    await campagne([froide]);
    expect((await lire()).froides).toBe(1);

    const { tri, avant } = await decider({ decision: 'campagne' });
    expect(tri.froides).toBe(0);
    expect(avant).toEqual([
      { slug: 'an-mandat', id: froide, echeance: MIDI.toISOString(), choisie: false },
    ]);
    expect(await tache(mandat, froide)).toMatchObject({
      echeance: null,
      echeanceChoisie: true,
      faitAt: null,
    });
    expect((await tache(propre, autre)).echeance).toEqual(MIDI);
    const [mail] = await withInstance(t.owner.db, mandat.id, (tx) =>
      tx.select().from(prospectionBrouillons),
    );
    expect(mail?.tacheId).toBe(froide);

    // Double clic : plus rien à rendre.
    expect((await decider({ decision: 'campagne' })).avant).toEqual([]);
    expect((await annuler(avant)).body.froides).toBe(1);
    expect(await tache(mandat, froide)).toMatchObject({ echeance: MIDI, echeanceChoisie: false });
  });

  it('étale les contacts : affaires avancées d’abord, congé sauté, jours déjà pris respectés', async () => {
    await withInstance(t.owner.db, mandat.id, async (tx) => {
      await configureConnexion(tx, { kind: 'messagerie', fournisseur: 'gmail', reglages: {} });
      await modifierRoutine(tx, 'quotidienne', { actif: true, params: { aRelire: 2 } });
    });
    evenements = [off('2027-01-13', '2027-01-14')];
    const mail = { canal: 'email', type: 'email' } as const;
    const ids: string[] = [];
    for (let n = 0; n < 5; n += 1)
      ids.push(
        await creer(mandat, `Relancer ${n}`, {
          ...mail,
          contactId: await contact(n),
          echeance: new Date(`2027-01-12T1${n}:00:00Z`),
        }),
      );
    // Le dernier de la file tient à une affaire en proposition : il passe devant.
    await withInstance(t.owner.db, mandat.id, async (tx) => {
      const [o] = await tx
        .insert(opportunites)
        .values({
          instanceId: mandat.id,
          source: 'os',
          sourceId: 'o',
          titre: 'Affaire fictive',
          etape: 'proposition',
        })
        .returning({ id: opportunites.id });
      await tx.update(taches).set({ opportuniteId: o!.id }).where(eq(taches.id, ids[4]!));
    });
    // Jeudi porte déjà une relance.
    await creer(mandat, 'Relancer jeudi', {
      ...mail,
      contactId: await contact(9),
      echeance: new Date('2027-01-14T11:00:00Z'),
    });

    expect((await lire()).contacts).toEqual([
      {
        espace: 'an-mandat',
        nom: 'Mandat fictif',
        n: 5,
        parJour: 2,
        jours: 3,
        jusquAu: '2027-01-15',
        claude: true,
      },
    ]);
    const { tri, avant } = await decider({ decision: 'etaler' });
    expect(tri.contacts).toEqual([]);
    const jours = [];
    for (const id of ids)
      jours.push((await tache(mandat, id)).echeance?.toISOString().slice(0, 10));
    expect(jours).toEqual([JOUR, '2027-01-14', '2027-01-15', '2027-01-15', JOUR]);
    expect(avant.map((a) => a.id).sort()).toEqual([ids[1], ids[2], ids[3]].sort());

    await annuler(avant);
    expect((await lire()).contacts[0]?.n).toBe(5);
  });

  it('passer en revue : garder, mettre de côté, et rien si la tâche n’est plus à trier', async () => {
    const vieille = { echeance: new Date('2026-12-15T08:30:00Z') };
    const a = await creer(propre, 'Ranger le bureau fictif', vieille);
    const b = await creer(mandat, 'Appeler la fournisseuse', { ...vieille, avecHeure: true });
    const tri = await lire();
    expect(tri.garderPour).toBe('2027-01-13');
    expect(tri.aRegarder.map((x) => [x.slug, x.id, x.nom])).toEqual([
      ['an-propre', a, 'Activité fictive'],
      ['an-mandat', b, 'Mandat fictif'],
    ]);
    const garde = await decider({ decision: 'garder', tache: { slug: 'an-mandat', id: b } });
    expect(garde.tri.aRegarder.map((x) => x.id)).toEqual([a]);
    // Son heure, 9 h 30 à Paris, reste la même.
    expect((await tache(mandat, b)).echeance?.toISOString()).toBe('2027-01-13T08:30:00.000Z');
    const cote = await decider({ decision: 'cote', tache: { slug: 'an-propre', id: a } });
    expect(cote.tri.aRegarder).toEqual([]);
    expect(await tache(propre, a)).toMatchObject({ echeance: null, faitAt: null });
    expect(
      (await decider({ decision: 'cote', tache: { slug: 'an-propre', id: a } })).avant,
    ).toEqual([]);
  });

  it('refuse une décision inconnue, une tâche absente, et un autre espace que Mon activité', async () => {
    expect((await appel('POST', 'anciennes', { decision: 'supprimer' })).status).toBe(400);
    expect((await appel('POST', 'anciennes', { decision: 'garder' })).status).toBe(400);
    expect((await appel('GET', 'anciennes', undefined, 'an-mandat')).status).toBe(404);
  });

  it('le jour dit combien de tâches sont anciennes, et compte les mails dans la campagne', async () => {
    const froide = await creer(mandat, 'Relance à froid (MAIL), touche 2 : Ana Fictive', {
      canal: 'email',
      type: 'email',
    });
    await creer(propre, 'Tâche du jour');
    const id = await campagne([froide]);
    const jour = async () => (await appel<JourDuCockpit>('GET', `jour?jour=${JOUR}`)).body;
    const campagnes = [{ id, espace: 'an-mandat', n: 1 }];
    expect(await jour()).toMatchObject({ anciennes: 1, attente: { campagnes } });
    await decider({ decision: 'campagne' });
    expect(await jour()).toMatchObject({ anciennes: 0, attente: { campagnes } });
  });
});
