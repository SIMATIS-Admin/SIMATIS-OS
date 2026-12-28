import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { configureConnexion } from '../connexions/service.js';
import { contacts, taches } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import { sujets } from '../inbox/schema.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { creneauxCites } from '../mail/creneaux-cites.js';
import { createToken } from '../mcp/tokens.js';
import { deciderProposition, listPropositions } from '../pilotage/validations.js';
import { setNiveau } from '../propositions/autonomie.js';
import { propositions } from '../propositions/schema.js';
import { OUTILS_RELANCE } from '../runner/runner.js';
import { modifierRoutine } from './service.js';

type Reponse = { isError?: boolean; content: { text: string }[] };

describe('Outils de la relance quotidienne', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let instance: Instance;
  let client: Client;
  const reglages = { secretsDir: './secrets/instances', realWrites: false };

  beforeAll(async () => {
    t = await setupTestApp();
    // Un espace de démonstration : la messagerie et l'agenda fictifs y sont admis.
    instance = await createInstance(t.owner.db, { slug: 'lot', nom: 'Lot', type: 'prospect' });
    app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test', lectureRole: t.lectureRole });
    const base = await app.listen({ host: '127.0.0.1', port: 0 });
    const { token } = await createToken(t.owner.db, {
      nom: 'test',
      portee: 'instance',
      instanceSlug: 'lot',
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
  beforeEach(async () => {
    for (const table of [sujets, propositions, taches, contacts]) await t.owner.db.delete(table);
    await withInstance(t.app.db, instance.id, async (tx) => {
      for (const kind of ['messagerie', 'agenda'] as const)
        await configureConnexion(tx, { kind, fournisseur: 'fake' });
      await modifierRoutine(tx, 'quotidienne', { params: { aRelire: 2, creneaux: 3 } });
    });
  });

  const appeler = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as Reponse;
    const texte = r.content[0]?.text ?? '';
    return { refus: r.isError ? texte : null, lire: <T>() => JSON.parse(texte) as T };
  };
  const personne = async (nom: string, email = `${nom.toLowerCase()}@exemple.test`) => {
    const [c] = await t.owner.db
      .insert(contacts)
      .values({ instanceId: instance.id, nom, email })
      .returning();
    return c!.id;
  };
  const tache = async (contactId: string, jours = 1) => {
    const [r] = await t.owner.db
      .insert(taches)
      .values({
        instanceId: instance.id,
        titre: 'Relancer',
        canal: 'email',
        type: 'email',
        contactId,
        echeance: new Date(Date.now() - jours * 86_400_000),
      })
      .returning();
    return r!.id;
  };
  const relance = (contactId: string, plus: object = {}) =>
    appeler('proposer_relance', {
      contactId,
      raison: 'Devis envoyé il y a trois semaines, sans réponse.',
      objet: 'Votre projet',
      corps: '<p>Bonjour Alice,</p><p>Bien à vous,</p>',
      ...plus,
    });
  const toutes = () => t.owner.db.select().from(propositions);
  const lireTache = async (id: string) =>
    (await t.owner.db.select().from(taches).where(eq(taches.id, id)))[0]!;
  const decider = (id: string) =>
    deciderProposition(t.app.db, instance, id, { decision: 'valider' }, reglages);

  it('l’OS offre bien chaque outil ouvert à Claude pour cette routine', async () => {
    const offerts = (await client.listTools()).tools.map((x) => `mcp__simatis__${x.name}`);
    expect(offerts).toEqual(expect.arrayContaining(OUTILS_RELANCE));
  });

  it('lot_relances donne les personnes, avec des créneaux différents pour chacune', async () => {
    for (const nom of ['Alice', 'Bruno', 'Carole']) await tache(await personne(nom));
    const lot = (await appeler('lot_relances')).lire<{
      personnes: { contact: string; creneaux: string[] }[];
      restantes: number;
      enAttente: number;
      agenda: string | null;
    }>();
    expect(lot).toMatchObject({ enAttente: 0, restantes: 1, agenda: null });
    expect(lot.personnes).toHaveLength(2);
    const creneaux = lot.personnes.flatMap((p) => p.creneaux);
    expect(new Set(creneaux).size).toBe(6);
    // L'OS doit savoir les relire dans le mail, pour les renouveler.
    expect(
      creneauxCites(`<ul>${creneaux.map((c) => `<li>${c}</li>`).join('')}</ul>`, new Date()),
    ).toHaveLength(6);
  });

  it('sans agenda, le lot est rendu sans créneaux et le dit', async () => {
    await tache(await personne('Alice'));
    await withInstance(t.app.db, instance.id, (tx) =>
      configureConnexion(tx, { kind: 'agenda', fournisseur: 'fake', etat: 'non_configuree' }),
    );
    const lot = (await appeler('lot_relances')).lire<{
      personnes: { creneaux: string[] }[];
      agenda: string | null;
    }>();
    expect(lot.personnes[0]?.creneaux).toEqual([]);
    expect(lot.agenda).toContain('Agenda non configurée');
  });

  it('proposer_relance rattache le mail aux tâches de la personne, sans entrée dans l’Inbox', async () => {
    const a = await personne('Alice');
    const double = await personne('Alice bis', 'ALICE@exemple.test');
    const ids = [await tache(a, 3), await tache(double, 1)];
    const r = await relance(a, {
      corps: '<p>Bonjour Alice,</p><script>alert(1)</script><p>Bien à vous,</p>',
      controles: ['Date du devis à vérifier'],
    });
    expect(r.refus).toBeNull();
    const [p] = await toutes();
    expect(p).toMatchObject({
      type: 'email.brouillon',
      statut: 'proposee',
      contenu: {
        to: 'alice@exemple.test',
        contactId: a,
        tacheIds: ids,
        raison: 'Devis envoyé il y a trois semaines, sans réponse.',
        controles: ['Date du devis à vérifier'],
      },
    });
    expect((p?.contenu as { corps: string }).corps).not.toContain('script');
    expect(await t.owner.db.select().from(sujets)).toEqual([]);
  });

  it('une seule réponse par personne, et jamais plus que le maximum en attente', async () => {
    const [a, b, c] = [await personne('Alice'), await personne('Bruno'), await personne('Carole')];
    for (const id of [a, b, c]) await tache(id);
    expect((await relance(a)).refus).toBeNull();
    expect((await relance(a)).refus).toContain('n’est pas à relancer');
    expect(
      (
        await appeler('ne_pas_relancer', {
          contactId: a,
          raison: 'A répondu',
          suite: { action: 'clore' },
        })
      ).refus,
    ).toContain('n’est pas à relancer');
    expect((await relance(b)).refus).toBeNull();
    expect((await relance(c)).refus).toContain('attendent déjà la relecture');
    expect(await toutes()).toHaveLength(2);
    expect((await relance(await personne('Sans tâche'))).refus).not.toBeNull();
  });

  it('refuse un créneau déjà passé', async () => {
    const a = await personne('Alice');
    await tache(a);
    const hier = new Date(Date.now() - 86_400_000).toLocaleString('fr-FR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Europe/Paris',
    });
    expect((await relance(a, { corps: `<ul><li>${hier}</li></ul>` })).refus).toContain(
      'créneau passé',
    );
  });

  it('ne_pas_relancer : rien ne bouge avant la décision, puis la tâche est reportée', async () => {
    const a = await personne('Alice');
    const id = await tache(a);
    const dans20 = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    const conseiller = (date: string) =>
      appeler('ne_pas_relancer', {
        contactId: a,
        raison: 'Absente, demande à être rappelée plus tard.',
        suite: { action: 'reporter', date },
      });
    expect((await conseiller('2020-01-01')).refus).toContain('à venir');
    expect((await conseiller(dans20)).refus).toBeNull();
    const [p] = await toutes();
    expect(p).toMatchObject({ type: 'relance.ecartee', statut: 'proposee' });
    const avant = await lireTache(id);
    expect(avant.echeance!.getTime()).toBeLessThan(Date.now());
    expect(await t.owner.db.select().from(sujets)).toEqual([]);
    expect(await decider(p!.id)).toMatchObject({ statut: 'appliquee' });
    const apres = await lireTache(id);
    expect(apres).toMatchObject({ faitAt: null, echeanceChoisie: true });
    expect(apres.echeance!.toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' })).toBe(dans20);
  });

  it('ne_pas_relancer : clore ferme les tâches de la personne', async () => {
    const a = await personne('Alice');
    const id = await tache(a);
    const autre = await tache(await personne('Bruno'));
    await appeler('ne_pas_relancer', {
      contactId: a,
      raison: 'A signé ailleurs.',
      suite: { action: 'clore' },
    });
    const [p] = await toutes();
    await decider(p!.id);
    expect((await lireTache(id)).faitAt).not.toBeNull();
    expect((await lireTache(autre)).faitAt).toBeNull();
  });

  it('ne_pas_relancer : pas de clôture quand le CRM est en lecture seule', async () => {
    const a = await personne('Alice');
    const id = await tache(a);
    await t.owner.db.update(taches).set({ source: 'hubspot' }).where(eq(taches.id, id));
    const conseiller = (suite: object) =>
      appeler('ne_pas_relancer', { contactId: a, raison: 'A signé ailleurs.', suite });
    expect((await conseiller({ action: 'clore' })).refus).toContain('proposer un report');
    const dans20 = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    expect((await conseiller({ action: 'reporter', date: dans20 })).refus).toBeNull();
  });

  it('une relance attend toujours la relecture, même quand l’OS dépose seul les brouillons', async () => {
    const a = await personne('Alice');
    await tache(a);
    await withInstance(t.app.db, instance.id, (tx) => setNiveau(tx, 'brouillon', 'L3', 'pilote'));
    try {
      expect((await relance(a)).refus).toBeNull();
      expect(await toutes()).toMatchObject([{ statut: 'proposee', niveau: 'L2' }]);
    } finally {
      await withInstance(t.app.db, instance.id, (tx) => setNiveau(tx, 'brouillon', 'L1', 'pilote'));
    }
  });

  it('la fenêtre de relance ne reçoit pas une réponse périmée', async () => {
    const a = await personne('Alice');
    const id = await tache(a);
    await relance(a);
    const montrees = async (filtre: 'relance' | 'brouillon') =>
      (await listPropositions(t.app.db, instance, filtre)).length;
    expect(await montrees('relance')).toBe(1);
    await t.owner.db.update(taches).set({ faitAt: new Date() }).where(eq(taches.id, id));
    expect(await montrees('relance')).toBe(0);
    // La file de validation, elle, montre toujours tout ce qui est ouvert.
    expect(await montrees('brouillon')).toBe(1);
  });

  it('proposer_brouillon : un mail qui attend depuis des jours n’en reçoit pas un second', async () => {
    const a = await personne('Alice');
    const proposer = () =>
      appeler('proposer_brouillon', { contactId: a, objet: 'Suite', corps: '<p>Bonjour,</p>' });
    expect((await proposer()).refus).toBeNull();
    // Sans tâche pour le porter, ce brouillon attend dans l'Inbox.
    expect(await t.owner.db.select().from(sujets)).toHaveLength(1);
    await t.owner.db.update(propositions).set({ createdAt: new Date(Date.now() - 5 * 86_400_000) });
    expect((await proposer()).refus).toContain('attend déjà');
  });
});
