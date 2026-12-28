import { chrono } from './classement.js';
import { Icone } from './Icone.js';
import { NiveauSonore } from './NiveauSonore.js';

/** Au repos, un seul geste possible ; pendant une prise, son temps, son niveau et ses commandes. */
export function DockCapture({
  etat,
  secondes,
  alerte,
  niveau,
  fige,
  enregistrer,
  ouvrir,
  suspendre,
  reprendre,
  terminer,
}: {
  etat: 'repos' | 'preparation' | 'ecoute' | 'pause';
  secondes: number;
  /** Ce qui menace la prise, à dire sans attendre. */
  alerte: string;
  niveau: () => number | null;
  fige: boolean;
  enregistrer: () => void;
  /** Absent quand la note enregistrée est déjà à l’écran. */
  ouvrir?: () => void;
  suspendre: () => void;
  reprendre: () => void;
  terminer: () => void;
}) {
  if (etat === 'repos')
    return (
      <button className="autis-principal autis-enregistrer" disabled={fige} onClick={enregistrer}>
        <Icone nom="micro" />
        Enregistrer
      </button>
    );
  return (
    <div className={`autis-capture ${etat}`}>
      <div className="autis-capture-etat">
        <span className="autis-capture-titre" role="status">
          {etat === 'preparation'
            ? 'Ouverture du micro…'
            : etat === 'pause'
              ? 'En pause'
              : 'Enregistrement en cours'}
        </span>
        {etat !== 'preparation' && (
          <span className="autis-chrono" role="timer">
            {chrono(secondes)}
          </span>
        )}
        {etat === 'ecoute' && <NiveauSonore lire={niveau} />}
        {etat === 'ecoute' && alerte && <span className="autis-capture-detail">{alerte}</span>}
      </div>
      {etat !== 'preparation' && (
        <div className="autis-capture-gestes">
          {ouvrir && (
            <button disabled={fige} onClick={ouvrir}>
              Ouvrir
            </button>
          )}
          {etat === 'ecoute' ? (
            <button disabled={fige} onClick={suspendre}>
              Pause
            </button>
          ) : (
            <button className="autis-dicter" disabled={fige} onClick={reprendre}>
              <Icone nom="micro" />
              Reprendre
            </button>
          )}
          <button
            className={etat === 'ecoute' ? 'autis-dicter' : undefined}
            disabled={fige}
            onClick={terminer}
          >
            <Icone nom="stop" />
            Terminer
          </button>
        </div>
      )}
    </div>
  );
}
