import { describe, expect, it } from 'vitest';
import { decider, type Sante } from './decider.js';

const T0 = Date.parse('2026-12-08T10:00:00Z');
const MIN = 60_000;
const H = 60 * MIN;
const OK: Sante = {
  joignable: true,
  backupOk: true,
  lastBackupAt: '2026-12-08T03:00:00Z',
  backupError: null,
};
const INJOIGNABLE: Sante = { joignable: false, internet: true };

describe('decider', () => {
  it('ne dit rien quand tout va bien', () => {
    expect(decider({}, OK, T0)).toEqual({ etat: {}, notifications: [] });
  });

  it('prévient une seule fois quand l’OS ne répond plus depuis 15 minutes', () => {
    let r = decider({}, INJOIGNABLE, T0);
    expect(r.notifications).toEqual([]);
    r = decider(r.etat, INJOIGNABLE, T0 + 14 * MIN);
    expect(r.notifications).toEqual([]);
    r = decider(r.etat, INJOIGNABLE, T0 + 15 * MIN);
    expect(r.notifications).toHaveLength(1);
    expect(r.notifications[0]?.message).toMatch(/ne répond plus depuis 15 minutes/);
    r = decider(r.etat, INJOIGNABLE, T0 + 60 * MIN);
    expect(r.notifications).toEqual([]);
  });

  it('annonce le retour de l’OS après une alerte, et seulement dans ce cas', () => {
    const apresAlerte = decider(decider({}, INJOIGNABLE, T0).etat, INJOIGNABLE, T0 + 20 * MIN).etat;
    const r = decider(apresAlerte, OK, T0 + 25 * MIN);
    expect(r.notifications.map((n) => n.message)).toEqual(["L'OS répond de nouveau."]);
    expect(r.etat).toEqual({});
    expect(decider(decider({}, INJOIGNABLE, T0).etat, OK, T0 + MIN).notifications).toEqual([]);
  });

  it('ne compte pas le temps où le poste lui-même est hors ligne', () => {
    let r = decider({}, INJOIGNABLE, T0);
    r = decider(r.etat, { joignable: false, internet: false }, T0 + 30 * MIN);
    expect(r.notifications).toEqual([]);
    r = decider(r.etat, INJOIGNABLE, T0 + 40 * MIN);
    expect(r.notifications).toEqual([]);
  });

  it('signale une sauvegarde en échec, rappelle toutes les 12 h, puis annonce le rétablissement', () => {
    const echec: Sante = { ...OK, backupOk: false, backupError: 'dépôt restic inaccessible' };
    let r = decider({}, echec, T0);
    expect(r.notifications.map((n) => n.message)).toEqual(['dépôt restic inaccessible']);
    r = decider(r.etat, echec, T0 + 11 * H);
    expect(r.notifications).toEqual([]);
    r = decider(r.etat, echec, T0 + 12 * H);
    expect(r.notifications).toHaveLength(1);
    r = decider(r.etat, OK, T0 + 13 * H);
    expect(r.notifications.map((n) => n.message)).toEqual(['Les sauvegardes sont rétablies.']);
    expect(r.etat).toEqual({});
  });

  it('signale une sauvegarde trop ancienne', () => {
    const ancienne: Sante = { ...OK, lastBackupAt: '2026-12-07T06:00:00Z' };
    const r = decider({}, ancienne, T0);
    expect(r.notifications.map((n) => n.message)).toEqual(['Aucune sauvegarde depuis 28 h.']);
  });

  it('signale la copie des fichiers en échec, à part de la sauvegarde, puis son rétablissement', () => {
    const reussie = { ok: true, derniereReussiteAt: '2026-12-08T02:30:00Z', erreur: null };
    const echec: Sante = {
      ...OK,
      copieFichiers: { ...reussie, ok: false, erreur: 'jeton refusé' },
    };
    let r = decider({}, echec, T0);
    expect(r.notifications).toEqual([
      { titre: 'SIMATIS OS — copie des fichiers', message: 'jeton refusé' },
    ]);
    r = decider(r.etat, echec, T0 + 11 * H);
    expect(r.notifications).toEqual([]);
    r = decider(r.etat, { ...OK, copieFichiers: reussie }, T0 + 12 * H);
    expect(r.notifications.map((n) => n.message)).toEqual(['La copie des fichiers est rétablie.']);
    expect(r.etat).toEqual({});
  });

  it('signale une copie des fichiers trop ancienne, et se tait si elle n’est pas installée', () => {
    const vieille: Sante = {
      ...OK,
      copieFichiers: { ok: true, derniereReussiteAt: '2026-12-07T02:30:00Z', erreur: null },
    };
    expect(decider({}, vieille, T0).notifications.map((n) => n.message)).toEqual([
      'Aucune copie des fichiers depuis 31 h.',
    ]);
    expect(decider({}, { ...OK, copieFichiers: null }, T0).notifications).toEqual([]);
  });
});
