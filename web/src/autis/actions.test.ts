import { expect, it } from 'vitest';
import { precisionAction, separerActions, titreTache } from './actions.js';

it('sépare les prochaines actions du reste de la synthèse', () => {
  const s = separerActions(
    [
      '## Synthèse',
      'Une fête fictive.',
      '',
      '## Prochaines actions',
      '- Appeler la mairie fictive (avant jeudi).',
      '- **Commander** les lampions',
      '',
      '## Annexe',
      '- Hors sujet',
    ].join('\n'),
  );
  expect(s.actions).toEqual(['Appeler la mairie fictive (avant jeudi).', 'Commander les lampions']);
  expect(s.reste).toContain('Une fête fictive.');
  expect(s.reste).toContain('- Hors sujet');
  expect(s.reste).not.toContain('Prochaines actions');
  expect(s.reste).not.toContain('lampions');
});
it('lit aussi les anciennes synthèses, avec responsable et échéance non précisés', () => {
  const { actions } = separerActions(
    [
      '### Prochaines actions :',
      '1. Contacter la mairie avant jeudi. **Responsable :** non précisé.',
      '2) Réserver la clairière',
      '   - Responsable : Camille Exemple',
      '   - Échéance : Non précisée',
      '* Prévenir les voisins',
      '  sans oublier le gardien',
    ].join('\n'),
  );
  expect(actions).toEqual([
    'Contacter la mairie avant jeudi.',
    'Réserver la clairière (Responsable : Camille Exemple)',
    'Prévenir les voisins sans oublier le gardien',
  ]);
});
it('ne propose rien quand il n’y a pas d’action, et ne perd aucun texte', () => {
  for (const vide of ['Aucune.', '- Aucune action explicite.', '- Non précisé']) {
    const texte = `## Synthèse\nTexte.\n\n## Prochaines actions\n${vide}`;
    expect(separerActions(texte)).toEqual({ reste: texte, actions: [] });
  }
  // Un paragraphe sans puce reste lisible tel quel.
  const libre = '## Prochaines actions\nOn verra la semaine prochaine.';
  expect(separerActions(libre)).toEqual({ reste: libre, actions: [] });
  expect(separerActions('Sans titre.')).toEqual({ reste: 'Sans titre.', actions: [] });
});
it('ne répète pas une action écrite deux fois', () => {
  expect(separerActions('## Prochaines actions\n- Écrire\n- Écrire').actions).toEqual(['Écrire']);
});
it('donne à la tâche un titre court, sans la parenthèse ni le point', () => {
  expect(titreTache('Appeler la mairie fictive (avant jeudi).')).toBe('Appeler la mairie fictive');
  expect(precisionAction('Appeler la mairie fictive (avant jeudi).')).toBe('avant jeudi');
  expect(precisionAction('Prévenir les voisins')).toBe('');
  expect(precisionAction('(Camille)')).toBe('');
  expect(titreTache('Prévenir les voisins')).toBe('Prévenir les voisins');
  expect(titreTache('(Camille)')).toBe('(Camille)');
  expect(titreTache('mot '.repeat(120)).length).toBeLessThanOrEqual(300);
});
