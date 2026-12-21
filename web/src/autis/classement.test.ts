import { expect, it } from 'vitest';
import { dossiersRecents, nomAffiche, notesDu, quand, sansAccents } from './classement.js';
import type { Brouillon } from './types.js';

const creeLe = new Date(2026, 11, 21, 10, 42).toISOString();
const note = (plus: Partial<Brouillon> = {}): Brouillon => ({
  id: 'n',
  titre: 'Session du 21/12/2026',
  nature: 'session',
  texte: '',
  revision: 1,
  creeLe,
  modifieLe: creeLe,
  archive: false,
  termine: true,
  morceaux: [],
  envoi: null,
  ...plus,
});

it('affiche la date et l’heure à la place d’un nom automatique, sans toucher aux noms choisis', () => {
  expect(quand(creeLe, new Date(2026, 11, 22))).toBe('21 déc. 10:42');
  expect(quand(creeLe, new Date(2027, 0, 2))).toBe('21 déc. 2026 10:42');
  expect(nomAffiche(note())).toContain('Session · 21 déc.');
  expect(nomAffiche(note({ titre: 'Atelier fictif' }))).toBe('Atelier fictif');
  // La date écrite n’est pas celle de la prise : quelqu’un l’a choisie.
  expect(nomAffiche(note({ titre: 'Session du 03/12/2026' }))).toBe('Session du 03/12/2026');
  expect(nomAffiche(note({ titre: '' }))).toBe('Sans titre');
});
it('répartit les notes par lieu et masque les prises déjà réunies', () => {
  const notes = [
    note({ id: 'a' }),
    note({ id: 'b', dossierId: 'd1' }),
    note({ id: 'c', archive: true, dossierId: 'd1' }),
    note({ id: 'f', parties: [{ id: 'a', titre: '', creeLe, debut: 0, nombre: 1 }] }),
  ];
  const ids = (lieu: string) => notesDu(notes, lieu).map((n) => n.id);
  expect(ids('')).toEqual(['f']);
  expect(ids('tous')).toEqual(['b', 'f']);
  expect(ids('d1')).toEqual(['b']);
  expect(ids('archives')).toEqual(['c']);
});
it('propose les dossiers des enregistrements modifiés le plus récemment', () => {
  const dossiers = ['d1', 'd2', 'd3'].map((id) => ({ id, nom: id, parentId: null }));
  const notes = [
    note({ id: 'a', dossierId: 'd1', modifieLe: '2026-12-01' }),
    note({ id: 'b', dossierId: 'd2', modifieLe: '2026-12-03' }),
    note({ id: 'c', dossierId: 'd2', modifieLe: '2026-12-02' }),
    note({ id: 'd', dossierId: 'disparu', modifieLe: '2026-12-05' }),
    note({ id: 'e', modifieLe: '2026-12-06' }),
  ];
  expect(dossiersRecents(notes, dossiers)).toEqual(['d2', 'd1']);
  expect(dossiersRecents(notes, dossiers, 1)).toEqual(['d2']);
});
it('compare sans accents ni majuscules', () => {
  expect(sansAccents('Éclairage À trier')).toBe('eclairage a trier');
});
