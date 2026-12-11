import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PlanComplet } from '../../../api.js';
import { NATURES_PLAN } from '../libelles.js';
import { GanttVue } from './GanttVue.js';

const FRAME_ID = 'plan-gantt-export-pdf';
const echappe = (t: string) =>
  t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const jourFr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

const STYLE_IMPRESSION = `
  @page { size: A3 landscape; margin: 12mm; }
  html, body { background: #fff; color: #172b43; margin: 0; padding: 0; height: auto; overflow: visible; }
  body { font-family: system-ui, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .gt-export-entete { margin-bottom: 6mm; }
  .gt-export-entete h1 { margin: 0 0 2mm; font-size: 20pt; color: #12304a; }
  .gt-export-entete p { margin: 0; font-size: 10pt; color: #5a6b7d; }
  .gt-defile { overflow: visible; border: 0; border-radius: 0; }
  svg.gt { width: 100%; height: auto; }
  .gt-legende { margin-bottom: 4mm; }
`;

// Le document imprimé : le Gantt en lecture seule, tous les chantiers dépliés, zoom « mois » pour tenir
// sur la largeur d'un A3. Le dessin ne contient que des données partageables : aucune note privée.
export function htmlExportGantt(complet: PlanComplet, aujourdhui: string, styles = ''): string {
  const { plan } = complet;
  const dessin = renderToStaticMarkup(
    createElement(GanttVue, {
      complet,
      aujourdhui,
      zoom: 'mois',
      // Le plan commercial part avec l'offre : ses dates sont des hypothèses, on lit M1, M2…
      relatif: plan.nature === 'commercial' && !!plan.demarrage,
      replies: new Set<string>(),
    }),
  );
  const infos = [
    NATURES_PLAN[plan.nature],
    plan.demarrage ? `Démarrage : ${jourFr(plan.demarrage)}` : null,
    `Exporté le ${jourFr(aujourdhui)}`,
  ]
    .filter(Boolean)
    .join(' · ');
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${echappe(
    `${plan.titre} — Gantt`,
  )}</title>${styles}<style>${STYLE_IMPRESSION}</style></head><body><header class="gt-export-entete"><h1>${echappe(
    plan.titre,
  )}</h1><p>${echappe(infos)}</p></header>${dessin}</body></html>`;
}

// Même principe que l'export du résultat VMA : une copie isolée est imprimée par le navigateur,
// qui propose « Enregistrer en PDF ».
export function exporterGanttPdf(complet: PlanComplet, aujourdhui: string): Promise<void> {
  document.getElementById(FRAME_ID)?.remove();
  const frame = document.createElement('iframe');
  frame.id = FRAME_ID;
  frame.title = 'Export PDF du Gantt';
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:-10000px;width:420mm;height:1px;border:0';
  const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
    .map((n) => n.outerHTML)
    .join('');

  return new Promise((resolve, reject) => {
    frame.onload = () => {
      const imprimer = async () => {
        try {
          const fenetre = frame.contentWindow;
          if (!fenetre) throw new Error('La fenêtre d’export PDF est indisponible.');
          await frame.contentDocument?.fonts?.ready;
          fenetre.addEventListener('afterprint', () => frame.remove(), { once: true });
          fenetre.focus();
          fenetre.print();
          resolve();
        } catch {
          frame.remove();
          reject(new Error('L’export PDF a échoué. Veuillez réessayer.'));
        }
      };
      void imprimer();
    };
    frame.srcdoc = htmlExportGantt(complet, aujourdhui, styles);
    document.body.append(frame);
  });
}
