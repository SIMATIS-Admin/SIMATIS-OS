import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { contacts } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import { instances, type Instance } from '../instances/schema.js';
import { createInstance, getInstanceBySlug } from '../instances/service.js';
import { createToken } from '../mcp/tokens.js';
import { concerne } from '../routines/params.js';
import { heurePrevue, planifier } from '../routines/planification.js';
import { executions } from '../routines/schema.js';
import { ecrireObjectif } from './service.js';
import { OBJECTIF_DEFAUT, type ObjectifActivite } from './objectif.js';

const QUATRE = [
  { de: 'contact', valeur: 0.2, source: 'Étude fictive A' },
  { de: 'reponse', valeur: 0.3, source: 'Étude fictive B' },
  { de: 'rdv', valeur: 0.4, source: 'Étude fictive C' },
  { de: 'proposition', valeur: 0.5, source: 'Étude fictive D' },
];

describe('Cockpit : taux du secteur proposés par Claude', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let moi: Instance;
  let mandat: Instance;
  let client: Client;
  let clientMandat: Client;
  const appeler = async (c: Client, name: string, args: object = {}) => {
    const r = (await c.callTool({ name, arguments: { ...args } })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    const texte = r.content[0]?.text ?? '';
    return { erreur: r.isError === true, texte, json: <T>() => JSON.parse(texte) as T };
  };
  const objectifStocke = async () => {
    const [i] = await t.owner.db.select().from(instances).where(eq(instances.id, moi.id));
    return i?.config;
  };

  beforeAll(async () => {
    t = await setupTestApp();
    moi = await createInstance(t.owner.db, { slug: 'moi', nom: 'Mon activité', type: 'propre' });
    mandat = await createInstance(t.owner.db, {
      slug: 'mandat',
      nom: 'Mandat fictif',
      type: 'mandat',
    });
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
    clientMandat = await connecter('mandat');
  });

  afterAll(async () => {
    await client.close();
    await clientMandat.close();
    await app.close();
    await t.drop();
  });

  it('la routine ne concerne que Mon activité', () => {
    expect(concerne('objectif', moi)).toBe(true);
    expect(concerne('objectif', mandat)).toBe(false);
  });

  it('n’est jamais planifiée : elle se lance à la demande seulement', async () => {
    for (const jour of ['2026-12-07', '2026-12-08', '2026-12-11', '2026-12-12', '2026-12-13'])
      expect(heurePrevue('objectif', {}, jour)).toBeNull();
    await planifier(t.app.db, new Date('2026-12-11T16:00:00Z'));
    const lignes = await t.owner.db
      .select()
      .from(executions)
      .where(eq(executions.routine, 'objectif'));
    expect(lignes).toEqual([]);
  });

  it('écrit les quatre taux estimés avec leur source, sans toucher au reste de l’objectif', async () => {
    const reglage: ObjectifActivite = {
      ...OBJECTIF_DEFAUT,
      mensuel: 9000,
      panierDefaut: 3000,
      dateCible: '2027-06-01',
      tempsUnitaire: { mail: 7, demande: 2, publication: 15 },
    };
    await ecrireObjectif(t.app.db, moi, reglage);
    await t.owner.db
      .update(instances)
      .set({ config: { ...(await objectifStocke()), modules: ['cerveau'] } })
      .where(eq(instances.id, moi.id));

    const r = await appeler(client, 'proposer_taux_entonnoir', { taux: QUATRE });
    expect(r.erreur).toBe(false);

    const config = await objectifStocke();
    expect(config?.modules).toEqual(['cerveau']);
    expect(config?.objectif).toMatchObject({
      mensuel: 9000,
      panierDefaut: 3000,
      dateCible: '2027-06-01',
      tempsUnitaire: { mail: 7, demande: 2, publication: 15 },
    });
    expect(config?.objectif?.taux).toEqual(QUATRE.map((x) => ({ ...x, origine: 'estime' })));
  });

  it('ne remplace jamais un taux saisi par le pilote', async () => {
    const actuel = (await objectifStocke())?.objectif;
    await ecrireObjectif(t.app.db, moi, {
      ...OBJECTIF_DEFAUT,
      ...actuel,
      taux: [{ de: 'rdv', valeur: 0.25, origine: 'saisi' }],
    });
    const r = await appeler(client, 'proposer_taux_entonnoir', {
      taux: QUATRE.map((x) => ({ ...x, valeur: 0.1 })),
    });
    expect(r.erreur).toBe(false);
    expect(r.json<{ ignores: string[] }>().ignores).toEqual(['rdv']);
    const taux = (await objectifStocke())?.objectif?.taux ?? [];
    expect(taux.find((x) => x.de === 'rdv')).toEqual({ de: 'rdv', valeur: 0.25, origine: 'saisi' });
    expect(taux.filter((x) => x.origine === 'estime').map((x) => x.de)).toEqual([
      'contact',
      'reponse',
      'proposition',
    ]);
  });

  it('refuse une valeur hors de ]0 ; 1], et les étapes manquantes ou en double', async () => {
    const avant = (await objectifStocke())?.objectif;
    for (const taux of [
      QUATRE.map((x, k) => (k === 0 ? { ...x, valeur: 1.2 } : x)),
      QUATRE.map((x, k) => (k === 0 ? { ...x, valeur: 0 } : x)),
      QUATRE.slice(0, 3),
      QUATRE.map((x) => ({ ...x, de: 'contact' })),
      QUATRE.map((x, k) => (k === 3 ? { ...x, de: 'signe' } : x)),
    ]) {
      const r = await appeler(client, 'proposer_taux_entonnoir', { taux });
      expect(r.erreur).toBe(true);
    }
    expect((await objectifStocke())?.objectif).toEqual(avant);
  });

  it('refuse hors de Mon activité', async () => {
    const r = await appeler(clientMandat, 'proposer_taux_entonnoir', { taux: QUATRE });
    expect(r.erreur).toBe(true);
    expect((await appeler(clientMandat, 'contexte_objectif')).erreur).toBe(true);
  });

  it('contexte_objectif : réglages, mesures sur 180 jours et rythme, sans aucun nom', async () => {
    await withInstance(t.app.db, moi.id, (tx) =>
      tx.insert(contacts).values({ instanceId: moi.id, nom: 'Dirigeante Témoin' }),
    );
    const actuel = (await objectifStocke())?.objectif;
    await ecrireObjectif(t.app.db, moi, {
      ...OBJECTIF_DEFAUT,
      ...actuel,
      exceptionnels: [{ mois: '2026-12', montant: 500, libelle: 'Formation Témoin' }],
    });
    const r = await appeler(client, 'contexte_objectif');
    expect(r.erreur).toBe(false);
    expect(r.texte).not.toMatch(/Témoin|Mon activité/);
    // Le modèle peut lire le web : aucun montant en euros ni texte venu du web ne lui est rendu.
    expect(r.texte).not.toMatch(/mensuel|panier|montant|recurrent|source|Étude fictive/i);
    const c = r.json<{
      reglages: { dureeMoyenneMois: number; taux: { de: string; origine: string }[] };
      mandatsActifs: number;
      mesures: Record<string, { depart: number; arrivee: number }>;
      activite: { mails: number };
      jours: number;
      rythme: unknown;
    }>();
    expect(c.jours).toBe(180);
    expect(c.reglages.dureeMoyenneMois).toBe(12);
    expect(c.mandatsActifs).toBe(0);
    expect(c.reglages.taux.map((x) => x.origine)).toContain('saisi');
    expect(c.mesures.contact).toEqual({ depart: 0, arrivee: 0 });
    expect(c.activite.mails).toBe(0);
    expect(c.rythme).not.toBeNull();
  });
});
