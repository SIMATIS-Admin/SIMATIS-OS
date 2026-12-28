import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { insererFiche } from '../../test/fiche-base.js';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { contacts, taches } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import { seedDemoIfEmpty } from '../demo/seed.js';
import { getInstanceBySlug } from '../instances/service.js';
import { createToken } from '../mcp/tokens.js';
import { creerCampagneRelance, lireCampagne, reglageParDefaut } from './campagnes.js';
import { demanderReformulation, demarrerCampagne, deposerBrouillons } from './redaction.js';
import {
  CONSIGNES_FROID,
  CONSIGNES_REDACTION,
  CONSIGNES_REFORMULATION,
  CONSIGNES_REPONSE,
} from './outils-mcp.js';
import { creerCampagneReponse } from './reponses.js';
import { sujets } from '../inbox/schema.js';
import { prospectionBrouillons, prospectionCampagnes, prospectionOccurrences } from './schema.js';
import { creerCampagneFroid } from './froid.js';

type TextResult = { isError?: boolean; content: { type: string; text: string }[] };

describe('Outils MCP de rédaction de campagne', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let client: Client;
  let instanceId: string;

  const call = async (name: string, args: Record<string, unknown>) => {
    const r = (await client.callTool({ name, arguments: args })) as TextResult;
    const text = r.content[0]?.text ?? '';
    return { isError: r.isError === true, text, json: <T>() => JSON.parse(text) as T };
  };

  beforeAll(async () => {
    t = await setupTestApp();
    await seedDemoIfEmpty(t.owner.db);
    app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test', lectureRole: t.lectureRole });
    const base = await app.listen({ host: '127.0.0.1', port: 0 });
    // « demo » est un mandat prospect : ses connexions fictives sont acceptées.
    const instance = await getInstanceBySlug(t.app.db, 'demo');
    if (!instance) throw new Error('instance de démonstration');
    instanceId = instance.id;
    const { token } = await createToken(t.owner.db, {
      nom: 'campagne',
      portee: 'instance',
      instanceSlug: 'demo',
    });
    client = new Client({ name: 'test', version: '0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', base), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
  });
  afterAll(async () => {
    await client.close();
    await app.close();
    await t.drop();
  });

  async function campagneDe(noms: string[], reglage = reglageParDefaut()) {
    const ids: string[] = [];
    for (const nom of noms) {
      const [c] = await t.owner.db
        .insert(contacts)
        .values({
          instanceId,
          nom,
          fonction: 'Directeur',
          email: `${nom.toLowerCase()}@exemple.test`,
        })
        .returning({ id: contacts.id });
      const [tc] = await t.owner.db
        .insert(taches)
        .values({
          instanceId,
          titre: `Relancer ${nom}`,
          canal: 'email',
          contactId: c!.id,
          notes: 'Recommandé par un partenaire',
        })
        .returning({ id: taches.id });
      ids.push(tc!.id);
    }
    const r = await withInstance(t.app.db, instanceId, async (tx) => {
      const created = await creerCampagneRelance(tx, { tacheIds: ids, reglage });
      await demarrerCampagne(tx, created.campagneId);
      return created;
    });
    return r.campagneId;
  }
  const lire = (id: string) => withInstance(t.app.db, instanceId, (tx) => lireCampagne(tx, id));

  it('expose campagne_contexte et campagne_deposer', async () => {
    const noms = (await client.listTools()).tools.map((x) => x.name);
    expect(noms).toContain('campagne_contexte');
    expect(noms).toContain('campagne_deposer');
  });

  it('campagne_contexte renvoie contact, tâche, consignes et 3 créneaux par brouillon', async () => {
    const id = await campagneDe(['Alice', 'Bruno']);
    const r = await call('campagne_contexte', { campagneId: id });
    expect(r.isError).toBe(false);
    const c = r.json<{
      consignes: string;
      creneauxDemandes: boolean;
      brouillons: {
        id: string;
        contact: { nom: string; fonction: string };
        tache: { notes: string };
        touche: number;
        creneaux: string[];
      }[];
    }>();
    expect(c.consignes).toBe(CONSIGNES_REDACTION);
    expect(c.creneauxDemandes).toBe(true);
    expect(c.brouillons.map((b) => b.contact.nom).sort()).toEqual(['Alice', 'Bruno']);
    expect(c.brouillons[0]).toMatchObject({
      touche: 2,
      contact: { fonction: 'Directeur' },
      tache: { notes: 'Recommandé par un partenaire' },
    });
    for (const b of c.brouillons) expect(b.creneaux).toHaveLength(3);
    expect(new Set(c.brouillons.flatMap((b) => b.creneaux)).size).toBe(6);
  });

  it('sans créneaux demandés, aucun créneau n’est donné', async () => {
    const id = await campagneDe(['Carole'], { ...reglageParDefaut(), creneaux: false });
    const c = (await call('campagne_contexte', { campagneId: id })).json<{
      brouillons: { creneaux: string[] }[];
    }>();
    expect(c.brouillons[0]?.creneaux).toEqual([]);
  });

  it('le style demandé par Marc s’ajoute aux consignes, sans les remplacer', async () => {
    const id = await campagneDe(['Denis'], {
      ...reglageParDefaut(),
      style: 'Court, tutoiement, rebondir sur le rendez-vous de mardi',
    });
    const c = (await call('campagne_contexte', { campagneId: id })).json<{ consignes: string }>();
    expect(c.consignes.startsWith(CONSIGNES_REDACTION)).toBe(true);
    expect(c.consignes).toContain('Court, tutoiement, rebondir sur le rendez-vous de mardi');
  });

  it('le style est présenté à Claude comme un texte brut à corriger et à enrichir', async () => {
    const id = await campagneDe(['Denise'], { ...reglageParDefaut(), style: 'Cour, direct' });
    const c = (await call('campagne_contexte', { campagneId: id })).json<{ consignes: string }>();
    expect(c.consignes).toMatch(/corriger/);
    expect(c.consignes).toMatch(/enrichir/);
    expect(c.consignes).toMatch(/sans trahir/);
  });

  it('une reformulation donne à Claude le mail actuel et la demande, pour ce mail seulement', async () => {
    const id = await campagneDe(['Fanny', 'Gaël']);
    const [b1] = (await lire(id)).brouillons;
    await withInstance(t.app.db, instanceId, async (tx) => {
      await deposerBrouillons(
        tx,
        id,
        (await lireCampagne(tx, id)).brouillons.map((b) => ({
          id: b.id,
          objet: `Re: ${b.contactNom}`,
          corps: '<p>Bonjour,</p>',
        })),
      );
      await demanderReformulation(tx, id, b1!.id, 'Sans la phrase sur le prix');
      await demarrerCampagne(tx, id);
    });
    const c = (await call('campagne_contexte', { campagneId: id })).json<{
      consignes: string;
      brouillons: {
        id: string;
        reformulation?: { demande: string; objetActuel: string; corpsActuel: string };
      }[];
    }>();
    expect(c.brouillons).toHaveLength(1);
    expect(c.brouillons[0]!.reformulation).toEqual({
      demande: 'Sans la phrase sur le prix',
      objetActuel: `Re: ${(await lire(id)).brouillons.find((b) => b.id === b1!.id)!.contactNom}`,
      corpsActuel: '<p>Bonjour,</p>',
    });
    expect(c.consignes).toContain(CONSIGNES_REFORMULATION);
  });

  it('sans style, les consignes restent celles du serveur', async () => {
    const id = await campagneDe(['Elsa'], { ...reglageParDefaut(), style: '   ' });
    const c = (await call('campagne_contexte', { campagneId: id })).json<{ consignes: string }>();
    expect(c.consignes).toBe(CONSIGNES_REDACTION);
  });

  it('campagne_deposer enregistre les brouillons nettoyés et passe en relecture', async () => {
    const id = await campagneDe(['Denis']);
    const [b] = (await lire(id)).brouillons;
    const r = await call('campagne_deposer', {
      campagneId: id,
      brouillons: [
        {
          id: b!.id,
          objet: 'Re: Échange',
          corps: '<p>Bonjour Denis,</p><script>x()</script><p>Bien à vous,</p>',
        },
      ],
    });
    expect(r.isError).toBe(false);
    const apres = await lire(id);
    expect(apres.statut).toBe('relecture');
    expect(apres.brouillons[0]?.corps).not.toContain('script');
  });

  it('campagne_deposer refuse un brouillon inconnu', async () => {
    const id = await campagneDe(['Emma']);
    const r = await call('campagne_deposer', {
      campagneId: id,
      brouillons: [{ id: '00000000-0000-4000-8000-000000000009', objet: 'x', corps: '<p>x</p>' }],
    });
    expect(r.isError).toBe(true);
    expect((await lire(id)).statut).toBe('redaction');
  });

  it('campagne_contexte refuse une campagne qui n’attend plus de brouillons', async () => {
    const id = await campagneDe(['Farid']);
    const [b] = (await lire(id)).brouillons;
    await call('campagne_deposer', {
      campagneId: id,
      brouillons: [{ id: b!.id, objet: 'x', corps: '<p>x</p>' }],
    });
    expect((await call('campagne_contexte', { campagneId: id })).isError).toBe(true);
  });

  it('campagne_contexte d’une campagne à froid : consignes à froid, provenance, aucun fil, créneaux', async () => {
    const fId = await insererFiche(t.owner.db, {
      instanceId,
      zone: 'prospectable',
      entreprise: 'Atelier Fictif',
      prenom: 'Inès',
      nom: 'Marchand',
      email: 'ines@fictif.test',
      fonction: 'Gérante',
      provenance: 'Salon fictif 2025',
    });
    const id = await withInstance(t.app.db, instanceId, async (tx) => {
      const r = await creerCampagneFroid(tx, { baseIds: [fId], reglage: reglageParDefaut() });
      await demarrerCampagne(tx, r.campagneId);
      return r.campagneId;
    });
    const c = (await call('campagne_contexte', { campagneId: id })).json<{
      consignes: string;
      brouillons: {
        contact: { nom: string; fonction: string };
        provenance: string;
        fil: unknown[];
        creneaux: string[];
        touche: number;
      }[];
    }>();
    expect(c.consignes).toBe(CONSIGNES_FROID);
    expect(c.brouillons[0]).toMatchObject({
      contact: { nom: 'Inès Marchand', fonction: 'Gérante' },
      provenance: 'Salon fictif 2025',
      fil: [],
      touche: 1,
    });
    expect(c.brouillons[0]?.creneaux).toHaveLength(3);
  });

  it('à froid, donne à Claude les mails déjà partis vers ce contact, le plus récent d’abord', async () => {
    const fiche = (prenom: string) =>
      insererFiche(t.owner.db, {
        instanceId,
        zone: 'prospectable',
        entreprise: `Atelier ${prenom}`,
        prenom,
        nom: 'Fictif',
        email: `${prenom.toLowerCase()}@fictif.test`,
        provenance: 'Salon fictif 2025',
      });
    const relance = await fiche('Omar');
    const autre = await fiche('Paul');
    const campagne = (baseIds: string[]) =>
      withInstance(t.app.db, instanceId, async (tx) => {
        const r = await creerCampagneFroid(tx, { baseIds, reglage: reglageParDefaut() });
        await demarrerCampagne(tx, r.campagneId);
        return r.campagneId;
      });
    for (const [objet, baseIds] of [
      ['Premier mail', [relance, autre]],
      ['Deuxième mail', [relance]],
    ] as const) {
      const id = await campagne([...baseIds]);
      await t.owner.db
        .update(prospectionBrouillons)
        .set({ etat: 'cree', objet, corps: `<p>${objet} &amp; suite</p>`, updatedAt: new Date() })
        .where(eq(prospectionBrouillons.campagneId, id));
      await t.owner.db
        .update(prospectionCampagnes)
        .set({ statut: 'terminee' })
        .where(eq(prospectionCampagnes.id, id));
    }
    // Un mail écarté n'est jamais parti : Claude ne doit pas croire le contraire.
    const ecartee = await campagne([relance]);
    await t.owner.db
      .update(prospectionBrouillons)
      .set({ etat: 'ecarte', objet: 'Écarté', corps: '<p>Écarté</p>' })
      .where(eq(prospectionBrouillons.campagneId, ecartee));
    await t.owner.db
      .update(prospectionCampagnes)
      .set({ statut: 'terminee' })
      .where(eq(prospectionCampagnes.id, ecartee));

    const id = await campagne([relance]);
    const c = (await call('campagne_contexte', { campagneId: id })).json<{
      brouillons: { fil: { objet: string; texte: string; date: string }[] }[];
    }>();
    expect(c.brouillons[0]?.fil.map((m) => [m.objet, m.texte])).toEqual([
      ['Deuxième mail', 'Deuxième mail & suite'],
      ['Premier mail', 'Premier mail & suite'],
    ]);
  });

  it('campagne_contexte d’une réponse : consignes de réponse, fil de l’entrée, un seul brouillon', async () => {
    const [c] = await t.owner.db
      .insert(contacts)
      .values({ instanceId, nom: 'Mathis Roussel', email: 'mathis@exemple.test' })
      .returning({ id: contacts.id });
    await t.owner.db.insert(prospectionOccurrences).values({
      instanceId,
      mode: 'relance',
      contactId: c!.id,
      contactNom: 'Mathis Roussel',
      theme: 'Test de VMA',
      touche: 2,
      etat: 'envoye',
      envoyeAt: new Date(),
      threadId: '9999aaaabbbbcccc',
    });
    const [su] = await t.owner.db
      .insert(sujets)
      .values({
        instanceId,
        type: 'mail_a_repondre',
        titre: 'Réponse',
        origine: 'messagerie',
        source: 'routine',
        sourceId: '9999aaaabbbbcccc',
      })
      .returning({ id: sujets.id });
    const id = await withInstance(t.app.db, instanceId, async (tx) => {
      const r = await creerCampagneReponse(tx, { sujetId: su!.id, reglage: reglageParDefaut() });
      await demarrerCampagne(tx, r.campagneId);
      return r.campagneId;
    });
    const r = (await call('campagne_contexte', { campagneId: id })).json<{
      consignes: string;
      brouillons: { contact: { nom: string }; touche: number; threadId: string }[];
    }>();
    expect(r.consignes).toBe(CONSIGNES_REPONSE);
    expect(r.brouillons).toHaveLength(1);
    expect(r.brouillons[0]?.contact.nom).toBe('Mathis Roussel');
    expect(r.brouillons[0]?.touche).toBe(3);
    expect(r.brouillons[0]?.threadId).toBe('9999aaaabbbbcccc');
  });
});
