import type { PlanComplet, TypeJalonPlan } from '../../api.js';
import { Icon } from '../../icons.js';
import { Champ } from './Champs.js';
import type { Edition } from './edition.js';
import { TYPES_JALON } from './libelles.js';

const aujourdhui = () => new Date().toISOString().slice(0, 10);
// Le jour où on coche un jalon : celui de Marc, pas celui de Greenwich.
const aujourdhuiLocal = () => new Date().toLocaleDateString('sv-SE');

// Les phases (semestres, phases d'un contrat) et les jalons (revues, bilans, décisions) du plan.
export function PhasesJalons({ complet, edition }: { complet: PlanComplet; edition: Edition }) {
  const base = complet.plan.demarrage ?? aujourdhui();
  const supprimer = (genre: 'phases' | 'jalons', id: string, question: string) => {
    if (window.confirm(question)) void edition.supprimer(genre, id);
  };
  return (
    <div className="plan-deux">
      <section className="panel plan-bloc">
        <header className="plan-bloc-t">
          <h3>Phases</h3>
          <button
            className="btn"
            type="button"
            onClick={() =>
              void edition.ajouter('phases', { libelle: 'Nouvelle phase', debut: base, fin: base })
            }
          >
            + Phase
          </button>
        </header>
        {complet.phases.length === 0 ? (
          <p className="small muted">Aucune phase.</p>
        ) : (
          <table className="tbl small">
            <thead>
              <tr>
                <th>Phase</th>
                <th>Début</th>
                <th>Fin</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {complet.phases.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Champ
                      label="Libellé de la phase"
                      valeur={p.libelle}
                      onSave={(v) => edition.sauver('phases', p.id, { libelle: v })}
                    />
                  </td>
                  <td>
                    <Champ
                      label="Début de la phase"
                      type="date"
                      valeur={p.debut}
                      onSave={(v) => edition.sauver('phases', p.id, { debut: v })}
                    />
                  </td>
                  <td>
                    <Champ
                      label="Fin de la phase"
                      type="date"
                      valeur={p.fin}
                      onSave={(v) => edition.sauver('phases', p.id, { fin: v })}
                    />
                  </td>
                  <td>
                    <button
                      className="btn carre danger"
                      type="button"
                      aria-label="Supprimer la phase"
                      title="Supprimer la phase"
                      onClick={() => supprimer('phases', p.id, 'Supprimer cette phase ?')}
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

      <section className="panel plan-bloc">
        <header className="plan-bloc-t">
          <h3>Jalons et revues</h3>
          <button
            className="btn"
            type="button"
            onClick={() => void edition.ajouter('jalons', { date: base, libelle: 'Nouveau jalon' })}
          >
            + Jalon
          </button>
        </header>
        {complet.jalons.length === 0 ? (
          <p className="small muted">Aucun jalon.</p>
        ) : (
          <table className="tbl small">
            <thead>
              <tr>
                <th>Atteint</th>
                <th>Date</th>
                <th>Jalon</th>
                <th>Type</th>
                <th>Action liée</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {complet.jalons.map((j) => (
                <tr key={j.id}>
                  <td className="plan-case">
                    <input
                      type="checkbox"
                      aria-label="Jalon atteint"
                      title={
                        j.atteintLe
                          ? `Atteint le ${j.atteintLe.split('-').reverse().join('/')}`
                          : undefined
                      }
                      checked={!!j.atteintLe}
                      onChange={(e) =>
                        void edition
                          .sauver('jalons', j.id, {
                            atteintLe: e.target.checked ? aujourdhuiLocal() : null,
                          })
                          .catch(() => {})
                      }
                    />
                  </td>
                  <td>
                    <Champ
                      label="Date du jalon"
                      type="date"
                      valeur={j.date}
                      onSave={(v) => edition.sauver('jalons', j.id, { date: v })}
                    />
                  </td>
                  <td>
                    <Champ
                      label="Libellé du jalon"
                      valeur={j.libelle}
                      onSave={(v) => edition.sauver('jalons', j.id, { libelle: v })}
                    />
                  </td>
                  <td>
                    <select
                      aria-label="Type de jalon"
                      value={j.type}
                      onChange={(e) =>
                        void edition
                          .sauver('jalons', j.id, { type: e.target.value })
                          .catch(() => {})
                      }
                    >
                      {(Object.keys(TYPES_JALON) as TypeJalonPlan[]).map((k) => (
                        <option key={k} value={k}>
                          {TYPES_JALON[k]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select
                      aria-label="Action liée"
                      value={j.actionId ?? ''}
                      onChange={(e) =>
                        void edition
                          .sauver('jalons', j.id, { actionId: e.target.value || null })
                          .catch(() => {})
                      }
                    >
                      <option value="">Aucune</option>
                      {complet.actions.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.ref} {a.titre}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <button
                      className="btn carre danger"
                      type="button"
                      aria-label="Supprimer le jalon"
                      title="Supprimer le jalon"
                      onClick={() => supprimer('jalons', j.id, 'Supprimer ce jalon ?')}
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
    </div>
  );
}
