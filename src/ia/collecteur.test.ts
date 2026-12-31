import { execFile } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { analyserUsageClaude } = require('../../scripts/collect-ai-limits.cjs') as {
  analyserUsageClaude: (
    sortie: string,
    maintenant: Date,
  ) => {
    fenetre5h: { restant: number; reinitialiseLe: string | null };
    hebdomadaire: { restant: number; reinitialiseLe: string | null };
  };
};

describe('collecteur des limites Claude', () => {
  it('transforme les pourcentages utilisés en capacité restante', () => {
    const maintenant = new Date(2026, 10, 12, 15, 0);
    const resultat = analyserUsageClaude(
      `Current session: 2% used · resets Nov 12 at 7:59pm (Europe/Paris)
Current week (all models): 71% used · resets Nov 13 at 1:59pm (Europe/Paris)`,
      maintenant,
    );

    expect(resultat).toEqual({
      fenetre5h: {
        restant: 98,
        reinitialiseLe: new Date(2026, 10, 12, 19, 59).toISOString(),
      },
      hebdomadaire: {
        restant: 29,
        reinitialiseLe: new Date(2026, 10, 13, 13, 59).toISOString(),
      },
    });
  });

  it('accepte une heure de réinitialisation sans minutes', () => {
    const maintenant = new Date(2026, 10, 12, 15, 0);
    const resultat = analyserUsageClaude(
      `Current session: 3% used · resets Nov 12 at 8pm (Europe/Paris)
Current week (all models): 71% used · resets Nov 13 at 2pm (Europe/Paris)`,
      maintenant,
    );

    expect(resultat.fenetre5h.reinitialiseLe).toBe(new Date(2026, 10, 12, 20, 0).toISOString());
    expect(resultat.hebdomadaire.reinitialiseLe).toBe(new Date(2026, 10, 13, 14, 0).toISOString());
  });

  it('lit la forme de décembre 2026 : durée écoulée en plus, année après le jour', () => {
    const sortie = [
      'Current session: 5% used · 24m of 5h · resets Dec 28 at 4:30pm (Europe/Paris)',
      'Current week (all models): 15% used · day 3 of 7 · resets Jan 1, 2027 at 2pm (Europe/Paris)',
      'Current week (Fable): 16% used · resets Jan 1, 2027 at 2pm (Europe/Paris)',
    ].join('\n');
    const limites = analyserUsageClaude(sortie, new Date(2026, 11, 28, 12));
    expect(limites.fenetre5h).toEqual({
      restant: 95,
      reinitialiseLe: new Date(2026, 11, 28, 16, 30).toISOString(),
    });
    expect(limites.hebdomadaire).toEqual({
      restant: 85,
      reinitialiseLe: new Date(2027, 0, 1, 14).toISOString(),
    });
  });

  it('lit une fenêtre terminée, sans date de réinitialisation', () => {
    const limites = analyserUsageClaude(
      `Current session: 0% used
Current week (all models): 58% used · day 7 of 7 · resets Jan 1, 2027 at 2pm (Europe/Paris)`,
      new Date(2026, 11, 31, 18, 30),
    );
    expect(limites.fenetre5h).toEqual({ restant: 100, reinitialiseLe: null });
    expect(limites.hebdomadaire.restant).toBe(42);
  });

  it('refuse une date présente mais illisible, et cite les lignes reçues quand il en manque', () => {
    const semaine =
      'Current week (all models): 58% used · resets Jan 1, 2027 at 2pm (Europe/Paris)';
    const maintenant = new Date(2026, 11, 31, 18, 30);
    expect(() =>
      analyserUsageClaude(`Current session: 4% used · resets soon\n${semaine}`, maintenant),
    ).toThrow('illisible');
    expect(() => analyserUsageClaude(semaine, maintenant)).toThrow(
      'Current week (all models): 58%',
    );
  });
});

// Le programme entier, avec de faux « claude » et « codex » : ce qu'il écrit quand un relevé échoue.
// Il lance de vrais processus : un délai large évite un échec sur une machine chargée.
describe('relevé des limites Claude', { timeout: 30_000 }, () => {
  const script = fileURLToPath(new URL('../../scripts/collect-ai-limits.cjs', import.meta.url));
  let dossier: string;
  let fichier: string;

  const programme = async (nom: string, contenu: string) => {
    const chemin = path.join(dossier, nom);
    await writeFile(chemin, `#!/bin/sh\n${contenu}\n`);
    await chmod(chemin, 0o755);
    return chemin;
  };
  const relever = async (usage: string, statut = `echo '{"loggedIn":true}'`) => {
    const claude = await programme(
      'claude',
      `if [ "$1" = auth ]; then ${statut}; else ${usage}; fi`,
    );
    const codex = await programme(
      'codex',
      `read l; echo '{"id":1}'; read l; echo '{"id":2,"error":{}}'`,
    );
    const { stdout } = await promisify(execFile)(process.execPath, [script], {
      env: { ...process.env, CLAUDE_BIN: claude, CODEX_BIN: codex, IA_LIMITS_FILE: fichier },
    });
    return {
      journal: stdout,
      ecrit: JSON.parse(await readFile(fichier, 'utf8')) as Record<string, unknown>,
    };
  };
  const ilYA = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const mesure = (mesureLe: string, fin5h: string) => ({
    mesureLe,
    plan: 'Max',
    fenetre5h: { restant: 64, reinitialiseLe: fin5h },
    hebdomadaire: { restant: 42, reinitialiseLe: ilYA(-3 * 24 * 60) },
  });
  const deja = (claude: object, actualiseLe = ilYA(5)) =>
    writeFile(fichier, JSON.stringify({ actualiseLe, claude }));

  beforeEach(async () => {
    dossier = await mkdtemp(path.join(tmpdir(), 'simatis-collecteur-'));
    fichier = path.join(dossier, 'limites.json');
  });
  afterEach(async () => {
    await rm(dossier, { recursive: true, force: true });
  });

  it('garde la dernière mesure, avec son heure, et note la raison', async () => {
    const avant = mesure(ilYA(10), ilYA(-60));
    await deja(avant);
    const { ecrit, journal } = await relever('echo "service occupé" >&2; exit 1');
    expect(ecrit.claude).toEqual(avant);
    expect(ecrit.actualiseLe).not.toBe(avant.mesureLe);
    expect(journal).toContain('service occupé');
  });

  it('prend l’heure du relevé quand l’ancienne mesure ne porte pas la sienne', async () => {
    const { mesureLe, ...ancienne } = mesure(ilYA(5), ilYA(-60));
    await deja(ancienne, mesureLe);
    expect((await relever('exit 1')).ecrit.claude).toEqual({ ...ancienne, mesureLe });
  });

  it('rend tout le quota d’une fenêtre finie depuis la dernière mesure', async () => {
    const avant = mesure(ilYA(10), ilYA(2));
    await deja(avant);
    expect((await relever('exit 1')).ecrit.claude).toEqual({
      ...avant,
      fenetre5h: { restant: 100, reinitialiseLe: null },
    });
  });

  it('oublie une mesure de plus de deux heures', async () => {
    await deja(mesure(ilYA(125), ilYA(-60)));
    const { ecrit } = await relever('exit 1');
    expect(ecrit).not.toHaveProperty('claude');
    expect(ecrit).not.toHaveProperty('claudeDeconnecte');
  });

  it('dit quand Claude est déconnecté, sans garder l’ancienne mesure', async () => {
    await deja(mesure(ilYA(10), ilYA(-60)));
    const { ecrit } = await relever('exit 1', `echo '{"loggedIn":false}'; exit 1`);
    expect(ecrit).toMatchObject({ claudeDeconnecte: true });
    expect(ecrit).not.toHaveProperty('claude');
  });

  it('date une mesure réussie de l’heure du relevé', async () => {
    const { ecrit } = await relever(
      `echo 'Current session: 3% used · resets Jan 2, 2027 at 8pm (Europe/Paris)'; echo 'Current week (all models): 58% used · resets Jan 3, 2027 at 2pm (Europe/Paris)'`,
      `echo '{"loggedIn":true,"subscriptionType":"max"}'`,
    );
    expect(ecrit.claude).toMatchObject({
      mesureLe: ecrit.actualiseLe,
      plan: 'Max',
      fenetre5h: { restant: 97 },
    });
  });
});
