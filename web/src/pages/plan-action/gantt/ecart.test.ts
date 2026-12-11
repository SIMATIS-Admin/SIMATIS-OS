import { describe, expect, it } from 'vitest';
import type { PlanComplet } from '../../../api.js';
import { planGantt } from '../fixture.js';
import { depassementsContrat, ecartReference } from './ecart.js';

const copie = (c: PlanComplet): PlanComplet => JSON.parse(JSON.stringify(c)) as PlanComplet;
const modifier = (c: PlanComplet, id: string, patch: Partial<PlanComplet['actions'][number]>) => {
  const a = c.actions.find((x) => x.id === id)!;
  Object.assign(a, patch);
};

describe('Gantt : écart avec la référence', () => {
  it('sans référence, rien à comparer', () => {
    expect(ecartReference(planGantt(), null)).toEqual({
      decalees: [],
      ajoutees: [],
      retirees: 0,
      identique: true,
    });
  });

  it('un plan identique à sa référence n’a aucun écart', () => {
    const c = planGantt();
    expect(ecartReference(c, copie(c))).toMatchObject({ identique: true, decalees: [] });
  });

  it('compte les jours de décalage de la fin et du début', () => {
    const reference = planGantt();
    const actuel = copie(reference);
    modifier(actuel, 'a1', { fin: '2027-03-12' });
    modifier(actuel, 'a4', { debut: '2027-01-04' });
    const e = ecartReference(actuel, reference);
    expect(e.identique).toBe(false);
    expect(e.decalees).toEqual([
      {
        actionId: 'a1',
        ref: '1.1',
        titre: expect.any(String) as string,
        debutJours: 0,
        finJours: 14,
        reference: { debut: '2027-01-04', fin: '2027-02-26' },
      },
      {
        actionId: 'a4',
        ref: '1.3',
        titre: expect.any(String) as string,
        debutJours: -7,
        finJours: 0,
        reference: { debut: '2027-01-11', fin: '2027-06-25' },
      },
    ]);
  });

  it('une action avancée a un écart négatif', () => {
    const reference = planGantt();
    const actuel = copie(reference);
    modifier(actuel, 'a1', { fin: '2027-02-19' });
    expect(ecartReference(actuel, reference).decalees[0]?.finJours).toBe(-7);
  });

  it('distingue les actions ajoutées et retirées depuis la référence', () => {
    const reference = planGantt();
    const actuel = copie(reference);
    actuel.actions = actuel.actions.filter((a) => a.id !== 'a4');
    actuel.actions.push({ ...reference.actions[0]!, id: 'nouvelle', ref: '9.9' });
    const e = ecartReference(actuel, reference);
    expect(e.ajoutees.map((a) => a.id)).toEqual(['nouvelle']);
    expect(e.retirees).toBe(1);
    expect(e.decalees).toEqual([]);
    expect(e.identique).toBe(false);
  });

  it('ignore une action qui n’a pas de dates des deux côtés', () => {
    const reference = planGantt();
    const actuel = copie(reference);
    // a3 n'est pas placée dans la référence : la placer maintenant n'est pas un décalage.
    modifier(actuel, 'a3', { debut: '2027-03-01', fin: '2027-03-31' });
    expect(ecartReference(actuel, reference).decalees).toEqual([]);
  });
});

describe('Gantt : dates du contrat', () => {
  const dates = (liste: { id: string; date: string; actionId: string | null }[]) =>
    liste.map((d) => ({ ...d, libelle: 'Date fictive' }));

  it('signale une action dont la fin dépasse la date du contrat', () => {
    const c = planGantt();
    const r = depassementsContrat(c, dates([{ id: 'd1', date: '2027-02-12', actionId: 'a1' }]));
    expect(r).toEqual([{ dateId: 'd1', actionId: 'a1', ref: '1.1', jours: 14 }]);
  });

  it('ne signale ni une fin à temps, ni une date sans action, ni une action faite', () => {
    const c = planGantt();
    expect(
      depassementsContrat(
        c,
        dates([
          { id: 'd1', date: '2027-02-26', actionId: 'a1' },
          { id: 'd2', date: '2027-01-01', actionId: null },
          { id: 'd3', date: '2027-01-10', actionId: 'a2' },
        ]),
      ),
    ).toEqual([]);
  });

  it('ignore une action liée sans date de fin ou disparue', () => {
    const c = planGantt();
    expect(
      depassementsContrat(
        c,
        dates([
          { id: 'd1', date: '2027-01-01', actionId: 'a3' },
          { id: 'd2', date: '2027-01-01', actionId: 'inconnue' },
        ]),
      ),
    ).toEqual([]);
  });
});
