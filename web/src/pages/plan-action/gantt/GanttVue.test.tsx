// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUJOURDHUI_FICTIF, planGantt } from '../fixture.js';
import { bornes, jourIndex, PX_PAR_JOUR, type Zoom } from './calcul.js';
import { GanttVue } from './GanttVue.js';

const LABEL_W = 300;
const rendre = (extra: Partial<Parameters<typeof GanttVue>[0]> = {}, complet = planGantt()) => {
  const onModifier = vi.fn().mockResolvedValue(undefined);
  const onBasculer = vi.fn();
  const r = render(
    <GanttVue
      complet={complet}
      aujourdhui={AUJOURDHUI_FICTIF}
      zoom="mois"
      relatif={false}
      replies={new Set()}
      synthese={false}
      onModifier={onModifier}
      onBasculer={onBasculer}
      {...extra}
    />,
  );
  return { ...r, onModifier, onBasculer };
};
const svg = () => document.querySelector('svg.gt') as SVGSVGElement;
const barres = (id: string) => Array.from(document.querySelectorAll(`rect[data-action="${id}"]`));
const xDuJour = (jour: string, zoom: Zoom = 'mois') =>
  LABEL_W + (jourIndex(jour) - bornes(planGantt()).debut) * PX_PAR_JOUR[zoom];

describe('Gantt : dessin', () => {
  afterEach(() => cleanup());

  it('dessine une barre par action datée, rien pour l’action sans date, qui invite à la placer', () => {
    rendre();
    for (const id of ['a1', 'a2', 'a4', 'a5']) expect(barres(id).length).toBeGreaterThan(0);
    expect(barres('a3')).toHaveLength(0);
    expect(screen.getByText('Cliquer pour placer')).toBeTruthy();
  });

  it('la barre change de couleur au passage de relais et reste neutre sans responsable', () => {
    rendre();
    expect(barres('a1').map((b) => b.getAttribute('class'))).toEqual([
      expect.stringContaining('gt-camp-simatis'),
      expect.stringContaining('gt-camp-client'),
    ]);
    expect(barres('a5')[0]!.getAttribute('class')).toContain('gt-camp-aucun');
  });

  it('repère le rituel continu (hachuré), l’action en retard et l’action faite', () => {
    rendre();
    expect(barres('a4')[0]!.getAttribute('class')).toContain('gt-continue');
    expect(document.querySelector('rect[data-hachure="a4"]')).toBeTruthy();
    expect(barres('a5')[0]!.getAttribute('class')).toContain('gt-retard');
    expect(barres('a1')[0]!.getAttribute('class')).not.toContain('gt-retard');
    expect(barres('a2')[0]!.getAttribute('class')).toContain('gt-faite');
  });

  it('place la barre selon les dates : début du 4 janvier, largeur en jours × px', () => {
    rendre();
    const b = barres('a2')[0]!;
    expect(Number(b.getAttribute('x'))).toBe(xDuJour('2027-01-04'));
    expect(Number(b.getAttribute('width'))).toBe(26 * PX_PAR_JOUR.mois); // du 4 au 29 janvier inclus
  });

  it('dessine les phases en bandeau, un losange par jalon et la ligne « aujourd’hui »', () => {
    rendre();
    expect(document.querySelector('rect[data-phase="ph1"]')).toBeTruthy();
    expect(screen.getAllByText('Semestre 1').length).toBeGreaterThan(0);
    expect(document.querySelector('polygon[data-jalon="j1"]')).toBeTruthy();
    const ligne = document.querySelector('line[data-aujourdhui]')!;
    expect(Number(ligne.getAttribute('x1'))).toBe(
      xDuJour(AUJOURDHUI_FICTIF) + PX_PAR_JOUR.mois / 2,
    );
  });

  it('pas de ligne « aujourd’hui » hors du plan', () => {
    rendre({ aujourdhui: '2030-01-01' });
    expect(document.querySelector('line[data-aujourdhui]')).toBeNull();
  });

  it('le zoom semaine élargit le diagramme et ajoute la graduation des semaines', () => {
    const { unmount } = rendre();
    const large = Number(svg().getAttribute('width'));
    expect(document.querySelectorAll('[data-semaine]')).toHaveLength(0);
    unmount();
    rendre({ zoom: 'semaine' });
    expect(Number(svg().getAttribute('width'))).toBeGreaterThan(large * 3);
    expect(document.querySelectorAll('[data-semaine]').length).toBeGreaterThan(20);
  });

  it('le mode relatif affiche M1 pour le mois du démarrage', () => {
    rendre({ relatif: true });
    expect(screen.getByText('M1')).toBeTruthy();
  });

  it('un chantier replié masque ses actions ; cliquer dessus appelle onBasculer', () => {
    const { onBasculer } = rendre();
    fireEvent.click(screen.getByText('Chantier fictif'));
    expect(onBasculer).toHaveBeenCalledWith('c1');
    cleanup();
    rendre({ replies: new Set(['c1']) });
    expect(barres('a1')).toHaveLength(0);
    expect(screen.queryByText('Première action')).toBeNull();
    expect(document.querySelector('polygon[data-jalon="j1"]')).toBeTruthy();
  });

  it('la légende ne cite que les camps et repères présents', () => {
    rendre();
    for (const t of [
      'SIMATIS conçoit, lance ou mène',
      'Tenu par l’équipe du client',
      'Sans responsable',
      'Action continue',
      'Jalon, bilan ou revue',
      'En retard',
    ])
      expect(screen.getAllByText(t).length).toBeGreaterThan(0);
    // Le prestataire tiers n'est responsable de rien : pas de puce « Tiers ».
    expect(screen.queryByText('Tiers')).toBeNull();
  });

  it('ne montre aucune note privée', () => {
    rendre();
    expect(document.body.textContent).not.toContain('NOTE PRIVEE');
  });
});

describe('Gantt : au style des rendus clients', () => {
  afterEach(() => cleanup());
  const synth = (extra: Partial<Parameters<typeof GanttVue>[0]> = {}, complet = planGantt()) =>
    rendre({ synthese: true, ...extra }, complet);

  it('coupe le libellé de phase au « : » en titre et sous-titre', () => {
    const p = planGantt();
    p.phases[0]!.libelle = 'Semestre 1 : installer le système';
    synth({}, p);
    expect(screen.getByText('Semestre 1')).toBeTruthy();
    expect(screen.getByText('installer le système')).toBeTruthy();
  });

  it('écrit les mois sur deux lignes : M1 puis janv. en relatif, janv. puis 2027 en dates', () => {
    const { unmount } = synth({ relatif: true });
    expect(screen.getByText('M1')).toBeTruthy();
    expect(screen.getAllByText('janv.').length).toBeGreaterThan(0);
    unmount();
    synth();
    expect(screen.getAllByText('2027').length).toBeGreaterThan(0);
  });

  it('numérote le chantier dans une pastille et dessine des barres en pilule', () => {
    synth();
    expect(document.querySelector('circle.gt-pastille-chantier')).toBeTruthy();
    const barre = barres('a4')[0]!;
    expect(Number(barre.getAttribute('rx'))).toBe(Number(barre.getAttribute('height')) / 2);
  });

  it('en synthèse, la sous-action se dessine sur la ligne de son action, sans ligne propre', () => {
    synth();
    expect(screen.queryByText('Sous-action fictive')).toBeNull();
    expect(barres('a2').length).toBeGreaterThan(0);
    expect(barres('a1')).toHaveLength(0);
    // Sans responsable propre, elle prend celui de son action au même moment (SIMATIS en janvier).
    expect(barres('a2')[0]!.getAttribute('class')).toContain('gt-camp-simatis');
  });

  it('pose le losange d’un jalon sur la ligne de son action, et une décision en trait vertical', () => {
    const p = planGantt();
    p.jalons.push(
      {
        id: 'j2',
        date: '2027-02-15',
        libelle: 'Point fictif',
        type: 'jalon',
        actionId: 'a4',
        atteintLe: null,
      },
      {
        id: 'j3',
        date: '2027-04-01',
        libelle: 'Décision fictive',
        type: 'decision',
        actionId: null,
        atteintLe: null,
      },
    );
    synth({}, p);
    const ligne = document.querySelector('[data-jalon="j2"]')!.closest('g.gt-ligne')!;
    expect(ligne.textContent).toContain('Rituel hebdomadaire');
    expect(document.querySelector('line[data-decision="j3"]')).toBeTruthy();
    expect(screen.getByText('Décision fictive')).toBeTruthy();
    expect(document.querySelector('[data-jalon="j3"]')).toBeNull();
  });

  it('une action continue sans fin court jusqu’au bout, sans poignée', () => {
    const p = planGantt();
    p.actions.find((a) => a.id === 'a4')!.fin = null;
    synth({}, p);
    expect(barres('a4').length).toBeGreaterThan(0);
    expect(document.querySelector('[data-corps="a4"]')).toBeNull();
  });

  it('« Cliquer pour placer » n’apparaît qu’en édition', () => {
    const { unmount } = synth();
    expect(screen.getByText('Cliquer pour placer')).toBeTruthy();
    unmount();
    synth({ onModifier: undefined });
    expect(screen.queryByText('Cliquer pour placer')).toBeNull();
  });

  it('montre l’avancement saisi par une partie hachurée', () => {
    const p = planGantt();
    p.actions.find((a) => a.id === 'a4')!.avancement = 50;
    synth({}, p);
    const fait = document.querySelector('rect[data-avancement="a4"]')!;
    const largeur = barres('a4').reduce((t, b) => t + Number(b.getAttribute('width')), 0);
    expect(Number(fait.getAttribute('width'))).toBe(largeur / 2);
  });
});

describe('Gantt : glisser', () => {
  afterEach(() => cleanup());
  const px = PX_PAR_JOUR.mois;
  const glisse = (cible: Element, jours: number) => {
    fireEvent.pointerDown(cible, { clientX: 500 });
    fireEvent.pointerMove(window, { clientX: 500 + jours * px });
    fireEvent.pointerUp(window, { clientX: 500 + jours * px });
  };
  const sel = (type: 'corps' | 'poignee-debut' | 'poignee-fin', id: string) =>
    document.querySelector(`[data-${type}="${id}"]`)!;

  it('déplacer le corps de +3 jours décale début et fin', async () => {
    const { onModifier } = rendre();
    glisse(sel('corps', 'a2'), 3);
    await waitFor(() =>
      expect(onModifier).toHaveBeenCalledWith('a2', { debut: '2027-01-07', fin: '2027-02-01' }),
    );
  });

  it('étirer la poignée droite ne change que la fin ; la gauche que le début', async () => {
    const { onModifier } = rendre();
    glisse(sel('poignee-fin', 'a2'), 5);
    await waitFor(() => expect(onModifier).toHaveBeenCalledWith('a2', { fin: '2027-02-03' }));
    glisse(sel('poignee-debut', 'a2'), -2);
    await waitFor(() => expect(onModifier).toHaveBeenCalledWith('a2', { debut: '2027-01-02' }));
  });

  it('une poignée ne passe jamais de l’autre côté de l’extrémité opposée', async () => {
    const { onModifier } = rendre();
    glisse(sel('poignee-fin', 'a2'), -100);
    await waitFor(() => expect(onModifier).toHaveBeenCalledWith('a2', { fin: '2027-01-04' }));
  });

  it('un geste sans déplacement n’envoie rien', () => {
    const { onModifier } = rendre();
    glisse(sel('corps', 'a2'), 0);
    expect(onModifier).not.toHaveBeenCalled();
  });

  it('un refus du serveur : la barre reprend sa position', async () => {
    const onModifier = vi.fn().mockRejectedValue(new Error('La fin précède le début'));
    rendre({ onModifier });
    const avant = barres('a2')[0]!.getAttribute('x');
    glisse(sel('corps', 'a2'), 3);
    await waitFor(() => expect(onModifier).toHaveBeenCalled());
    await waitFor(() => expect(barres('a2')[0]!.getAttribute('x')).toBe(avant));
  });

  it('cliquer sur la ligne d’une action sans date la place sur 7 jours à partir du jour cliqué', async () => {
    const { onModifier } = rendre();
    const zone = document.querySelector('[data-placer="a3"]')!;
    // jsdom place l'svg en x = 0 : le jour cliqué se déduit de clientX − 300 px de libellés.
    fireEvent.click(zone, { clientX: LABEL_W + 10 * px });
    await waitFor(() =>
      expect(onModifier).toHaveBeenCalledWith('a3', { debut: '2026-12-11', fin: '2026-12-17' }),
    );
  });

  it('en lecture (sans onModifier) : pas de poignée, pas de zone de placement', () => {
    rendre({ onModifier: undefined, onBasculer: undefined });
    expect(document.querySelector('[data-corps]')).toBeNull();
    expect(document.querySelector('[data-poignee-fin]')).toBeNull();
    expect(document.querySelector('[data-placer]')).toBeNull();
  });
});

describe('Gantt : écart avec la référence et dates du contrat', () => {
  afterEach(() => cleanup());

  const referenceAvecA1Tot = () => {
    const ref = planGantt();
    ref.actions.find((a) => a.id === 'a1')!.fin = '2027-02-12';
    return ref;
  };

  it('dessine un fantôme à la place de la référence pour l’action décalée seulement', () => {
    rendre({ reference: referenceAvecA1Tot() });
    const f = document.querySelector('rect[data-fantome="a1"]')!;
    expect(f).toBeTruthy();
    expect(Number(f.getAttribute('x'))).toBe(xDuJour('2027-01-04'));
    expect(Number(f.getAttribute('width'))).toBe(
      (jourIndex('2027-02-12') - jourIndex('2027-01-04') + 1) * PX_PAR_JOUR.mois,
    );
    expect(f.querySelector('title')?.textContent).toContain('Référence');
    expect(f.querySelector('title')?.textContent).toContain('+14 j');
    expect(document.querySelector('rect[data-fantome="a4"]')).toBeNull();
  });

  it('sans référence, aucun fantôme', () => {
    rendre();
    expect(document.querySelector('rect[data-fantome]')).toBeNull();
  });

  it('dessine les dates du contrat et signale l’action qui les dépasse', () => {
    rendre({
      contrat: [
        { id: 'd1', date: '2027-02-12', libelle: 'Livraison au contrat', actionId: 'a1' },
        { id: 'd2', date: '2027-06-30', libelle: 'Fin de phase', actionId: null },
      ],
    });
    expect(screen.getByText('Dates du contrat')).toBeTruthy();
    expect(screen.getByText('Livraison au contrat')).toBeTruthy();
    expect(document.querySelector('[data-contrat="d1"]')).toBeTruthy();
    expect(document.querySelector('[data-contrat="d2"]')).toBeTruthy();
    const depasse = document.querySelector('[data-depassement="a1"]')!;
    expect(depasse).toBeTruthy();
    expect(depasse.querySelector('title')?.textContent).toContain('dépasse de 14 j');
    expect(document.querySelector('[data-depassement="a4"]')).toBeNull();
  });
});
