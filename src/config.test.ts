import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

const DATABASE_URL = 'postgres://simatis:secret@127.0.0.1:5433/simatis';
const BASE = { DATABASE_URL, APP_DB_PASSWORD: 'apppass' };

describe('loadConfig', () => {
  it('applies defaults when only the required variables are set', () => {
    expect(loadConfig(BASE)).toEqual({
      databaseUrl: DATABASE_URL,
      appDbRole: 'simatis_app',
      appDbPassword: 'apppass',
      host: '127.0.0.1',
      port: 3000,
      logLevel: 'info',
      secretsDir: './secrets/instances',
      mailsDir: null,
      realWrites: false,
      visioNomHote: 'Simatis',
      cockpitPrenom: 'Marc',
      backupStatusFile: './backup-status/last.json',
      site: null,
      sitePlanToken: null,
      vmaOsToken: null,
      vmaRelanceAuto: true,
      relaisUrl: null,
      relaisCleInscription: null,
      partageKdriveUrl: null,
      enrichissement: null,
      hotesAutorises: [],
      demo: true,
    });
  });

  it('reads the allowed private hosts, lower-cased, and refuses a URL or a port', () => {
    expect(
      loadConfig({ ...BASE, HOTES_AUTORISES: 'serveur.exemple.ts.net, Autre.Exemple.ts.net' })
        .hotesAutorises,
    ).toEqual(['serveur.exemple.ts.net', 'autre.exemple.ts.net']);
    expect(loadConfig({ ...BASE, HOTES_AUTORISES: '' }).hotesAutorises).toEqual([]);
    expect(() =>
      loadConfig({ ...BASE, HOTES_AUTORISES: 'https://serveur.exemple.ts.net' }),
    ).toThrow(/HOTES_AUTORISES/);
    expect(() => loadConfig({ ...BASE, HOTES_AUTORISES: 'serveur.exemple.ts.net:443' })).toThrow(
      /HOTES_AUTORISES/,
    );
  });

  it('DEMO=off coupe les démos, vide ou on les garde, autre valeur refusée', () => {
    expect(loadConfig({ ...BASE, DEMO: 'off' }).demo).toBe(false);
    expect(loadConfig({ ...BASE, DEMO: '' }).demo).toBe(true);
    expect(loadConfig({ ...BASE, DEMO: 'on' }).demo).toBe(true);
    expect(() => loadConfig({ ...BASE, DEMO: 'non' })).toThrow(/DEMO/);
  });

  it('reads the agents relay URL, empty meaning unset, and refuses another scheme', () => {
    expect(loadConfig({ ...BASE, RELAIS_URL: 'https://relais.example' }).relaisUrl).toBe(
      'https://relais.example',
    );
    expect(loadConfig({ ...BASE, RELAIS_URL: '' }).relaisUrl).toBeNull();
    expect(() => loadConfig({ ...BASE, RELAIS_URL: 'ftp://relais.example' })).toThrow(/RELAIS_URL/);
  });

  it('reads the shared-space kDrive link, empty meaning unset, and refuses another scheme', () => {
    expect(
      loadConfig({ ...BASE, PARTAGE_KDRIVE_URL: 'https://kdrive.example/dossier' })
        .partageKdriveUrl,
    ).toBe('https://kdrive.example/dossier');
    expect(loadConfig({ ...BASE, PARTAGE_KDRIVE_URL: '' }).partageKdriveUrl).toBeNull();
    expect(() => loadConfig({ ...BASE, PARTAGE_KDRIVE_URL: 'ftp://x' })).toThrow(
      /PARTAGE_KDRIVE_URL/,
    );
  });

  it('reads the relay registration key, empty meaning unset', () => {
    expect(
      loadConfig({ ...BASE, RELAIS_CLE_INSCRIPTION: 'cle-fictive' }).relaisCleInscription,
    ).toBe('cle-fictive');
    expect(loadConfig({ ...BASE, RELAIS_CLE_INSCRIPTION: '' }).relaisCleInscription).toBeNull();
  });

  it('turns the Test de VMA automatic reminders on unless set to off', () => {
    expect(loadConfig(BASE).vmaRelanceAuto).toBe(true);
    expect(loadConfig({ ...BASE, VMA_RELANCE_AUTO: '' }).vmaRelanceAuto).toBe(true);
    expect(loadConfig({ ...BASE, VMA_RELANCE_AUTO: 'off' }).vmaRelanceAuto).toBe(false);
  });

  it('reads the plan page token, empty meaning unset, and refuses a short one', () => {
    const token = 'p'.repeat(32);
    expect(loadConfig({ ...BASE, SITE_PLAN_TOKEN: token }).sitePlanToken).toBe(token);
    expect(loadConfig({ ...BASE, SITE_PLAN_TOKEN: '' }).sitePlanToken).toBeNull();
    expect(() => loadConfig({ ...BASE, SITE_PLAN_TOKEN: 'court' })).toThrow(/32/);
  });

  it('reads the Test de VMA invitation token, empty meaning unset', () => {
    const token = 'y'.repeat(32);
    expect(loadConfig({ ...BASE, VMA_OS_TOKEN: token }).vmaOsToken).toBe(token);
    expect(loadConfig({ ...BASE, VMA_OS_TOKEN: '' }).vmaOsToken).toBeNull();
  });

  it('enables AI enrichment only with an OpenAI key, with safe defaults and bounded limits', () => {
    expect(loadConfig({ ...BASE, OPENAI_API_KEY: '' }).enrichissement).toBeNull();
    expect(loadConfig({ ...BASE, OPENAI_API_KEY: 'cle-fictive' }).enrichissement).toEqual({
      cle: 'cle-fictive',
      modele: 'gpt-5-mini',
      lotMax: 10,
      budgetJetons: 400000,
    });
    expect(
      loadConfig({ ...BASE, OPENAI_API_KEY: 'cle-fictive', ENRICHISSEMENT_LOT_MAX: '25' })
        .enrichissement?.lotMax,
    ).toBe(25);
    for (const lot of ['0', '51'])
      expect(() =>
        loadConfig({ ...BASE, OPENAI_API_KEY: 'cle-fictive', ENRICHISSEMENT_LOT_MAX: lot }),
      ).toThrow(/ENRICHISSEMENT_LOT_MAX/);
  });

  it('reads the website contact settings, empty values meaning unset', () => {
    const token = 'x'.repeat(32);
    expect(
      loadConfig({ ...BASE, SITE_CONTACT_URL: 'https://simatis.fr', SITE_CONTACT_TOKEN: token })
        .site,
    ).toEqual({ url: 'https://simatis.fr', token });
    expect(loadConfig({ ...BASE, SITE_CONTACT_URL: '', SITE_CONTACT_TOKEN: '' }).site).toBeNull();
  });

  it('rejects website contact settings that are incomplete or unsafe', () => {
    expect(() => loadConfig({ ...BASE, SITE_CONTACT_URL: 'https://simatis.fr' })).toThrow(
      /vont ensemble/,
    );
    expect(() =>
      loadConfig({ ...BASE, SITE_CONTACT_URL: 'https://simatis.fr', SITE_CONTACT_TOKEN: 'court' }),
    ).toThrow(/SITE_CONTACT_TOKEN/);
    expect(() =>
      loadConfig({ ...BASE, SITE_CONTACT_URL: 'ftp://x', SITE_CONTACT_TOKEN: 'x'.repeat(32) }),
    ).toThrow(/SITE_CONTACT_URL/);
  });

  it('reads explicit values', () => {
    const config = loadConfig({
      ...BASE,
      HOST: '0.0.0.0',
      PORT: '4300',
      LOG_LEVEL: 'debug',
      APP_DB_ROLE: 'app_test',
      SECRETS_DIR: '/app/secrets/instances',
      MAILS_DIR: '/mails',
      REAL_WRITES: 'on',
    });
    expect(config).toMatchObject({
      host: '0.0.0.0',
      port: 4300,
      logLevel: 'debug',
      appDbRole: 'app_test',
      secretsDir: '/app/secrets/instances',
      mailsDir: '/mails',
      realWrites: true,
      visioNomHote: 'Simatis',
      cockpitPrenom: 'Marc',
    });
  });

  it('accepts the postgresql:// scheme', () => {
    const url = 'postgresql://simatis:secret@db:5432/simatis';
    expect(loadConfig({ ...BASE, DATABASE_URL: url }).databaseUrl).toBe(url);
  });

  it('names DATABASE_URL when it is missing', () => {
    expect(() => loadConfig({ APP_DB_PASSWORD: 'x' })).toThrow(/DATABASE_URL/);
  });

  it('names APP_DB_PASSWORD when it is missing', () => {
    expect(() => loadConfig({ DATABASE_URL })).toThrow(/APP_DB_PASSWORD/);
  });

  it('rejects a non-Postgres URL', () => {
    expect(() => loadConfig({ ...BASE, DATABASE_URL: 'mysql://user@host/db' })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('rejects a URL broken by a special character in the password', () => {
    expect(() =>
      loadConfig({ ...BASE, DATABASE_URL: 'postgres://simatis:ab/cd@db:5432/simatis' }),
    ).toThrow(/DATABASE_URL/);
  });

  it('rejects a non-numeric PORT', () => {
    expect(() => loadConfig({ ...BASE, PORT: 'abc' })).toThrow(/PORT/);
  });

  it('rejects an unknown LOG_LEVEL', () => {
    expect(() => loadConfig({ ...BASE, LOG_LEVEL: 'verbose' })).toThrow(/LOG_LEVEL/);
  });

  it('rejects a role name that is not a plain identifier', () => {
    expect(() => loadConfig({ ...BASE, APP_DB_ROLE: 'app; drop' })).toThrow(/APP_DB_ROLE/);
  });

  it('only enables real writes with REAL_WRITES=on', () => {
    expect(() => loadConfig({ ...BASE, REAL_WRITES: 'yes' })).toThrow(/REAL_WRITES/);
  });
});
