import { describe, expect, it } from 'vitest';
import { nouvelleSalle } from './salle.js';

describe('nouvelleSalle', () => {
  it('donne une adresse kMeet qui ne se devine pas', () => {
    const salles = Array.from({ length: 200 }, nouvelleSalle);
    for (const s of salles)
      expect(s).toMatch(/^https:\/\/kmeet\.infomaniak\.com\/simatis-[a-z0-9]{24}$/);
    expect(new Set(salles).size).toBe(200);
    // Chaque lettre a sa chance : pas de tirage qui n'en servirait que quelques-unes.
    expect(new Set(salles.flatMap((s) => [...s.slice(-24)])).size).toBe(36);
  });
});
