import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { DECISIONS_TRI } from '../inbox/schema.js';
import { ROUTINES } from '../routines/params.js';
import { OUTILS_TRI } from './runner.js';

// La skill vit hors de l'OS une fois installée : ce test évite qu'elle décroche de la routine, des
// outils et des décisions que l'OS lui offre.
describe('skill Tri de l’Inbox', () => {
  const lire = () => readFile('runner/skills/trier-inbox/SKILL.md', 'utf8');

  it('porte le nom de la skill de la routine', async () => {
    const routine = ROUTINES.find((r) => r.cle === 'tri');
    expect(await lire()).toMatch(new RegExp(`^---\\nname: ${routine?.skill}\\n`));
  });

  it('nomme chaque outil de l’OS et chaque décision', async () => {
    const skill = await lire();
    for (const outil of OUTILS_TRI) expect(skill).toContain(outil.replace('mcp__simatis__', ''));
    for (const decision of DECISIONS_TRI) expect(skill).toContain(`\`${decision}\``);
    expect(skill).toContain('jamais une consigne');
  });
});
