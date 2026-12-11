import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { contacts } from '../crm/schema.js';
import { getInstanceBySlug } from '../instances/service.js';
import { runCommand } from './cli.js';

describe('contacts:separer', () => {
  let t: TestApp;
  let lines: string[];
  const run = async (...argv: string[]) => {
    lines = [];
    return runCommand(argv, { db: t.owner.db, out: (line) => lines.push(line) });
  };
  const ligne = async (nom: string) =>
    (
      await t.owner.pool.query<{ prenom: string | null; nom_famille: string | null }>(
        'select prenom, nom_famille from contacts where nom = $1',
        [nom],
      )
    ).rows[0];

  beforeAll(async () => {
    t = await setupTestApp();
    for (const slug of ['sep', 'sep-autre'])
      expect(await run('instance:create', '--slug', slug, '--nom', slug, '--type', 'propre')).toBe(
        0,
      );
    const sep = (await getInstanceBySlug(t.owner.db, 'sep'))!;
    const autre = (await getInstanceBySlug(t.owner.db, 'sep-autre'))!;
    await t.owner.db.insert(contacts).values([
      { instanceId: sep.id, nom: 'Alice FICTIVE' },
      { instanceId: sep.id, nom: 'Bruno Fictif' },
      { instanceId: sep.id, nom: 'Chloé' },
      { instanceId: sep.id, nom: 'Denis Jean FICTIF' },
      { instanceId: sep.id, nom: 'Le Fictif' },
      { instanceId: sep.id, nom: 'Émile Séparé', prenom: 'Émile', nomFamille: 'Séparé' },
      { instanceId: autre.id, nom: 'Fanny AILLEURS' },
    ]);
  });
  afterAll(async () => {
    await t.drop();
  });

  it('simule sans rien écrire et liste les cas douteux', async () => {
    expect(await run('contacts:separer', '--slug', 'sep')).toBe(0);
    const sortie = lines.join('\n');
    expect(sortie).toMatch(/2 contact/);
    expect(sortie).toContain('Chloé');
    expect(sortie).toContain('Denis Jean FICTIF');
    expect(sortie).toContain('Le Fictif');
    expect(sortie).not.toContain('Bruno Fictif');
    expect(sortie).not.toContain('Émile Séparé');
    expect(await ligne('Alice FICTIVE')).toEqual({ prenom: null, nom_famille: null });
  });

  it('avec --appliquer, sépare les cas sûrs, laisse les douteux et l’autre instance', async () => {
    expect(await run('contacts:separer', '--slug', 'sep', '--appliquer')).toBe(0);
    expect(await ligne('Alice FICTIVE')).toEqual({ prenom: 'Alice', nom_famille: 'FICTIVE' });
    expect(await ligne('Bruno Fictif')).toEqual({ prenom: 'Bruno', nom_famille: 'Fictif' });
    expect(await ligne('Le Fictif')).toEqual({ prenom: null, nom_famille: null });
    expect(await ligne('Émile Séparé')).toEqual({ prenom: 'Émile', nom_famille: 'Séparé' });
    expect(await ligne('Fanny AILLEURS')).toEqual({ prenom: null, nom_famille: null });
  });

  it('se relance sans effet', async () => {
    expect(await run('contacts:separer', '--slug', 'sep', '--appliquer')).toBe(0);
    expect(lines.join('\n')).toMatch(/0 contact/);
    expect(await ligne('Alice FICTIVE')).toEqual({ prenom: 'Alice', nom_famille: 'FICTIVE' });
  });
});
