import { describe, expect, it } from 'vitest';
import { demandeReconnexion } from './reconnexion.js';

describe('demandeReconnexion', () => {
  it('un clic vaut deux minutes, et une seule fois', () => {
    let heure = 0;
    const r = demandeReconnexion(() => heure);
    expect(r.prendre()).toBe(false);
    r.demander();
    heure = 119_000;
    expect(r.prendre()).toBe(true);
    expect(r.prendre()).toBe(false);
    r.demander();
    heure += 121_000;
    expect(r.prendre()).toBe(false);
  });
});
