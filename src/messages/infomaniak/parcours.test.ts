import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import '../../connecteurs/infomaniak/index.js';
import { setupTestApp, type TestApp } from '../../../test/database.js';
import { BOITE, startImap, type TestImap } from '../../../test/imap.js';
import { configureConnexion } from '../../connexions/service.js';
import { withInstance } from '../../db/context.js';
import { deposerSujet } from '../../inbox/depot.js';
import { preparerReponse } from '../../inbox/reponse-preparee.js';
import type { Instance } from '../../instances/schema.js';
import { createInstance } from '../../instances/service.js';
import { loadInstanceSecrets, writeInstanceSecret } from '../../secrets.js';
import { tournerEnvois } from '../envoi.js';
import { appliquer, type Geste } from '../gestes.js';
import { conversation, pageMails, type VueMails } from '../lecture.js';
import { messagerieDeLecture } from '../messagerie.js';
import { creerBoite, passer } from '../passage.js';
import { demanderEnvoi, listerRedactions, modifierRedaction } from '../redaction.js';
import { tournerReports } from '../reporter.js';
import { sourceInfomaniak } from './source.js';

const MINUTE = 60_000;

// La journée d'un mail, du serveur à l'OS et retour, sans rien de simulé que le serveur.
describe('Traiter un mail sur Infomaniak, de bout en bout', () => {
  let imap: TestImap;
  let t: TestApp;
  let siege: Instance;
  let secretsDir: string;
  let heure = Date.now();

  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, siege.id, fn);
  const ouvrir = async () =>
    sourceInfomaniak(
      { instance: siege, secrets: await loadInstanceSecrets(secretsDir, siege.slug) },
      t.app.db,
      { maintenant: () => new Date(heure) },
    );
  // La minuterie de l'OS : envois, rangements, puis relève.
  const minute = async () => {
    heure += MINUTE;
    const problemes: unknown[] = [];
    const deps = { secretsDir, realWrites: true, ouvrir };
    await tournerEnvois(t.app.db, deps, new Date(heure));
    await tournerReports(t.app.db, deps, (p) => problemes.push(p), new Date(heure));
    await passer(t.app.db, siege, await ouvrir(), new Date(heure), { toutDeSuite: true });
    expect(problemes).toEqual([]);
  };
  const vue = async (v: VueMails, q = '') => {
    const p = await dans((tx) => pageMails(tx, { vue: v, filtre: 'tous', q }, new Date(heure)));
    return [...p.revenues, ...p.aRepondre, ...p.lignes];
  };
  const geste = async (g: Geste) => {
    const [l] = await vue('tous');
    await dans((tx) => appliquer(tx, [l!.id], g, new Date(heure)));
  };
  const objets = async (dossier: string) =>
    (await imap.lire(dossier)).map((m) => /^Subject: (.*)$/m.exec(m.source)?.[1]?.trim());

  beforeAll(async () => {
    imap = await startImap();
    t = await setupTestApp();
    secretsDir = await mkdtemp(path.join(tmpdir(), 'parcours-'));
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    await t.owner.pool.query(`update instances set config = '{"ecrituresReelles": true}'`);
    siege = { ...siege, config: { ecrituresReelles: true } };
    for (const [cle, valeur] of Object.entries({
      IMAP_USER: BOITE.user,
      IMAP_PASSWORD: BOITE.password,
      IMAP_HOST: imap.serveur.host,
      IMAP_PORT: String(imap.serveur.port),
      IMAP_SECURE: 'non',
      SMTP_HOST: imap.serveur.host,
      SMTP_PORT: String(imap.portSmtp),
      SMTP_SECURE: 'non',
    }))
      await writeInstanceSecret(secretsDir, 'siege', cle, valeur);
    await dans((tx) => configureConnexion(tx, { kind: 'messagerie', fournisseur: 'infomaniak' }));
    await creerBoite(t.app.db, siege, BOITE.user, 'infomaniak');
    await imap.avec(async (c) => {
      for (const d of ['Trash', 'Junk', 'Archive']) await c.mailboxCreate(d);
    });
  });
  afterAll(async () => {
    await imap.stop();
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });

  it('recevoir, répondre, archiver, attendre, retrouver', async () => {
    await imap.deposer(
      'INBOX',
      [
        'From: "Paul Fictif" <paul@acme.example>',
        `To: ${BOITE.user}`,
        'Subject: Etude du site',
        'Message-ID: <recu@acme.example>',
        `Date: ${new Date(heure - MINUTE).toUTCString().replace('GMT', '+0000')}`,
        'Content-Type: text/plain; charset=utf-8',
        '',
        'Jeudi vous irait-il ?',
      ].join('\n'),
      new Date(heure - MINUTE),
    );
    await minute();
    const [recu] = await vue('boite');
    expect(recu).toMatchObject({ objet: 'Etude du site', nbMessages: 1 });

    // Répondre : la réponse préparée se relit, puis part.
    // Sa clé est celle que l'OS donne aux routines.
    const lecture = await messagerieDeLecture({
      lire: dans,
      instance: siege,
      fournisseur: 'infomaniak',
      secrets: {},
    });
    const [{ threadId: fil } = { threadId: '' }] = await lecture.filsRecents(7);
    await dans(async (tx) => {
      await deposerSujet(tx, {
        type: 'mail_a_repondre',
        titre: 'Répondre à Paul',
        origine: 'messagerie',
        source: 'routine',
        sourceId: `gmail:${fil}`,
      });
      await preparerReponse(tx, `gmail:${fil}`, { texte: 'Bonjour Paul,\n\nJeudi me va.' });
    });
    const [prete] = await dans(listerRedactions);
    expect(prete).toMatchObject({ conversation: recu!.id, claude: true });
    await dans((tx) =>
      modifierRedaction(tx, prete!.id, { corps: '<p>Bonjour Paul,</p><p>Jeudi à 10 h.</p>' }),
    );
    await dans((tx) => demanderEnvoi(tx, prete!.id, {}, new Date(heure)));
    await minute();
    await minute();
    expect(await objets('Sent')).toEqual(['Re: Etude du site']);
    const lue = (await dans((tx) => conversation(tx, recu!.id)))!;
    expect(lue.messages.map((m) => m.deMoi)).toEqual([false, true]);
    expect(lue.messages[1]!.texte ?? lue.messages[1]!.html).toContain('Jeudi à 10 h.');
    expect(lue.redactions).toEqual([]);
    expect(await vue('envoyes')).toHaveLength(1);
    const { rows } = await t.owner.pool.query('select statut, issue from sujets');
    expect(rows).toEqual([{ statut: 'traite', issue: 'reponse' }]);

    // Mettre en attente : elle quitte la boîte, puis revient.
    await geste({ geste: 'attente', jusqua: new Date(heure + 60 * MINUTE) });
    expect(await vue('boite')).toEqual([]);
    expect(await vue('attente')).toHaveLength(1);

    // Archiver, jusque sur le serveur.
    await geste({ geste: 'attente', jusqua: null });
    await geste({ geste: 'archiver' });
    await minute();
    expect(await vue('boite')).toEqual([]);
    expect(await objets('INBOX')).toEqual([]);
    expect(await objets('Archive')).toEqual(['Etude du site']);

    // Retrouver : la copie relue garde une seule conversation.
    await minute();
    expect(await vue('tous', 'paul étude')).toMatchObject([{ id: recu!.id, nbMessages: 2 }]);
    expect(await vue('tous', 'introuvable')).toEqual([]);
  }, 120_000);
});
