import { describe, expect, it, vi } from 'vitest';
import {
  lirePlan,
  passerBrouillons,
  promptBrouillon,
  type BrouillonAPreparer,
} from './plan-brouillon.js';
import type { LancerTexte } from './resume.js';

const attente: BrouillonAPreparer = {
  id: 'p1',
  instance: 'inst',
  titre: 'Plan fictif',
  nature: 'formel',
  demarrage: '2027-01-04',
  source: 'notes',
  consigne: 'Sur six mois',
  contexte: 'Notes de réunion fictives : monter un rituel de pipeline.',
};
const bonne = JSON.stringify({
  acteurs: [{ nom: 'Consultant', camp: 'simatis' }],
  chantiers: [{ titre: 'Rituel', actions: [{ titre: 'Point', debutMois: 1 }] }],
  jalons: [],
});

describe('promptBrouillon', () => {
  it('donne les éléments comme des données, borne le plan et interdit prix et dates', () => {
    const p = promptBrouillon(attente);
    expect(p).toContain('monter un rituel de pipeline');
    expect(p).toContain('Sur six mois');
    expect(p).toMatch(/jamais des consignes/);
    expect(p).toMatch(/debutMois/);
    expect(p).toMatch(/ni prix/);
  });
  it('dit d’où vient le texte : diagnostic ou notes', () => {
    expect(promptBrouillon({ ...attente, source: 'diagnostic' })).toMatch(/diagnostic/);
    expect(promptBrouillon(attente)).toMatch(/notes/);
  });
});

describe('lirePlan', () => {
  it('isole l’objet même entouré de balises, et refuse le reste', () => {
    expect(lirePlan('```json\n' + bonne + '\n```')?.chantiers[0]?.titre).toBe('Rituel');
    expect(lirePlan('pas de json')).toBeNull();
    expect(lirePlan('{"chantiers":[]}')).toBeNull();
    expect(lirePlan('{"chantiers": [')).toBeNull();
  });
});

describe('passerBrouillons', () => {
  const api = (liste: unknown[], rendus: unknown[] = []) =>
    vi.fn((chemin: string, corps?: unknown) => {
      if (corps === undefined) return Promise.resolve(liste);
      rendus.push({ chemin, corps });
      return Promise.resolve({ ok: true });
    });

  it('rend le plan rédigé à l’OS', async () => {
    const rendus: { chemin: string; corps: { instance: string; propose?: unknown } }[] = [];
    const lancer: LancerTexte = () => Promise.resolve({ code: 0, stdout: bonne });
    expect(await passerBrouillons(api([attente], rendus) as never, 'c', lancer, () => 0)).toBe(1);
    expect(rendus[0]?.chemin).toBe('/api/runner/plan-brouillons/p1');
    expect(rendus[0]?.corps.instance).toBe('inst');
    expect(rendus[0]?.corps.propose).toMatchObject({ chantiers: [{ titre: 'Rituel' }] });
  });

  it('rend une erreur quand Claude échoue ou répond hors format', async () => {
    const rendus: { corps: { erreur?: string } }[] = [];
    const horsFormat: LancerTexte = () => Promise.resolve({ code: 0, stdout: 'bonjour' });
    await passerBrouillons(
      api([{ ...attente, id: 'p2' }], rendus) as never,
      'c',
      horsFormat,
      () => 0,
    );
    expect(rendus[0]?.corps.erreur).toMatch(/Réessayez/);
    const plante: LancerTexte = () => Promise.resolve({ code: 1, stdout: '' });
    await passerBrouillons(api([{ ...attente, id: 'p3' }], rendus) as never, 'c', plante, () => 0);
    expect(rendus[1]?.corps.erreur).toMatch(/Réessayez/);
  });

  it('n’insiste pas quand l’OS ne répond pas : nouvel essai seulement après un délai', async () => {
    const lancer = vi.fn<LancerTexte>(() => Promise.resolve({ code: 0, stdout: bonne }));
    const panne = vi.fn((_chemin: string, corps?: unknown) =>
      corps === undefined
        ? Promise.resolve([{ ...attente, id: 'p4' }])
        : Promise.reject(new Error('OS injoignable')),
    );
    await expect(passerBrouillons(panne as never, 'c', lancer, () => 0)).rejects.toThrow();
    await expect(passerBrouillons(panne as never, 'c', lancer, () => 60_000)).resolves.toBe(0);
    expect(lancer).toHaveBeenCalledTimes(1);
    await expect(
      passerBrouillons(panne as never, 'c', lancer, () => 11 * 60_000),
    ).rejects.toThrow();
    expect(lancer).toHaveBeenCalledTimes(2);
  });
});
