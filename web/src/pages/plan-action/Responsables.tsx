import { useState } from 'react';
import type {
  PlanActeurLigne,
  PlanActionDetail,
  PlanResponsabiliteLigne,
  RolePlan,
} from '../../api.js';
import { Icon } from '../../icons.js';
import { Champ } from './Champs.js';
import type { Edition } from './edition.js';
import { resumeResponsables, ROLES } from './libelles.js';

// La cellule « Responsables » d'une action : le résumé (R, A, C, I), et au clic le détail éditable,
// avec une période par responsabilité pour noter un passage de relais.
export function Responsables({
  action,
  acteurs,
  responsabilites,
  edition,
}: {
  action: PlanActionDetail;
  acteurs: PlanActeurLigne[];
  responsabilites: PlanResponsabiliteLigne[];
  edition: Edition;
}) {
  const [ouvert, setOuvert] = useState(false);
  const siennes = responsabilites.filter((r) => r.actionId === action.id);
  const resume = resumeResponsables(siennes, acteurs);
  return (
    <div className="plan-resp">
      <button className="plan-resp-bouton" type="button" onClick={() => setOuvert((o) => !o)}>
        {resume || 'Attribuer'}
      </button>
      {ouvert && (
        <div className="plan-resp-panneau">
          {siennes.map((r) => (
            <div key={r.id} className="plan-resp-ligne">
              <select
                aria-label="Acteur"
                value={r.acteurId}
                onChange={(e) =>
                  void edition
                    .sauver('responsabilites', r.id, { acteurId: e.target.value })
                    .catch(() => {})
                }
              >
                {acteurs.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.libelle}
                  </option>
                ))}
              </select>
              <select
                aria-label="Rôle"
                value={r.role}
                onChange={(e) =>
                  void edition
                    .sauver('responsabilites', r.id, { role: e.target.value })
                    .catch(() => {})
                }
              >
                {(Object.keys(ROLES) as RolePlan[]).map((k) => (
                  <option key={k} value={k}>
                    {ROLES[k]}
                  </option>
                ))}
              </select>
              <Champ
                label="Du"
                type="date"
                nullable
                valeur={r.du}
                onSave={(v) => edition.sauver('responsabilites', r.id, { du: v })}
              />
              <Champ
                label="Au"
                type="date"
                nullable
                valeur={r.au}
                onSave={(v) => edition.sauver('responsabilites', r.id, { au: v })}
              />
              <button
                className="btn carre danger"
                type="button"
                aria-label="Retirer ce responsable"
                title="Retirer ce responsable"
                onClick={() => void edition.supprimer('responsabilites', r.id)}
              >
                <Icon name="trash" />
              </button>
            </div>
          ))}
          {acteurs.length === 0 ? (
            <p className="small muted">Ajoutez d’abord un acteur au plan.</p>
          ) : (
            <button
              className="btn"
              type="button"
              onClick={() =>
                void edition.ajouter('responsabilites', {
                  actionId: action.id,
                  acteurId: acteurs[0]!.id,
                  role: 'R',
                })
              }
            >
              Ajouter un responsable
            </button>
          )}
        </div>
      )}
    </div>
  );
}
