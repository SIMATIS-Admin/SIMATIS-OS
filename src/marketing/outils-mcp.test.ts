import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { entreprises } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, getInstanceBySlug, setModule } from '../instances/service.js';
import { createToken } from '../mcp/tokens.js';
import { executions } from '../routines/schema.js';
import { demanderExecution, listerRoutines, modifierRoutine } from '../routines/service.js';
import { lundiDe, type ContenuPlan } from './contenu.js';
import { marketingDemandes, marketingPlans, marketingPublications } from './schema.js';
import { decaler, jourDe } from '../pilotage/realisees.js';

type Contexte = {
  mode: 'plan' | 'semaine';
  jours: { jour: string; theme: { nom: string } | null; repli: boolean }[];
  recentes: { jour: string }[];
};
type Depot = { deposees: string[]; ignorees: { jour: string; raison: string }[] };

// La semaine qui suit celle d'aujourd'hui : c'est celle que la routine prépare.
const lundi = decaler(lundiDe(jourDe(new Date())), 7);
const jours = [0, 1, 2, 3, 4].map((n) => decaler(lundi, n));
const mois = [...new Set(jours.map((j) => j.slice(0, 7)))];
const plan: ContenuPlan = {
  cible: 'Dirigeants fictifs',
  objectif: 'Des rendez-vous',
  debut: jours[0]!,
  fin: jours[4]!,
  themes: [{ nom: 'Terrain', message: 'Une scène', jour: 1, mois }],
};
const proposition = (jour: string, texte = 'Texte fictif') => ({
  jour,
  theme: 'Terrain',
  texte,
  visuel: null,
  sources: [],
  aVerifier: [],
  matiere: '',
});

describe('Marketing : outils de la routine', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let moi: Instance;
  let client: Client;
  let mandat: Client;
  let executionId: string;
  const appeler = async (c: Client, name: string, args: object) => {
    const r = (await c.callTool({ name, arguments: { ...args } })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    const texte = r.content[0]?.text ?? '';
    return { erreur: r.isError === true, texte, json: <T>() => JSON.parse(texte) as T };
  };
  const dans = <T>(f: Parameters<typeof withInstance<T>>[2]) => withInstance(t.app.db, moi.id, f);

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'moi', nom: 'Mon activité', type: 'propre' });
    await createInstance(t.owner.db, { slug: 'mandat', nom: 'Mandat fictif', type: 'mandat' });
    await setModule(t.owner.db, 'moi', 'marketing', true);
    app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test', lectureRole: t.lectureRole });
    const base = await app.listen({ host: '127.0.0.1', port: 0 });
    const connecter = async (slug: string) => {
      const i = await getInstanceBySlug(t.app.db, slug);
      const { token } = await createToken(t.owner.db, {
        nom: slug,
        portee: 'instance',
        instanceId: i!.id,
      });
      const c = new Client({ name: 'test', version: '0' });
      await c.connect(
        new StreamableHTTPClientTransport(new URL('/mcp', base), {
          requestInit: { headers: { Authorization: `Bearer ${token}` } },
        }),
      );
      return c;
    };
    client = await connecter('moi');
    mandat = await connecter('mandat');
    moi = (await getInstanceBySlug(t.app.db, 'moi'))!;
    await dans(async (tx) => {
      await listerRoutines(tx);
      await modifierRoutine(tx, 'marketing', { actif: true });
      executionId = (await demanderExecution(tx, 'marketing', 'pilote')).id;
      await tx.update(executions).set({ statut: 'en_cours' }).where(eq(executions.id, executionId));
      await tx.insert(entreprises).values({ instanceId: moi.id, nom: 'Fonderie Témoin' });
    });
  });
  afterAll(async () => {
    await client.close();
    await mandat.close();
    await app.close();
    await t.drop();
  });

  it('refuse hors du module', async () => {
    const r = await appeler(mandat, 'marketing_contexte', { executionId });
    expect(r.erreur).toBe(true);
    expect(r.texte).toContain('Pas de marketing');
  });

  it('sans plan : l’applique à relire, puis prépare la semaine dans le même passage', async () => {
    await dans((tx) =>
      tx.insert(marketingDemandes).values({ instanceId: moi.id, semaine: lundi, plan: true }),
    );
    const c = await appeler(client, 'marketing_contexte', { executionId });
    expect(c.json<Contexte>()).toMatchObject({ mode: 'plan', jours: [] });
    const r = await appeler(client, 'marketing_deposer_plan', { executionId, plan });
    expect(r.json()).toMatchObject({ depose: 'actif' });
    expect(await dans((tx) => tx.select().from(marketingPlans))).toMatchObject([
      { statut: 'actif', aRelire: true },
    ]);
    const apres = (await appeler(client, 'marketing_contexte', { executionId })).json<Contexte>();
    expect(apres.mode).toBe('semaine');
    expect(apres.jours).toHaveLength(5);
  });

  it('ne remplace jamais un plan existant : le nouveau reste un brouillon', async () => {
    await dans((tx) => tx.update(marketingDemandes).set({ plan: true }));
    const r = await appeler(client, 'marketing_deposer_plan', {
      executionId,
      plan: { ...plan, cible: 'Autre cible' },
    });
    expect(r.json()).toMatchObject({ depose: 'brouillon' });
    const rows = await dans((tx) => tx.select().from(marketingPlans));
    expect(rows.map((p) => [p.statut, p.contenu.cible]).sort()).toEqual([
      ['actif', 'Dirigeants fictifs'],
      ['brouillon', 'Autre cible'],
    ]);
  });

  it('prépare les jours libres de la semaine, avec le repli signalé', async () => {
    await dans(async (tx) => {
      await tx.insert(marketingPublications).values({
        instanceId: moi.id,
        jour: jours[2]!,
        texte: 'Le mien',
        origine: 'importee',
      });
    });
    const c = (await appeler(client, 'marketing_contexte', { executionId })).json<Contexte>();
    expect(c.mode).toBe('semaine');
    expect(c.jours.map((j) => j.jour)).toEqual(jours.filter((_, n) => n !== 2));
    expect(c.jours[0]).toMatchObject({ theme: { nom: 'Terrain' }, repli: false });
    expect(c.jours[1]).toMatchObject({ repli: true });
    expect(c.recentes).toMatchObject([{ jour: jours[2] }]);
  });

  it('dépose sans rien écraser et signale les noms de la base', async () => {
    const r = await appeler(client, 'marketing_deposer_publications', {
      executionId,
      publications: [
        proposition(jours[0]!, 'Chez FONDERIE TÉMOIN, tout a changé.'),
        proposition(jours[1]!),
        proposition(jours[2]!),
        proposition(decaler(jours[4]!, 7)),
      ],
    });
    expect(r.json<Depot>()).toMatchObject({
      deposees: [jours[0], jours[1]],
      ignorees: [{ jour: jours[2] }, { jour: decaler(jours[4]!, 7) }],
    });
    const rows = await dans((tx) =>
      tx.select().from(marketingPublications).orderBy(marketingPublications.jour),
    );
    expect(rows.map((p) => p.texte)).toContain('Le mien');
    expect(rows[0]?.aVerifier).toEqual(['Cite un nom présent dans votre base : Fonderie Témoin']);
    expect(rows[1]?.aVerifier).toEqual(['Thème de remplacement : aucun thème prévu ce jour-là']);
  });

  it('ignore une demande restée en attente quand le passage est planifié', async () => {
    await dans(async (tx) => {
      await tx.insert(marketingDemandes).values({ instanceId: moi.id, plan: true });
      await tx
        .update(executions)
        .set({ demandePar: 'planification' })
        .where(eq(executions.id, executionId));
    });
    const c = await appeler(client, 'marketing_contexte', { executionId });
    expect(c.json<Contexte>().mode).toBe('semaine');
  });
});
