// @vitest-environment jsdom
import { cleanup, render, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { planGantt } from './fixture.js';
import { Raci } from './Raci.js';

const ligne = (ref: string) =>
  Array.from(document.querySelectorAll('tbody tr')).find(
    (tr) => tr.querySelector('.raci-ref')?.textContent === ref,
  ) as HTMLElement;
const cellule = (ref: string, acteur: string) =>
  ligne(ref).querySelector(`td[data-acteur="${acteur}"]`) as HTMLElement;
const controle = (ref: string) => ligne(ref).querySelector('td.raci-controle')!.textContent;

describe('Plan d’action : matrice RACI', () => {
  afterEach(() => cleanup());

  it('une colonne par acteur avec son camp, une ligne par action sous son chantier', () => {
    render(<Raci complet={planGantt()} />);
    const entetes = Array.from(document.querySelectorAll('thead th')).map((th) => th.textContent);
    expect(entetes).toEqual(
      expect.arrayContaining([
        expect.stringContaining('Consultant SIMATIS'),
        expect.stringContaining('Dirigeant Fictif'),
        expect.stringContaining('Prestataire fictif'),
        'Contrôle',
      ]),
    );
    expect(within(document.body).getByText('Chantier fictif')).toBeTruthy();
    expect(Array.from(document.querySelectorAll('.raci-ref')).map((e) => e.textContent)).toEqual([
      '1.1',
      '1.1.1',
      '1.2',
      '1.3',
      '1.4',
    ]);
  });

  it('une cellule liste les rôles distincts ; une étoile signale une période', () => {
    render(<Raci complet={planGantt()} />);
    expect(cellule('1.1', 'u1').textContent).toBe('R* · A');
    expect(cellule('1.1', 'u2').textContent).toBe('R*');
    expect(cellule('1.3', 'u1').textContent).toBe('R');
    expect(cellule('1.3', 'u2').textContent).toBe('');
    expect(cellule('1.1', 'u1').getAttribute('title')).toContain('R jusqu’au 31/01/2027');
    expect(cellule('1.1', 'u2').getAttribute('title')).toContain('R à partir du 01/02/2027');
  });

  it('contrôle : pas de R, pas de A ; rien quand tout est en ordre ni sur une sous-action', () => {
    render(<Raci complet={planGantt()} />);
    expect(controle('1.1')).toBe('');
    expect(controle('1.2')).toBe('Pas de R · Pas de A');
    expect(controle('1.3')).toBe('Pas de A');
    expect(controle('1.1.1')).toBe('');
  });

  it('contrôle : plusieurs A sans période', () => {
    const c = planGantt();
    c.responsabilites.push({
      id: 'r9',
      actionId: 'a1',
      acteurId: 'u2',
      role: 'A',
      du: null,
      au: null,
    });
    render(<Raci complet={c} />);
    expect(controle('1.1')).toBe('Plusieurs A');
  });

  it('rappelle la signification des lettres', () => {
    render(<Raci complet={planGantt()} />);
    expect(document.body.textContent).toContain('R : réalise');
    expect(document.body.textContent).toContain('* sur une période');
  });
});
