import type { Zoom } from './calcul.js';

export type ModeGantt = 'presentation' | 'edition';

// Les réglages d'affichage du Gantt : présentation ou édition, synthèse ou détail, zoom, dates ou
// M1…, plier et déplier les chantiers.
export function BarreGantt({
  mode,
  onMode,
  synthese,
  onSynthese,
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
  mode: ModeGantt;
  // Absent quand le plan est figé : il ne se présente qu'en lecture.
  onMode?: ((m: ModeGantt) => void) | undefined;
  synthese: boolean;
  onSynthese: (s: boolean) => void;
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
      className={actif ? 'gt-seg-choix actif' : 'gt-seg-choix'}
      aria-pressed={actif}
      onClick={onClick}
    >
      {libelle}
    </button>
  );
  return (
    <div className="gt-barre-outils">
      {onMode && (
        <span className="gt-seg" role="group" aria-label="Mode">
          {choix(mode === 'presentation', 'Présentation', () => onMode('presentation'))}
          {choix(mode === 'edition', 'Édition', () => onMode('edition'))}
        </span>
      )}
      <span className="gt-seg" role="group" aria-label="Niveau de détail">
        {choix(synthese, 'Synthèse', () => onSynthese(true))}
        {choix(!synthese, 'Détail', () => onSynthese(false))}
      </span>
      <span className="gt-seg" role="group" aria-label="Zoom">
        {choix(zoom === 'mois', 'Mois', () => onZoom('mois'))}
        {choix(zoom === 'semaine', 'Semaine', () => onZoom('semaine'))}
      </span>
      {avecDemarrage && (
        <span className="gt-seg" role="group" aria-label="Graduation">
          {choix(relatif, 'M1, M2…', () => onRelatif(true))}
          {choix(!relatif, 'Dates', () => onRelatif(false))}
        </span>
      )}
      <span className="gt-groupe">
        <button type="button" className="gt-lien" onClick={onToutReplier}>
          Tout replier
        </button>
        <button type="button" className="gt-lien" onClick={onToutDeplier}>
          Tout déplier
        </button>
      </span>
      <span className="gt-groupe gt-export">
        {ecart && (
          <button
            type="button"
            className={ecart.actif ? 'btn go' : 'btn'}
            aria-pressed={ecart.actif}
            onClick={ecart.onBasculer}
          >
            Écart avec la référence
          </button>
        )}
        {onExporter && (
          <button type="button" className="btn go" onClick={onExporter}>
            Exporter en PDF
          </button>
        )}
      </span>
    </div>
  );
}
