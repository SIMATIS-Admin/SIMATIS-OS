import type { CampPlan, PlanActeurLigne } from '../../api.js';
import { Icon } from '../../icons.js';
import { Champ } from './Champs.js';
import type { Edition } from './edition.js';
import { CAMPS } from './libelles.js';

// Les personnes et groupes qui agissent dans le plan. Le profil (dirigeant, membre) ne concerne que
// le camp client : il décidera de ce que chacun voit chez le client.
export function Acteurs({ acteurs, edition }: { acteurs: PlanActeurLigne[]; edition: Edition }) {
  return (
    <section className="panel plan-bloc">
      <header className="plan-bloc-t">
        <h3>Acteurs</h3>
        <button
          className="btn"
          type="button"
          onClick={() =>
            void edition.ajouter('acteurs', { camp: 'client', libelle: 'Nouvel acteur' })
          }
        >
          + Acteur
        </button>
      </header>
      {acteurs.length === 0 ? (
        <p className="small muted">Aucun acteur : ajoutez ceux qui interviennent dans le plan.</p>
      ) : (
        <table className="tbl small">
          <thead>
            <tr>
              <th>Nom</th>
              <th>Camp</th>
              <th>Profil chez le client</th>
              <th>Domaine</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {acteurs.map((a) => (
              <tr key={a.id}>
                <td>
                  <Champ
                    label="Nom de l’acteur"
                    valeur={a.libelle}
                    onSave={(v) => edition.sauver('acteurs', a.id, { libelle: v })}
                  />
                </td>
                <td>
                  <select
                    aria-label="Camp"
                    value={a.camp}
                    onChange={(e) =>
                      void edition
                        .sauver('acteurs', a.id, {
                          camp: e.target.value,
                          // Un profil n'existe que côté client : on l'efface en changeant de camp.
                          ...(e.target.value === 'client' ? {} : { profil: null }),
                        })
                        .catch(() => {})
                    }
                  >
                    {(Object.keys(CAMPS) as CampPlan[]).map((k) => (
                      <option key={k} value={k}>
                        {CAMPS[k]}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  {a.camp === 'client' ? (
                    <select
                      aria-label="Profil"
                      value={a.profil ?? ''}
                      onChange={(e) =>
                        void edition
                          .sauver('acteurs', a.id, { profil: e.target.value || null })
                          .catch(() => {})
                      }
                    >
                      <option value="">Non précisé</option>
                      <option value="dirigeant">Dirigeant</option>
                      <option value="membre">Membre de l’équipe</option>
                    </select>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td>
                  <Champ
                    label="Domaine"
                    nullable
                    valeur={a.domaine}
                    onSave={(v) => edition.sauver('acteurs', a.id, { domaine: v })}
                  />
                </td>
                <td>
                  <button
                    className="btn carre danger"
                    type="button"
                    aria-label="Supprimer l’acteur"
                    title="Supprimer l’acteur"
                    onClick={() => {
                      if (window.confirm('Supprimer cet acteur et ses responsabilités ?'))
                        void edition.supprimer('acteurs', a.id);
                    }}
                  >
                    <Icon name="trash" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
