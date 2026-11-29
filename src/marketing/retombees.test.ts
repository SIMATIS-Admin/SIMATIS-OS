import { eq, getTableName } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { contacts, opportunites, rdvContacts, rendezVous } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import {
  createInstance,
  getInstanceBySlug,
  purgeInstance,
  setModule,
} from '../instances/service.js';
import { decaler, jourDe } from '../pilotage/realisees.js';
import { marketingPhotos, marketingReactions, marketingSemainesLancees } from './schema.js';

type Reaction = {
  id: string;
  nom: string;
  publication: { theme: string };
  opportuniteId: string | null;
  rdv: boolean;
};
type Vue = {
  compteurs: { publications: number; personnes: number; auRadar: number; rdv: number };
  themes: { theme: string; publications: number; reactions: number; rdv: number }[];
  reactions: Reaction[];
  publications: { id: string }[];
};

const aujourdhui = jourDe(new Date());

describe('Marketing : retombées', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let moi: Instance;
  let publicationId: string;
  const url = (chemin: string) => `/api/i/moi/marketing${chemin}`;
  const api = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', u: string, payload?: object) =>
    app.inject({ method, url: u, ...(payload ? { payload } : {}) });
  const vue = async () => (await api('GET', url('/retombees'))).json<Vue>();
  const noter = (corps: object = {}) =>
    api('POST', url('/reactions'), {
      publicationId,
      nom: 'Exemple',
      prenom: 'Claire',
      entreprise: 'Atelier Fictif',
      type: 'commentaire',
      ...corps,
    });
  const dans = <T>(f: Parameters<typeof withInstance<T>>[2]) => withInstance(t.app.db, moi.id, f);

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'moi', nom: 'Mon activité', type: 'propre' });
    await setModule(t.owner.db, 'moi', 'marketing', true);
    app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test', lectureRole: t.lectureRole });
    await app.ready();
    moi = (await getInstanceBySlug(t.app.db, 'moi'))!;
    await api('PUT', url(`/publications/${aujourdhui}/import`), { texte: 'Texte fictif' });
    publicationId = (await api('GET', url(`?semaine=${aujourdhui}`))).json<{
      publications: { id: string; jour: string }[];
    }>().publications[0]?.id as string;
    // Le week-end, la vue montre la semaine suivante : on lit l'identifiant aux retombées.
    publicationId ??= (await vue()).publications[0]!.id;
    await api('PATCH', url(`/publications/${publicationId}`), { publiee: true });
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });

  it('note une réaction et la compte', async () => {
    expect((await noter()).statusCode).toBe(200);
    await noter({ type: 'aime' });
    const v = await vue();
    expect(v.compteurs).toEqual({ publications: 1, personnes: 1, auRadar: 0, rdv: 0 });
    expect(v.themes).toEqual([{ theme: 'Ma publication', publications: 1, reactions: 2, rdv: 0 }]);
    expect(v.reactions).toHaveLength(2);
  });

  it('refuse une publication inconnue et un nom vide', async () => {
    expect((await noter({ publicationId: crypto.randomUUID() })).statusCode).toBe(400);
    expect((await noter({ nom: ' ' })).statusCode).toBe(400);
  });

  it('envoie au Radar sans doublon, pour toutes les réactions de la personne', async () => {
    const [a, b] = (await vue()).reactions;
    const envoyer = (id: string) => api('POST', url(`/reactions/${id}/radar`));
    expect((await envoyer(a!.id)).statusCode).toBe(200);
    expect((await envoyer(a!.id)).statusCode).toBe(200);
    expect((await envoyer(b!.id)).statusCode).toBe(200);
    const affaires = await dans((tx) => tx.select().from(opportunites));
    expect(affaires).toMatchObject([
      { origine: 'Publication LinkedIn', radarCanalManuel: 'LinkedIn' },
    ]);
    expect(await dans((tx) => tx.select().from(contacts))).toHaveLength(1);
    const v = await vue();
    expect(v.compteurs.auRadar).toBe(1);
    expect(v.reactions.every((r) => r.opportuniteId === affaires[0]!.id)).toBe(true);
  });

  it('compte une seule fois la même personne, au Radar ou pas encore', async () => {
    await noter();
    expect((await vue()).compteurs.personnes).toBe(1);
    const nouvelle = (await vue()).reactions.find((r) => !r.opportuniteId)!;
    await api('DELETE', url(`/reactions/${nouvelle.id}`));
  });

  it('propose d’abord les publications déjà publiées', async () => {
    await api('PUT', url('/publications/2099-01-05/import'), { texte: 'À venir' });
    expect((await vue()).publications[0]?.id).toBe(publicationId);
  });

  it('réutilise le contact connu et son affaire ouverte', async () => {
    await noter({ prenom: 'claire', nom: 'EXEMPLE', entreprise: 'atelier fictif' });
    const nouvelle = (await vue()).reactions.find((r) => !r.opportuniteId)!;
    await api('POST', url(`/reactions/${nouvelle.id}/radar`));
    expect(await dans((tx) => tx.select().from(opportunites))).toHaveLength(1);
    expect(await dans((tx) => tx.select().from(contacts))).toHaveLength(1);
  });

  it('attribue le rendez-vous obtenu après la réaction à la première seulement', async () => {
    const [contact] = await dans((tx) => tx.select().from(contacts));
    const poser = async (eventId: string, jour: string) =>
      dans(async (tx) => {
        const [r] = await tx
          .insert(rendezVous)
          .values({
            instanceId: moi.id,
            eventId,
            statut: 'rdv',
            debut: new Date(`${jour}T10:00:00Z`),
          })
          .returning();
        await tx
          .insert(rdvContacts)
          .values({ instanceId: moi.id, rendezVousId: r!.id, contactId: contact!.id });
      });
    await poser('os:avant', decaler(aujourdhui, -10));
    expect((await vue()).compteurs.rdv).toBe(0);
    await poser('os:apres', decaler(aujourdhui, 3));
    const v = await vue();
    expect(v.compteurs.rdv).toBe(1);
    expect(v.reactions.filter((r) => r.rdv)).toHaveLength(1);
    expect(v.themes[0]?.rdv).toBe(1);
  });

  it('retire une réaction saisie par erreur, sans toucher au Radar', async () => {
    const [premiere] = (await vue()).reactions;
    expect((await api('DELETE', url(`/reactions/${premiere!.id}`))).statusCode).toBe(200);
    expect((await vue()).reactions).toHaveLength(2);
    expect(
      await dans((tx) => tx.select().from(opportunites).where(eq(opportunites.instanceId, moi.id))),
    ).toHaveLength(1);
  });

  it('la purge de l’instance emporte aussi les données Marketing', async () => {
    await api('PUT', url(`/publications/${publicationId}/photo`), {
      typeMime: 'image/png',
      imageBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64'),
    });
    await dans((tx) =>
      tx.insert(marketingSemainesLancees).values({ instanceId: moi.id, semaine: '2099-01-05' }),
    );
    await purgeInstance(t.owner.db, 'moi');
    for (const table of [marketingReactions, marketingPhotos, marketingSemainesLancees]) {
      const { rows } = await t.owner.pool.query<{ n: number }>(
        `select count(*)::int as n from ${getTableName(table)}`,
      );
      expect(rows[0]?.n, getTableName(table)).toBe(0);
    }
  });
});
