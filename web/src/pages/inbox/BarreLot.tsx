import type { LotAction } from '../../api.js';

// Actions on the selected entries of the Inbox. Shown as soon as one entry is selected.
export function BarreLot({
  nombre,
  total,
  occupe,
  onAction,
  onToutSelectionner,
  onVider,
}: {
  nombre: number;
  total: number;
  occupe: boolean;
  onAction: (action: LotAction) => void;
  onToutSelectionner: () => void;
  onVider: () => void;
}) {
  return (
    <div className="inbox-lot" role="group" aria-label="Actions sur la sélection">
      <b className="inbox-lot-nombre">
        {nombre} {nombre > 1 ? 'sélectionnées' : 'sélectionnée'}
      </b>
      <button
        className="btn sm go"
        disabled={occupe}
        onClick={() => onAction({ action: 'traite' })}
      >
        Traité
      </button>
      <button
        className="btn sm"
        disabled={occupe}
        onClick={() => onAction({ action: 'sans_suite' })}
      >
        Sans suite
      </button>
      <select
        className="input"
        aria-label="Priorité de la sélection"
        value=""
        disabled={occupe}
        onChange={(e) => onAction({ action: 'modifier', priorite: Number(e.target.value) })}
      >
        <option value="" disabled>
          Priorité
        </option>
        {[1, 2, 3, 4, 5].map((n) => (
          <option key={n} value={n}>
            {n}
            {n === 5 ? ' (la plus haute)' : ''}
          </option>
        ))}
      </select>
      <label className="inbox-lot-champ">
        <span className="small muted">Échéance</span>
        <input
          className="input"
          type="date"
          aria-label="Échéance de la sélection"
          value=""
          disabled={occupe}
          onChange={(e) => {
            // Noon, local time: the day stays the same wherever the server runs.
            if (e.target.value)
              onAction({
                action: 'modifier',
                echeance: new Date(`${e.target.value}T12:00:00`).toISOString(),
              });
          }}
        />
      </label>
      {nombre < total && (
        <button className="btn sm" onClick={onToutSelectionner}>
          Tout sélectionner ({total})
        </button>
      )}
      <button className="btn sm" onClick={onVider}>
        Désélectionner
      </button>
    </div>
  );
}
