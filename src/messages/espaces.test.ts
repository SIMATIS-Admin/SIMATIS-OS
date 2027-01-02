import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { createInstance } from '../instances/service.js';
import { parEspace } from './espaces.js';

describe('Un travail régulier par espace', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    await createInstance(t.owner.db, { slug: 'mandat', nom: 'Mandat', type: 'mandat' });
    await createInstance(t.owner.db, { slug: 'demo', nom: 'Démo', type: 'prospect' });
  });
  afterAll(() => t.drop());

  it('un espace qui tarde ou échoue ne retient pas les autres', async () => {
    const tours: string[] = [];
    const ennuis: unknown[] = [];
    let finir = () => {};
    const lent = new Promise<void>((ok) => (finir = ok));
    const arreter = parEspace(
      t.app.db,
      async (i) => {
        tours.push(i.slug);
        if (i.slug === 'siege') return lent;
        throw new Error('panne');
      },
      { everyMs: 10, onError: (e, slug) => void ennuis.push([(e as Error).message, slug]) },
    );
    await vi.waitFor(() =>
      expect(tours.filter((s) => s === 'mandat').length).toBeGreaterThanOrEqual(3),
    );
    expect(tours.filter((s) => s === 'siege')).toHaveLength(1);
    expect(tours).not.toContain('demo');
    expect(ennuis[0]).toEqual(['panne', 'mandat']);
    // L'arrêt attend ce qui est commencé.
    let arrete = false;
    const fin = arreter().then(() => (arrete = true));
    await new Promise((ok) => setTimeout(ok, 50));
    expect(arrete).toBe(false);
    finir();
    await fin;
    const total = tours.length;
    await new Promise((ok) => setTimeout(ok, 50));
    expect(tours).toHaveLength(total);
  });
});
