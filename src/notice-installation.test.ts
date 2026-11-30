import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

// La notice est suivie à la lettre par une personne non développeuse, ou par son agent.
describe('notice « version essentielle »', () => {
  const section = async () => {
    const texte = await readFile('docs/EXPLOITATION.md', 'utf8');
    return texte.split('## Installer un poste en version essentielle')[1]?.split('\n## ')[0] ?? '';
  };

  it('attend que l’app soit prête avant de créer l’espace', async () => {
    const lancements = (await section()).match(/docker compose up -d --build[^\n`]*/g) ?? [];
    expect(lancements.length).toBeGreaterThan(0);
    // Les migrations tournent au démarrage : sans --wait, la création de l'espace peut les devancer.
    for (const commande of lancements) expect(commande).toContain('--wait');
  });

  it('dit que Docker Desktop doit être lancé, pour mettre à jour et au quotidien', async () => {
    const texte = await section();
    expect(texte.split('### Mettre à jour')[1]).toContain('Lancer Docker Desktop');
    expect(texte).toContain('ne fonctionne que lorsque Docker Desktop est lancé');
  });
});
