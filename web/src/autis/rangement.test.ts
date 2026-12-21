import { expect, it, vi } from 'vitest';
import { archiverNotes, rangerNotes, retablir } from './rangement.js';
import type { BibliothequeAutis } from './bibliotheque.js';
import type { Brouillon } from './types.js';

function carnet() {
  const notes = new Map<string, Brouillon>(
    ['a', 'b', 'c'].map((id) => [id, { id, dossierId: null, archive: false } as Brouillon]),
  );
  const change = (id: string, plus: Partial<Brouillon>) => {
    notes.set(id, { ...notes.get(id)!, ...plus });
    return Promise.resolve();
  };
  const deplacer = vi.fn((id: string, dossierId: string | null) => change(id, { dossierId }));
  const archiver = vi.fn((id: string, archive: boolean) => change(id, { archive }));
  return { b: { notes, deplacer, archiver } as unknown as BibliothequeAutis, deplacer, archiver };
}

it('range un par un, garde de quoi annuler et compte les échecs', async () => {
  const { b, deplacer } = carnet();
  deplacer.mockImplementationOnce(() => Promise.reject(new Error('Le réseau a coupé.')));
  const r = await rangerNotes(b, ['a', 'b', 'c'], 'd1');
  expect(r.echecs).toEqual(['a']);
  expect(r.erreur).toBe('Le réseau a coupé.');
  expect(r.avant.map((e) => e.id)).toEqual(['b', 'c']);
  expect(await retablir(b, r.avant)).toEqual({ restants: [], erreur: '' });
  expect(b.notes.get('b')!.dossierId).toBeNull();
});
it('ne redemande pas un rangement déjà en place', async () => {
  const { b, deplacer } = carnet();
  const r = await rangerNotes(b, ['a'], null);
  expect(deplacer).not.toHaveBeenCalled();
  expect(r.avant).toEqual([]);
});
it('annule un archivage, ignore une note disparue et garde ce qui reste à rétablir', async () => {
  const { b, archiver } = carnet();
  const { avant } = await archiverNotes(b, ['a', 'b', 'c'], true);
  b.notes.delete('a');
  archiver.mockImplementationOnce(() => Promise.reject(new Error('Connexion perdue.')));
  const r = await retablir(b, avant);
  expect(r.restants.map((e) => e.id)).toEqual(['b']);
  expect(r.erreur).toBe('Connexion perdue.');
  expect(b.notes.get('c')!.archive).toBe(false);
});
