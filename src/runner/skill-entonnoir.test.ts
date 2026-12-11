import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { ROUTINES } from '../routines/params.js';

// La skill vit hors de l'OS une fois installée : ce test évite qu'elle décroche de la routine et des
// outils que l'OS lui offre.
describe('skill Taux de l’entonnoir', () => {
  const lire = () => readFile('runner/skills/estimer-entonnoir/SKILL.md', 'utf8');

  it('porte le nom de la skill de la routine', async () => {
    const routine = ROUTINES.find((r) => r.cle === 'objectif');
    expect(await lire()).toMatch(new RegExp(`^---\\nname: ${routine?.skill}\\n`));
  });

  it('nomme les outils de l’OS et les quatre étapes de départ', async () => {
    const skill = await lire();
    for (const mot of [
      'contexte_objectif',
      'proposer_taux_entonnoir',
      'etape_routine',
      'rapport_routine',
      '`contact`',
      '`reponse`',
      '`rdv`',
      '`proposition`',
    ])
      expect(skill).toContain(mot);
  });
});
