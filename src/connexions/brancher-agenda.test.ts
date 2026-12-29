import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comptes, startCaldav, type TestCaldav } from '../../test/caldav.js';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { writeGoogleToken } from '../secrets.js';
import { brancherGoogle } from './brancher.js';
import { connexions } from './schema.js';
import { configureConnexion, runSchedulerTick } from './service.js';

type Connexions = {
  connexions: {
    kind: string;
    fournisseur: string;
    etat: string;
    reglages: Record<string, unknown>;
    derniereSynchro: string | null;
    secret: { present: boolean } | null;
  }[];
};
const saisie = {
  identifiant: ` ${comptes.marc.identifiant} `,
  motDePasse: comptes.marc.motDePasse,
};

describe('Brancher l’agenda Infomaniak', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let serveur: TestCaldav;
  let secretsDir: string;
  let instance: Instance;
  const reglages = { frequence: 'manuel' as const, calendriers: ['primary', 'x@y'], tamponMin: 30 };

  const poster = (quoi: string, payload: object = {}) =>
    app.inject({ method: 'POST', url: `/api/i/pilote/connexions/${quoi}`, payload });
  const agenda = async () => {
    const r = await app.inject('/api/i/pilote/connexions');
    return r.json<Connexions>().connexions.find((c) => c.kind === 'agenda');
  };

  beforeAll(async () => {
    [t, serveur] = await Promise.all([setupTestApp(), startCaldav()]);
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-agenda-'));
    instance = await createInstance(t.owner.db, { slug: 'pilote', nom: 'Pilote', type: 'propre' });
    app = buildApp({
      pool: t.app.pool,
      db: t.app.db,
      version: 'essai',
      secretsDir,
      agendaServeur: serveur.url,
    });
    await withInstance(t.app.db, instance.id, (tx) =>
      configureConnexion(tx, { kind: 'agenda', fournisseur: 'google-agenda', reglages }),
    );
  });
  afterAll(async () => {
    await app.close();
    await Promise.all([t.drop(), serveur.stop(), rm(secretsDir, { recursive: true })]);
  });

  it('un compte refusé ou sans agenda ne change rien', async () => {
    const refus = await poster('infomaniak-agenda', { ...saisie, motDePasse: 'autre' });
    expect(refus.statusCode).toBe(400);
    expect(refus.json()).toEqual({
      error: 'Infomaniak refuse cet identifiant ou ce mot de passe d’application.',
    });
    const vide = await poster('infomaniak-agenda', saisie);
    expect(vide.json()).toEqual({ error: 'Aucun agenda dans ce compte.' });
    expect((await poster('infomaniak-agenda', { identifiant: ' ' })).statusCode).toBe(400);
    expect((await agenda())?.fournisseur).toBe('google-agenda');
    expect(await readdir(secretsDir)).toEqual([]);
  });

  it('brancher garde les réglages, et le mot de passe ne ressort jamais', async () => {
    await serveur.creerAgenda('Marc');
    const lu = new Date('2027-01-10T08:00:00Z');
    await t.owner.db
      .update(connexions)
      .set({ derniereSynchro: lu, derniereTentative: lu, derniereErreur: 'Google 503' });
    expect((await poster('infomaniak-agenda', saisie)).json()).toEqual({ ok: true });
    expect(await agenda()).toMatchObject({
      fournisseur: 'infomaniak-agenda',
      etat: 'ok',
      reglages,
      secret: { present: true },
      // Google venait d'être lu ; Infomaniak, lui, ne l'a jamais été.
      derniereSynchro: null,
      derniereErreur: null,
    });
    const fichier = path.join(secretsDir, 'pilote.agenda.json');
    expect(JSON.parse(await readFile(fichier, 'utf8'))).toMatchObject({
      identifiant: 'marc',
      motDePasse: comptes.marc.motDePasse,
    });
    expect((await stat(fichier)).mode & 0o777).toBe(0o600);
    const r = await app.inject('/api/i/pilote/connexions');
    expect(r.body).not.toContain(comptes.marc.motDePasse);
  });

  it('mot de passe ressaisi : l’ancien refus s’efface, la date de lecture reste', async () => {
    const lu = new Date('2027-01-10T08:00:00Z');
    await t.owner.db.update(connexions).set({
      derniereSynchro: lu,
      derniereTentative: lu,
      derniereErreur: 'Infomaniak refuse.',
      etat: 'erreur',
    });
    expect((await poster('infomaniak-agenda', saisie)).json()).toEqual({ ok: true });
    const [c] = await t.owner.db.select().from(connexions).where(eq(connexions.kind, 'agenda'));
    expect(c).toMatchObject({
      etat: 'ok',
      derniereErreur: null,
      derniereTentative: null,
      derniereSynchro: lu,
    });
  });

  it('une confirmation ne vaut que pour le changement auquel elle répondait', async () => {
    const confirme = async () => (await agenda())?.reglages.passageConfirme;
    await t.owner.db
      .update(connexions)
      .set({ reglages: { ...reglages, passageConfirme: true } })
      .where(eq(connexions.kind, 'agenda'));
    await poster('infomaniak-agenda', saisie);
    expect(await confirme()).toBe(true);
    await withInstance(t.app.db, instance.id, (tx) =>
      configureConnexion(tx, {
        kind: 'agenda',
        fournisseur: 'google-agenda',
        reglages: { ...reglages, passageConfirme: true },
      }),
    );
    await poster('infomaniak-agenda', saisie);
    expect(await confirme()).toBe(false);
  });

  it('reconnecter Google pour les mails ou Drive ne reprend pas l’agenda', async () => {
    await withInstance(t.app.db, instance.id, brancherGoogle);
    expect((await agenda())?.fournisseur).toBe('infomaniak-agenda');
  });

  it('relire à la demande copie l’agenda, la minuterie des autres connexions n’y touche pas', async () => {
    const lu = async () => (await agenda())?.derniereSynchro;
    const regler = (r: typeof reglages | { frequence: '3h' }) =>
      withInstance(t.app.db, instance.id, (tx) =>
        tx.update(connexions).set({ reglages: r }).where(eq(connexions.kind, 'agenda')),
      );
    await regler({ ...reglages, frequence: '3h' });
    expect(await runSchedulerTick(t.app.db, { secretsDir, realWrites: false })).toBe(0);
    expect(await lu()).toBeNull();
    expect((await poster('agenda/sync')).statusCode).toBe(200);
    expect(await lu()).not.toBeNull();
    const liste = await app.inject('/api/i/pilote/agendas');
    expect(liste.json()).toMatchObject({ etat: 'ok', agendas: [{ nom: 'Marc', suivi: true }] });
    await regler(reglages);
  });

  it('revenir à Google Agenda, seulement si Google est connecté', async () => {
    const sans = await poster('agenda/google');
    expect(sans.statusCode).toBe(400);
    expect(sans.json()).toEqual({ error: 'Connectez d’abord le compte Google.' });
    await writeGoogleToken(secretsDir, 'pilote', {
      refresh_token: 'jeton-fictif',
      scope: 'calendar.events',
    });
    expect((await poster('agenda/google')).json()).toEqual({ ok: true });
    expect(await agenda()).toMatchObject({ fournisseur: 'google-agenda', etat: 'ok', reglages });
  });
});
