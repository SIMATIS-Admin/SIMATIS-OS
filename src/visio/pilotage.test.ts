import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { rendezVous } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { cloturerAbandonnees } from './enregistrement.js';
import type { Direct } from './pilotage.js';
import { enregistrementsVisio } from './schema.js';

describe('Piloter Autis depuis l’OS', () => {
  let t: TestApp;
  let app: ReturnType<typeof buildApp>;
  let siege: Instance;
  let numero = 0;

  const tx = <T>(fn: Parameters<typeof withInstance<T>>[2]) => withInstance(t.app.db, siege.id, fn);
  const appel = async <T>(method: 'GET' | 'POST' | 'PUT', chemin: string, payload?: object) => {
    const r = await app.inject({
      method,
      url: `/api/i/siege/visio/${chemin}`,
      ...(payload ? { payload } : {}),
    });
    return { code: r.statusCode, corps: (r.body ? r.json() : null) as T };
  };
  const rdv = (id: string, suite: string) => `rendez-vous/${encodeURIComponent(id)}/${suite}`;
  const direct = async (id: string) =>
    (await appel<{ direct: Direct | null }>('GET', rdv(id, 'direct'))).corps.direct;
  const commander = async (id: string, commande: string) =>
    (await appel<{ direct: Direct | null }>('POST', rdv(id, 'commande'), { commande })).corps
      .direct;
  // Ce qu'Autis dit toutes les deux secondes pendant qu'il enregistre.
  const signe = async (session: string, enPause: boolean, secondes = 12) =>
    (
      await appel<{ statut: string; commande: string | null }>(
        'POST',
        `sessions/${session}/signe`,
        { enPause, secondes },
      )
    ).corps;
  const enCours = async (avecSigne = true) => {
    const id = `os:pilote-${++numero}`;
    await tx((x) =>
      x.insert(rendezVous).values({
        instanceId: siege.id,
        eventId: id,
        titre: 'V - Acme Fictive x Siège',
        debut: new Date(),
        fin: new Date(Date.now() + 3_600_000),
      }),
    );
    const { corps } = await appel<{ id: string }>('POST', 'sessions', { rdvId: id });
    if (avecSigne) await signe(corps.id, false);
    return { id, session: corps.id };
  };
  const modifier = (session: string, valeurs: Partial<typeof enregistrementsVisio.$inferInsert>) =>
    tx((x) =>
      x
        .update(enregistrementsVisio)
        .set(valeurs)
        .where(
          and(eq(enregistrementsVisio.instanceId, siege.id), eq(enregistrementsVisio.id, session)),
        ),
    );

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'essai' });
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });

  it('dit ce qu’Autis enregistre, depuis combien de temps et ce qui s’écrit', async () => {
    const { id, session } = await enCours();
    await signe(session, false, 65);
    await appel('PUT', `sessions/${session}/morceaux/autres/0`, {
      texte: 'Le quatorze nous irait bien.',
      debutMs: 0,
    });
    expect(await direct(id)).toEqual({
      id: session,
      statut: 'en_cours',
      enPause: false,
      pilotable: true,
      commande: null,
      secondes: 65,
      texte: 'Autres : Le quatorze nous irait bien.',
    });
    expect(await direct('os:jamais-enregistre')).toBeNull();
  });

  it('la pause n’est affichée qu’une fois Autis en pause', async () => {
    const { id, session } = await enCours();
    expect(await commander(id, 'pause')).toMatchObject({ enPause: false, commande: 'pause' });
    expect(await signe(session, false)).toEqual({ statut: 'en_cours', commande: 'pause' });
    expect(await signe(session, true)).toEqual({ statut: 'en_cours', commande: null });
    expect(await direct(id)).toMatchObject({ enPause: true, commande: null });

    await commander(id, 'reprendre');
    expect((await signe(session, true)).commande).toBe('reprendre');
    expect((await signe(session, false)).commande).toBeNull();
    expect(await direct(id)).toMatchObject({ enPause: false, commande: null });
  });

  it('l’arrêt tient jusqu’à ce qu’Autis ait tout envoyé', async () => {
    const { id, session } = await enCours();
    await commander(id, 'arreter');
    expect((await signe(session, false)).commande).toBe('arreter');
    expect((await signe(session, false)).commande).toBe('arreter');
    await appel('POST', `sessions/${session}/fin`, {});
    expect(await direct(id)).toMatchObject({ statut: 'transcrit', commande: null });
    // Rien ne tourne plus : la commande n'a pas d'effet, et Autis n'en reçoit plus.
    expect(await commander(id, 'pause')).toMatchObject({ statut: 'transcrit', commande: null });
    expect(await signe(session, true)).toEqual({ statut: 'transcrit', commande: null });
    expect(await direct(id)).toMatchObject({ enPause: false });
  });

  it('une commande sans enregistrement ne fait rien', async () => {
    expect(await commander('os:jamais-enregistre', 'pause')).toBeNull();
    expect((await appel('POST', rdv('os:x', 'commande'), { commande: 'effacer' })).code).toBe(400);
    expect((await appel('POST', 'sessions/pas-un-uuid/signe', { enPause: false })).code).toBe(400);
  });

  it('un Autis ancien, ou qui ne répond plus, ne se pilote pas', async () => {
    const ancien = await enCours(false);
    expect(await direct(ancien.id)).toMatchObject({ statut: 'en_cours', pilotable: false });
    const muet = await enCours();
    await modifier(muet.session, { signeAt: new Date(Date.now() - 30_000) });
    expect(await direct(muet.id)).toMatchObject({ pilotable: false });
  });

  it('quitter arrête l’enregistrement, ou dit qu’il continue', async () => {
    const { id, session } = await enCours();
    const quitter = async (rdvId: string) => (await appel('POST', rdv(rdvId, 'quitter'))).corps;
    expect(await quitter(id)).toEqual({ aRediger: false, enregistrement: 'arrete' });
    expect((await signe(session, false)).commande).toBe('arreter');
    const ancien = await enCours(false);
    expect(await quitter(ancien.id)).toEqual({ aRediger: false, enregistrement: 'continue' });
  });

  it('en pause, l’enregistrement n’est pas clos d’office tant qu’Autis donne signe', async () => {
    const { session } = await enCours();
    const statut = async () =>
      (await appel<{ statut: string }>('GET', `sessions/${session}`)).corps.statut;
    const vieux = new Date(Date.now() - 3_600_000);
    await modifier(session, { dernierMorceauAt: vieux });
    await tx((x) => cloturerAbandonnees(x, new Date()));
    expect(await statut()).toBe('en_cours');
    await modifier(session, { signeAt: vieux });
    await tx((x) => cloturerAbandonnees(x, new Date()));
    expect(await statut()).toBe('clos');
  });
});
