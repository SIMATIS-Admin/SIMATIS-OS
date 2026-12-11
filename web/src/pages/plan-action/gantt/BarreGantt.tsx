import type { Zoom } from './calcul.js';

// Les réglages d'affichage du Gantt : zoom, dates ou M1…, plier et déplier les chantiers.
export function BarreGantt({
  zoom,
  onZoom,
  relatif,
  onRelatif,
  avecDemarrage,
  onToutReplier,
  onToutDeplier,
  onExporter,
  ecart,
}: {
  zoom: Zoom;
  onZoom: (z: Zoom) => void;
  relatif: boolean;
  onRelatif: (r: boolean) => void;
  avecDemarrage: boolean;
  onToutReplier: () => void;
  onToutDeplier: () => void;
  onExporter?: (() => void) | undefined;
  // Proposé seulement quand le plan a une version de référence.
  ecart?: { actif: boolean; onBasculer: () => void } | undefined;
}) {
  const choix = (actif: boolean, libelle: string, onClick: () => void) => (
    <button
      type="button"
      className={actif ? 'btn go' : 'btn'}
      aria-pressed={actif}
      onClick={onClick}
    >
      {libelle}
    </button>
  );
  return (
    <div className="gt-barre-outils">
      <span className="gt-groupe" role="group" aria-label="Zoom">
        {choix(zoom === 'mois', 'Mois', () => onZoom('mois'))}
        {choix(zoom === 'semaine', 'Semaine', () => onZoom('semaine'))}
      </span>
      {avecDemarrage && (
        <span className="gt-groupe" role="group" aria-label="Graduation">
          {choix(!relatif, 'Dates', () => onRelatif(false))}
          {choix(relatif, 'M1, M2…', () => onRelatif(true))}
        </span>
      )}
      <span className="gt-groupe">
        <button type="button" className="btn" onClick={onToutReplier}>
          Tout replier
        </button>
        <button type="button" className="btn" onClick={onToutDeplier}>
          Tout déplier
        </button>
      </span>
      {ecart && (
        <span className="gt-groupe">
          {choix(ecart.actif, 'Écart avec la référence', ecart.onBasculer)}
        </span>
      )}
      {onExporter && (
        <button type="button" className="btn gt-export" onClick={onExporter}>
          Exporter en PDF
        </button>
      )}
    </div>
  );
}
