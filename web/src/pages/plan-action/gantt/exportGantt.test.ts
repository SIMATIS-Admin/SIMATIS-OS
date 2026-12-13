// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUJOURDHUI_FICTIF, planGantt } from '../fixture.js';
import { exporterGanttPdf, htmlExportGantt } from './exportGantt.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('Export PDF du Gantt : le document', () => {
  const html = () => htmlExportGantt(planGantt(), AUJOURDHUI_FICTIF, '<style>.x{}</style>');
  const doc = () => new DOMParser().parseFromString(html(), 'text/html');

  it('est en A3 paysage, en français, avec le titre du plan et son titre de page', () => {
    expect(html()).toMatch(/@page\s*{\s*size:\s*A3 landscape/);
    expect(doc().documentElement.lang).toBe('fr');
    expect(doc().title).toBe('Plan fictif — Gantt');
    expect(doc().querySelector('h1')?.textContent).toBe('Plan fictif');
  });

  it('reprend l’en-tête et le pied des rendus clients : nature, période, démarrage, export', () => {
    const d = doc();
    expect(d.querySelector('.gt-export-surtitre')?.textContent).toBe('Plan d’action · Plan formel');
    const texte = d.body.textContent ?? '';
    expect(texte).toMatch(/Du \d{2}\/\d{2}\/\d{4} au \d{2}\/\d{2}\/\d{4}\./);
    expect(texte).toContain('Démarrage : 04/01/2027');
    expect(texte).toContain('Sans responsable');
    expect(d.querySelector('.gt-export-pied')?.textContent).toBe(
      'SIMATIS Conseil & FormationPlan fictif · exporté le 20/01/2027',
    );
  });

  it('dessine en synthèse, chantiers dépliés, en zoom mois, sans glisser', () => {
    const d = doc();
    const ids = new Set(
      Array.from(d.querySelectorAll('rect[data-action]')).map((r) => r.getAttribute('data-action')),
    );
    // La sous-action a2 se dessine sur la ligne de son action 1.1, qui n'a pas de barre propre.
    expect([...ids].sort()).toEqual(['a2', 'a4', 'a5']);
    expect(d.body.textContent).toContain('Première action');
    expect(d.body.textContent).not.toContain('Sous-action fictive');
    expect(d.querySelector('[data-corps]')).toBeNull();
    expect(d.querySelector('[data-poignee-fin]')).toBeNull();
  });

  it('ne contient ni note privée, ni bouton', () => {
    expect(html()).not.toContain('NOTE PRIVEE');
    expect(html()).not.toContain('<button');
  });

  it('protège un titre qui contient du HTML', () => {
    const c = planGantt();
    c.plan.titre = 'Plan <b>fictif</b> & "test"';
    const d = new DOMParser().parseFromString(
      htmlExportGantt(c, AUJOURDHUI_FICTIF, ''),
      'text/html',
    );
    expect(d.title).toBe('Plan <b>fictif</b> & "test" — Gantt');
    expect(d.querySelector('h1 b')).toBeNull();
  });

  it('un plan commercial s’imprime en mois M1, M2… ; un plan formel en dates', () => {
    const c = planGantt();
    expect(htmlExportGantt(c, AUJOURDHUI_FICTIF, '')).not.toContain('>M1<');
    c.plan.nature = 'commercial';
    expect(htmlExportGantt(c, AUJOURDHUI_FICTIF, '')).toContain('>M1<');
    c.plan.demarrage = null;
    expect(htmlExportGantt(c, AUJOURDHUI_FICTIF, '')).not.toContain('>M1<');
  });

  it('embarque les feuilles de style données (le dessin en dépend)', () => {
    expect(html()).toContain('<style>.x{}</style>');
  });
});

describe('Export PDF du Gantt : l’impression', () => {
  it('crée une iframe isolée, imprime, puis l’enlève après l’impression', async () => {
    document.body.innerHTML = '<nav>Menu privé</nav>';
    const exporte = exporterGanttPdf(planGantt(), AUJOURDHUI_FICTIF);
    const frame = document.querySelector('iframe')!;
    expect(frame.srcdoc).toContain('A3 landscape');
    expect(frame.srcdoc).not.toContain('Menu privé');
    const imprimer = vi.spyOn(frame.contentWindow!, 'print').mockImplementation(() => {});
    vi.spyOn(frame.contentWindow!, 'focus').mockImplementation(() => {});
    frame.dispatchEvent(new Event('load'));
    await exporte;
    expect(imprimer).toHaveBeenCalledOnce();
    frame.contentWindow!.dispatchEvent(new Event('afterprint'));
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('signale un échec d’impression et enlève la copie', async () => {
    const exporte = exporterGanttPdf(planGantt(), AUJOURDHUI_FICTIF);
    const frame = document.querySelector('iframe')!;
    vi.spyOn(frame.contentWindow!, 'focus').mockImplementation(() => {});
    vi.spyOn(frame.contentWindow!, 'print').mockImplementation(() => {
      throw new Error('échec');
    });
    frame.dispatchEvent(new Event('load'));
    await expect(exporte).rejects.toThrow('L’export PDF a échoué');
    expect(document.querySelector('iframe')).toBeNull();
  });
});
