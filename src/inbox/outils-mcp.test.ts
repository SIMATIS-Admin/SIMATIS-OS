import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { contacts, rendezVous } from '../crm/schema.js';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { messageFictif } from '../../test/message-fictif.js';
import { buildApp } from '../app.js';
import { agendaEvenements, agendas } from '../agenda/schema.js';
import { connexions } from '../connexions/schema.js';
import { configureConnexion } from '../connexions/service.js';
import { withInstance } from '../db/context.js';
import { seedDemoIfEmpty } from '../demo/seed.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, getInstanceBySlug } from '../instances/service.js';
import { createToken } from '../mcp/tokens.js';
import { rangerMessages, recalculer } from '../messages/copie.js';
import { boiteDe, creerBoite } from '../messages/passage.js';
import { demanderExecution, getExecution } from '../routines/service.js';
import { enregistrementsVisio } from '../visio/schema.js';
import { memeBoiteCopiee, rejoindreMails } from './dans-mails.js';
import { deposerSujet } from './depot.js';
import { attribuerReunion, deposerReunion } from './reunions.js';
import type { SujetTraite } from './report.js';
import { ajouterSujet, marquerTraite } from './service.js';
import type { SujetAjoute } from './report.js';

type TextResult = { isError?: boolean; content: { type: string; text: string }[] };

describe('Inbox : outils MCP', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let client: Client;
  let helioval: Instance;
  let aquaterra: Instance;

  let base: string;
  const autres: Client[] = [];
  const clientDe = async (slug: string) => {
    const { token } = await createToken(t.owner.db, {
      nom: slug,
      portee: 'instance',
      instanceSlug: slug,
    });
    const c = new Client({ name: 'test', version: '0' });
    await c.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', base), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
    autres.push(c);
    return c;
  };
  const call = async (name: string, args: Record<string, unknown> = {}, avec?: Client) => {
    const result = (await (avec ?? client).callTool({ name, arguments: args })) as TextResult;
    const text = result.content[0]?.text ?? '';
    return { isError: result.isError === true, text, json: <T>() => JSON.parse(text) as T };
  };
  const sujet = (cle: string, extra: Record<string, unknown> = {}) => ({
    type: 'mail_a_repondre',
    titre: `Sujet ${cle}`,
    origine: 'messagerie',
    cle,
    ...extra,
  });

  beforeAll(async () => {
    t = await setupTestApp();
    await seedDemoIfEmpty(t.owner.db);
    app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test', lectureRole: t.lectureRole });
    base = await app.listen({ host: '127.0.0.1', port: 0 });
    const { token } = await createToken(t.owner.db, {
      nom: 'inbox',
      portee: 'instance',
      instanceSlug: 'helioval',
    });
    client = new Client({ name: 'test', version: '0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', base), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
    const h = await getInstanceBySlug(t.app.db, 'helioval');
    const a = await getInstanceBySlug(t.app.db, 'aquaterra');
    if (!h || !a) throw new Error('instances de démo');
    helioval = h;
    aquaterra = a;
  });

  afterAll(async () => {
    await Promise.all(autres.map((c) => c.close()));
    await client.close();
    await app.close();
    await t.drop();
  });

  it('attache une réponse préparée au sujet déposé, sans rien envoyer', async () => {
    await call('deposer_sujet', sujet('fil-reponse'));
    const ok = await call('preparer_reponse', {
      cle: 'fil-reponse',
      texte: 'Bonjour, voici la réponse fictive.',
      lienBrouillon: 'https://mail.exemple.fr/brouillon/1',
    });
    expect(ok.isError).toBe(false);
    expect(ok.json()).toEqual({ statut: 'enregistree' });
    expect((await call('preparer_reponse', { cle: 'fil-absent', texte: 'x' })).json()).toEqual({
      statut: 'introuvable',
    });
    const refus = await call('preparer_reponse', {
      cle: 'fil-reponse',
      texte: 'x',
      lienBrouillon: 'javascript:alert(1)',
    });
    expect(refus.isError).toBe(true);
  });

  it('n’ouvre pas d’entrée pour un mail que Mails montre déjà, et y range la réponse', async () => {
    const siege = (await getInstanceBySlug(t.owner.db, 'simatis'))!;
    await creerBoite(t.app.db, siege, 'moi@exemple.example');
    await withInstance(t.app.db, siege.id, async (tx) => {
      await configureConnexion(tx, { kind: 'messagerie', fournisseur: 'gmail' });
      const boite = (await boiteDe(tx))!;
      const m = messageFictif('m-mails', { cleFil: 'fil-dans-mails', recuLe: new Date() });
      const autre = messageFictif('m-mandat', { cleFil: 'fil-du-mandat', recuLe: new Date() });
      await recalculer(tx, boite, await rangerMessages(tx, boite, [m, autre], new Date()));
    });
    await t.owner.pool.query('update mail_boites set copie_finie_at = now(), releve_at = now()');
    const perso = await clientDe('simatis');
    const cle = 'gmail:fil-dans-mails';
    expect((await call('deposer_sujet', sujet(cle), perso)).json()).toEqual({
      statut: 'cree',
      ou: 'mails',
    });
    const texte = 'Bonjour, réponse fictive.';
    expect((await call('preparer_reponse', { cle, texte }, perso)).json()).toEqual({
      statut: 'enregistree',
    });
    expect((await call('deposer_sujet', sujet(cle), perso)).json()).toEqual({
      statut: 'existant',
      ou: 'mails',
    });
    const { rows } = await t.owner.pool.query('select id from sujets where source_id = $1', [cle]);
    expect(rows).toEqual([]);
    // Un mandat branché sur la même boîte : Marc y lit déjà ce mail, et y trouve la réponse préparée.
    const aqua = await clientDe('aquaterra');
    expect((await call('deposer_sujet', sujet(cle), aqua)).json()).toEqual({
      statut: 'existant',
      ou: 'mails',
    });
    const autreCle = 'gmail:fil-du-mandat';
    expect((await call('deposer_sujet', sujet(autreCle), aqua)).json()).toEqual({
      statut: 'cree',
      ou: 'mails',
    });
    expect(
      (await call('preparer_reponse', { cle: autreCle, texte: 'Du mandat.' }, aqua)).json(),
    ).toEqual({ statut: 'enregistree' });
    const { rows: preparees } = await t.owner.pool.query<{ corps: string }>(
      `select r.corps from mail_redactions r
       join mail_conversations c on c.id = r.conversation_id where c.cle_fil = 'fil-du-mandat'`,
    );
    expect(preparees).toEqual([{ corps: '<p>Du mandat.</p>' }]);
    expect(await memeBoiteCopiee(t.app.db, aquaterra, 'MOI@exemple.example')).toBe(true);
    expect(await memeBoiteCopiee(t.app.db, aquaterra, 'autre@exemple.example')).toBe(false);
    // Un brouillon oublié se voit dans Mails, à sa date.
    const brouillon = (n: number) => sujet(`brouillon:${n}`, { type: 'brouillon_non_envoye' });
    expect((await call('deposer_sujet', brouillon(1), perso)).json()).toEqual({
      statut: 'ignore',
      raison: 'se voit dans Mails, Brouillons',
    });
    await t.owner.pool.query("update mail_boites set releve_at = now() - interval '2 days'");
    expect((await call('deposer_sujet', brouillon(2), perso)).json()).toMatchObject({
      statut: 'cree',
    });
    // La copie arrêtée, l'Inbox prend le relais ; reprise puis arrêtée encore, la même entrée revient.
    const relais = (await call('deposer_sujet', sujet(cle), perso)).json<{ id: string }>();
    expect(relais).toMatchObject({ statut: 'cree' });
    await t.owner.pool.query('update mail_boites set releve_at = now()');
    expect(await withInstance(t.app.db, siege.id, rejoindreMails)).toBe(1);
    await t.owner.pool.query("update mail_boites set releve_at = now() - interval '2 days'");
    expect((await call('deposer_sujet', sujet(cle), perso)).json()).toEqual(relais);
    expect((await call('deposer_sujet', sujet(cle), perso)).json()).toMatchObject({
      statut: 'existant',
    });
    await t.owner.pool.query('delete from mail_boites');
  });

  it('attache un compte rendu préparé à une entrée compte rendu, et refuse les autres types', async () => {
    const cr = await call(
      'deposer_sujet',
      sujet('evt-cr', { type: 'compte_rendu', origine: 'agenda' }),
    );
    const { id } = cr.json<{ id: string }>();
    const ok = await call('preparer_compte_rendu', { sujetId: id, texte: 'Compte rendu fictif.' });
    expect(ok.isError).toBe(false);
    expect(ok.json()).toEqual({ statut: 'enregistree' });
    const mail = await call('deposer_sujet', sujet('fil-cr'));
    const refus = await call('preparer_compte_rendu', {
      sujetId: mail.json<{ id: string }>().id,
      texte: 'x',
    });
    expect(refus.json()).toEqual({ statut: 'introuvable' });
  });

  it('deposits a subject, then answers existant for the same key', async () => {
    const premier = await call(
      'deposer_sujet',
      sujet('fil-1', { lien: 'https://mail.exemple.fr/1' }),
    );
    expect(premier.isError).toBe(false);
    const { statut, id } = premier.json<{ statut: string; id: string }>();
    expect(statut).toBe('cree');
    expect((await call('deposer_sujet', sujet('fil-1'))).json()).toEqual({
      statut: 'existant',
      id,
    });
    const { rows } = await t.owner.pool.query<{ source: string; instance_id: string }>(
      'select source, instance_id from sujets where id = $1',
      [id],
    );
    expect(rows).toEqual([{ source: 'routine', instance_id: helioval.id }]);
  });

  it('ne redépose pas un compte rendu pour un rendez-vous écarté ou déjà documenté', async () => {
    await t.owner.db.insert(rendezVous).values([
      { instanceId: helioval.id, eventId: 'evt-ecarte', titre: 'Écarté', statut: 'ignore' },
      {
        instanceId: helioval.id,
        eventId: 'evt-documente',
        titre: 'Documenté',
        statut: 'rdv',
        compteRendu: 'Compte rendu fictif',
      },
    ]);
    const agenda = (evt: string) =>
      sujet(`agenda:${evt}`, { type: 'compte_rendu', origine: 'agenda' });
    for (const evt of ['evt-ecarte', 'evt-documente']) {
      const r = await call('deposer_sujet', agenda(evt));
      expect(r.isError).toBe(false);
      expect(r.json<{ statut: string }>().statut).toBe('ignore');
    }
    expect(
      (await call('deposer_sujet', agenda('evt-libre'))).json<{ statut: string }>().statut,
    ).toBe('cree');
    const { rows } = await t.owner.pool.query<{ n: number }>(
      "select count(*)::int as n from sujets where source_id in ('agenda:evt-ecarte', 'agenda:evt-documente')",
    );
    expect(rows[0]?.n).toBe(0);
  });

  it('garde une seule entrée par clé pour tout le pilote, quel que soit l’espace et l’ordre', async () => {
    const commun = sujet('agenda:evt-commun', { type: 'compte_rendu', origine: 'agenda' });
    const aqua = await clientDe('aquaterra');
    const perso = await clientDe('simatis');
    const statut = async (c: Client) =>
      (await call('deposer_sujet', commun, c)).json<{ statut: string }>().statut;
    expect(await statut(aqua)).toBe('cree');
    // Un autre mandat et Mon activité voient le même événement : aucune seconde entrée.
    expect(await statut(client)).toBe('ignore');
    expect(await statut(perso)).toBe('ignore');
    // Et dans l'autre sens : Mon activité d'abord, puis un mandat.
    const inverse = sujet('agenda:evt-inverse', { type: 'compte_rendu', origine: 'agenda' });
    expect((await call('deposer_sujet', inverse, perso)).json<{ statut: string }>().statut).toBe(
      'cree',
    );
    expect((await call('deposer_sujet', inverse, aqua)).json<{ statut: string }>().statut).toBe(
      'ignore',
    );
    const { rows } = await t.owner.pool.query<{ n: number }>(
      "select count(*)::int as n from sujets where source_id in ('agenda:evt-commun', 'agenda:evt-inverse')",
    );
    expect(rows[0]?.n).toBe(2);
  });

  it('une clé reste libre dans un espace sans lien : la même clé déjà vue dans le même espace donne existant', async () => {
    const un = sujet('fil-meme-espace');
    const premier = await call('deposer_sujet', un);
    const second = await call('deposer_sujet', un);
    expect(premier.json<{ statut: string }>().statut).toBe('cree');
    expect(second.json<{ statut: string }>().statut).toBe('existant');
  });

  it('refuses an a_valider subject or an os origin', async () => {
    expect((await call('deposer_sujet', sujet('faux-1', { type: 'a_valider' }))).isError).toBe(
      true,
    );
    expect((await call('deposer_sujet', sujet('faux-2', { origine: 'os' }))).isError).toBe(true);
  });

  it('returns a readable error for a link that is not a web address', async () => {
    const r = await call('deposer_sujet', sujet('fil-lien', { lien: 'javascript:alert(1)' }));
    expect(r.isError).toBe(true);
    expect(r.text).toContain('Lien invalide');
  });

  it('lists treated subjects and marks them reported', async () => {
    const { id } = (await call('deposer_sujet', sujet('fil-traite'))).json<{ id: string }>();
    await marquerTraite(t.app.db, helioval, id);
    const traites = (await call('sujets_traites')).json<SujetTraite[]>();
    expect(traites.find((s) => s.id === id)).toMatchObject({
      statut: 'traite',
      sourceId: 'fil-traite',
    });
    expect((await call('marquer_reporte', { ids: [id] })).json()).toEqual({ reportes: 1 });
    const apres = (await call('sujets_traites')).json<SujetTraite[]>();
    expect(apres.some((s) => s.id === id)).toBe(false);
  });

  it('only sees the token instance', async () => {
    const { id } = await withInstance(t.app.db, aquaterra.id, (tx) =>
      deposerSujet(tx, {
        type: 'autre',
        titre: 'Sujet ailleurs',
        origine: 'cerveau',
        source: 'routine',
        sourceId: 'ailleurs',
      }),
    );
    await marquerTraite(t.app.db, aquaterra, id);
    const traites = (await call('sujets_traites')).json<SujetTraite[]>();
    expect(traites.some((s) => s.id === id)).toBe(false);
    expect((await call('marquer_reporte', { ids: [id] })).json()).toEqual({ reportes: 0 });
  });

  it("returns empty lists on a demo's fictive tools", async () => {
    const demo = await clientDe('demo');
    for (const outil of ['mails_sans_reponse', 'brouillons_en_attente', 'rendez_vous_passes']) {
      const r = await call(outil, {}, demo);
      expect(r.isError).toBe(false);
      expect(r.json()).toEqual([]);
    }
  });

  it('lists hand-added entries until the routine marks them noted in the second brain', async () => {
    const a = await ajouterSujet(t.app.db, helioval, {
      titre: 'Retour au client',
      resume: 'Supports',
      echeance: new Date('2026-10-23T10:00:00Z'),
    });
    // A routine subject is never listed as a hand-added entry.
    await withInstance(t.app.db, helioval.id, (tx) =>
      deposerSujet(tx, {
        type: 'autre',
        titre: 'Routine',
        origine: 'cerveau',
        source: 'routine',
        sourceId: 'r-1',
      }),
    );
    expect((await call('sujets_ajoutes', {}, await clientDe('aquaterra'))).json()).toEqual([]);
    const avant = (await call('sujets_ajoutes')).json<SujetAjoute[]>();
    expect(avant.map((x) => x.id)).toEqual([a.id]);
    expect(avant[0]).toMatchObject({ titre: 'Retour au client', resume: 'Supports' });
    expect((await call('marquer_note_cerveau', { ids: [a.id] })).json()).toEqual({ notes: 1 });
    expect((await call('marquer_note_cerveau', { ids: [a.id] })).json()).toEqual({ notes: 0 });
    expect((await call('sujets_ajoutes')).json<SujetAjoute[]>()).toEqual([]);
  });

  it('answers a readable error without stopping the run when messaging is missing', async () => {
    const i = await createInstance(t.owner.db, {
      slug: 'sans-messagerie',
      nom: 'Sans messagerie',
      type: 'mandat',
    });
    const execution = await withInstance(t.app.db, i.id, (tx) =>
      demanderExecution(tx, 'inbox', 'pilote'),
    );
    const c = await clientDe('sans-messagerie');
    const r = await call('mails_sans_reponse', {}, c);
    expect(r.isError).toBe(true);
    expect(r.text).toBe('Messagerie non configurée pour Sans messagerie.');
    const apres = await withInstance(t.app.db, i.id, (tx) => getExecution(tx, execution.id));
    expect(apres.statut).toBe('demandee');
  });
  describe('réunions Wispr Flow', () => {
    const reunion = (id: string, extra: Record<string, unknown> = {}) => ({
      wisprId: id,
      titre: 'Point fictif',
      debutAt: '2026-10-28T09:00:00+01:00',
      participants: ['dupont.fictif@exemple.fr'],
      resume: 'Résumé fictif',
      ...extra,
    });

    beforeAll(async () => {
      await t.owner.db.insert(contacts).values({
        instanceId: helioval.id,
        nom: 'Dupont Fictif',
        email: 'dupont.fictif@exemple.fr',
      });
    });

    it('mandat : ignore une réunion sans participant connu du CRM, rien n’est déposé', async () => {
      const r = await call(
        'deposer_reunion_wispr',
        reunion('mcp-w-inconnu', { participants: ['inconnu@autre-societe.fr'] }),
      );
      expect(r.json()).toEqual({ statut: 'ignore' });
      const { rows } = await t.owner.pool.query(
        'select 1 from reunions_wispr where wispr_id = $1',
        ['mcp-w-inconnu'],
      );
      expect(rows).toHaveLength(0);
    });

    it('mandat : un participant connu rattache la réunion à son contact', async () => {
      const r = await call('deposer_reunion_wispr', reunion('mcp-w-connu'));
      const { sujetId } = r.json<{ sujetId: string }>();
      const { rows } = await t.owner.pool.query<{ contact_id: string | null }>(
        'select contact_id from sujets where id = $1',
        [sujetId],
      );
      expect(rows[0]?.contact_id).not.toBeNull();
    });

    it('Mon activité (propre) : dépose aussi une réunion sans participant connu', async () => {
      const propre = await clientDe('simatis');
      const r = await call(
        'deposer_reunion_wispr',
        reunion('mcp-w-propre', { participants: ['inconnu@autre-societe.fr'] }),
        propre,
      );
      expect(r.json<{ statut: string }>().statut).toBe('cree');
    });

    it('dépose une réunion, puis répond existant ; refuse une date sans fuseau', async () => {
      const premier = await call('deposer_reunion_wispr', reunion('mcp-w-1'));
      expect(premier.isError).toBe(false);
      const { statut, sujetId } = premier.json<{ statut: string; sujetId: string }>();
      expect(statut).toBe('cree');
      expect((await call('deposer_reunion_wispr', reunion('mcp-w-1'))).json()).toEqual({
        statut: 'existant',
        sujetId,
      });
      const sans = await call(
        'deposer_reunion_wispr',
        reunion('mcp-w-2', { debutAt: '2026-10-28T09:00:00' }),
      );
      expect(sans.isError).toBe(true);
    });

    it('liste les comptes rendus à faire, sans les traités ni ceux déjà reliés', async () => {
      const ouvert = await call(
        'deposer_sujet',
        sujet('cr-ouvert', { type: 'compte_rendu', origine: 'agenda' }),
      );
      const ferme = await call(
        'deposer_sujet',
        sujet('cr-ferme', { type: 'compte_rendu', origine: 'agenda' }),
      );
      const idFerme = ferme.json<{ id: string }>().id;
      await marquerTraite(t.app.db, helioval, idFerme);
      const idOuvert = ouvert.json<{ id: string }>().id;
      let liste = (await call('comptes_rendus_en_attente')).json<{ id: string }[]>();
      expect(liste.some((c) => c.id === idOuvert)).toBe(true);
      expect(liste.some((c) => c.id === idFerme)).toBe(false);
      await call('deposer_reunion_wispr', reunion('mcp-w-3', { sujetExistantId: idOuvert }));
      liste = (await call('comptes_rendus_en_attente')).json<{ id: string }[]>();
      expect(liste.some((c) => c.id === idOuvert)).toBe(false);
    });

    it('transcript : demandé pour une réunion critique seulement, puis enregistré', async () => {
      const { sujetId } = (await call('deposer_reunion_wispr', reunion('mcp-w-4'))).json<{
        sujetId: string;
      }>();
      expect(
        (await call('reunions_a_transcrire')).json<{ wisprId: string }[]>(),
      ).not.toContainEqual(expect.objectContaining({ wisprId: 'mcp-w-4' }));
      const refuse = await call('enregistrer_transcript', {
        wisprId: 'mcp-w-4',
        transcript: 'Texte fictif',
      });
      expect(refuse.isError).toBe(true);
      await withInstance(t.app.db, helioval.id, (tx) =>
        attribuerReunion(tx, sujetId, { contactId: null, entrepriseId: null, critique: true }),
      );
      expect((await call('reunions_a_transcrire')).json<{ wisprId: string }[]>()).toContainEqual({
        wisprId: 'mcp-w-4',
        sujetId,
      });
      const ok = await call('enregistrer_transcript', {
        wisprId: 'mcp-w-4',
        transcript: 'Texte fictif',
      });
      expect(ok.isError).toBe(false);
      expect(
        (await call('reunions_a_transcrire')).json<{ wisprId: string }[]>(),
      ).not.toContainEqual(expect.objectContaining({ wisprId: 'mcp-w-4' }));
    });

    it('ne voit que l’instance du jeton', async () => {
      await withInstance(t.app.db, aquaterra.id, (tx) =>
        deposerReunion(tx, {
          wisprId: 'mcp-w-ailleurs',
          titre: 'Ailleurs',
          debutAt: new Date(),
          participants: [],
          resume: null,
        }),
      );
      const r = await call('enregistrer_transcript', {
        wisprId: 'mcp-w-ailleurs',
        transcript: 'x',
      });
      expect(r.isError).toBe(true);
    });

    describe('un rendez-vous que l’OS a enregistré', () => {
      const debut = new Date('2026-11-04T09:00:00Z');
      const vers = (minutes: number) => new Date(debut.getTime() + minutes * 60_000).toISOString();
      const enregistre = (instance: Instance, transcript = 'Un échange fictif.') =>
        withInstance(t.app.db, instance.id, async (tx) => {
          const [r] = await tx
            .insert(rendezVous)
            .values({
              instanceId: instance.id,
              eventId: 'enregistre-1',
              titre: 'Point fictif',
              debut,
              fin: new Date(vers(60)),
              statut: 'rdv',
            })
            .returning();
          await tx.insert(enregistrementsVisio).values({
            instanceId: instance.id,
            rendezVousId: r!.id,
            statut: 'transcrit',
            debutAt: debut,
            finAt: new Date(vers(60)),
            transcript,
            secondes: 3600,
          });
        });
      beforeEach(async () => {
        await t.owner.db.delete(enregistrementsVisio);
        await t.owner.pool.query("delete from rendez_vous where event_id = 'enregistre-1'");
      });
      const deposer = async (id: string, minutes: number, avec?: Client) =>
        (await call('deposer_reunion_wispr', reunion(id, { debutAt: vers(minutes) }), avec)).json<{
          statut: string;
        }>().statut;

      it('sa réunion Wispr Flow n’ouvre pas de seconde entrée, à un quart d’heure près', async () => {
        await enregistre(helioval);
        expect(await deposer('mcp-w-os-1', 15)).toBe('ignore');
        expect(await deposer('mcp-w-os-2', -15)).toBe('ignore');
        expect(await deposer('mcp-w-os-3', 16)).toBe('cree');
      });

      it('même enregistré dans un autre espace', async () => {
        await enregistre(helioval);
        expect(await deposer('mcp-w-os-4', 0, await clientDe('simatis'))).toBe('ignore');
      });

      it('un enregistrement vide ne remplace pas la réunion', async () => {
        await enregistre(helioval, '');
        expect(await deposer('mcp-w-os-5', 0)).toBe('cree');
      });

      it('son compte rendu ne se demande pas, dans aucun espace', async () => {
        await enregistre(helioval);
        const demande = sujet('agenda:enregistre-1', { type: 'compte_rendu', origine: 'agenda' });
        for (const avec of [client, await clientDe('simatis')])
          expect((await call('deposer_sujet', demande, avec)).json()).toMatchObject({
            statut: 'ignore',
          });
      });

      it('il ne figure pas parmi les rendez-vous passés à documenter', async () => {
        const maintenant = new Date();
        await withInstance(t.app.db, helioval.id, async (tx) => {
          await configureConnexion(tx, {
            kind: 'agenda',
            fournisseur: 'google-agenda',
            reglages: { adresses: ['moi@exemple.example'] },
          });
          await tx.update(connexions).set({ derniereSynchro: maintenant, etat: 'ok' });
          const [a] = await tx
            .insert(agendas)
            .values({
              instanceId: helioval.id,
              fournisseur: 'google',
              cle: 'primary',
              nom: 'Marc',
              sorte: 'moi',
              droits: 'modification',
              principal: true,
              suivi: true,
              releveLe: maintenant,
            })
            .returning();
          for (const eventId of ['enregistre-1', 'sans-trace'])
            await tx.insert(agendaEvenements).values({
              instanceId: helioval.id,
              agendaId: a!.id,
              eventId,
              cle: eventId,
              uid: eventId,
              titre: 'Point fictif',
              debut: new Date(maintenant.getTime() - 3 * 3_600_000),
              fin: new Date(maintenant.getTime() - 2 * 3_600_000),
              invites: [{ adresse: 'dupont.fictif@exemple.fr', nom: null, reponse: 'oui' }],
              version: '1',
            });
        });
        await enregistre(helioval);
        const r = await call('rendez_vous_passes');
        expect(r.json<{ eventId: string }[]>().map((x) => x.eventId)).toEqual(['sans-trace']);
      });
    });
  });
});
