import { Fragment, useState } from 'react';
import type { PlanActionDetail, PlanComplet, StatutActionPlan, TacheDeAction } from '../../api.js';
import { Icon } from '../../icons.js';
import { Champ, ZoneTexte } from './Champs.js';
import type { Edition } from './edition.js';
import { enRetard } from './gantt/calcul.js';
import { PRIVE, STATUTS_ACTION } from './libelles.js';
import { Responsables } from './Responsables.js';

const comptage = (liste: TacheDeAction[]) =>
  `${liste.filter((x) => x.fait).length}/${liste.length} tâche${liste.length > 1 ? 's' : ''}`;
// L'échéance d'une tâche est un instant : on l'affiche au jour de Paris, comme l'Agenda.
const jourParis = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' });

// Les actions du plan, chantier par chantier : une ligne par action, ses sous-actions en retrait.
export function TableauActions({
  complet,
  edition,
  aujourdhui,
  taches = {},
}: {
  complet: PlanComplet;
  edition: Edition;
  // Le jour courant ; sans lui, aucun retard n'est signalé (le retard se calcule, il ne se saisit pas).
  aujourdhui?: string | undefined;
  // Les tâches liées à chaque action, en lecture seule : le lien se fait depuis le cockpit.
  taches?: Record<string, TacheDeAction[]> | undefined;
}) {
  const [notes, setNotes] = useState<Set<string>>(new Set());
  const basculerNote = (id: string) =>
    setNotes((s) => {
      const suivant = new Set(s);
      if (suivant.has(id)) suivant.delete(id);
      else suivant.add(id);
      return suivant;
    });

  const [ouvertes, setOuvertes] = useState<Set<string>>(new Set());
  const basculerTaches = (id: string) =>
    setOuvertes((s) => {
      const suivant = new Set(s);
      if (suivant.has(id)) suivant.delete(id);
      else suivant.add(id);
      return suivant;
    });

  const ligne = (a: PlanActionDetail, niveau: 1 | 2) => (
    <Fragment key={a.id}>
      <tr
        data-ref={a.ref}
        data-niveau={niveau}
        className={niveau === 2 ? 'sous-action' : undefined}
      >
        <td className="plan-ref">{a.ref}</td>
        <td>
          <Champ
            label="Titre de l’action"
            valeur={a.titre}
            onSave={(v) => edition.sauver('actions', a.id, { titre: v })}
          />
        </td>
        <td>
          <Responsables
            action={a}
            acteurs={complet.acteurs}
            responsabilites={complet.responsabilites}
            edition={edition}
          />
        </td>
        <td>
          <Champ
            label="Début"
            type="date"
            nullable
            valeur={a.debut}
            onSave={(v) => edition.sauver('actions', a.id, { debut: v })}
          />
        </td>
        <td>
          <Champ
            label="Fin"
            type="date"
            nullable
            valeur={a.fin}
            onSave={(v) => edition.sauver('actions', a.id, { fin: v })}
          />
        </td>
        <td className="plan-case">
          <input
            type="checkbox"
            aria-label="Activité continue"
            checked={a.continue}
            onChange={(e) =>
              void edition.sauver('actions', a.id, { continue: e.target.checked }).catch(() => {})
            }
          />
        </td>
        <td>
          <Champ
            label="Livrable"
            nullable
            valeur={a.livrable}
            onSave={(v) => edition.sauver('actions', a.id, { livrable: v })}
          />
        </td>
        <td>
          <select
            aria-label="Statut"
            value={a.statut}
            onChange={(e) =>
              void edition.sauver('actions', a.id, { statut: e.target.value }).catch(() => {})
            }
          >
            {(Object.keys(STATUTS_ACTION) as StatutActionPlan[]).map((k) => (
              <option key={k} value={k}>
                {STATUTS_ACTION[k]}
              </option>
            ))}
          </select>
          {aujourdhui && enRetard(a, aujourdhui) && (
            <span className="plan-badge-retard">En retard</span>
          )}
          {(taches[a.id]?.length ?? 0) > 0 && (
            <button
              className="plan-taches-bouton"
              type="button"
              aria-expanded={ouvertes.has(a.id)}
              onClick={() => basculerTaches(a.id)}
            >
              {comptage(taches[a.id] ?? [])}
            </button>
          )}
        </td>
        <td className="plan-outils">
          {niveau === 1 && (
            <button
              className="btn"
              type="button"
              onClick={() =>
                void edition.ajouter('actions', { parentId: a.id, titre: 'Nouvelle sous-action' })
              }
            >
              + Sous-action
            </button>
          )}
          <button
            className="btn carre"
            type="button"
            aria-label="Note privée"
            title="Note privée"
            onClick={() => basculerNote(a.id)}
          >
            <Icon name="edit" />
          </button>
          <button
            className="btn carre danger"
            type="button"
            aria-label="Supprimer l’action"
            title="Supprimer l’action"
            onClick={() => {
              if (window.confirm('Supprimer cette action et ses sous-actions ?'))
                void edition.supprimer('actions', a.id);
            }}
          >
            <Icon name="trash" />
          </button>
        </td>
      </tr>
      {ouvertes.has(a.id) && (
        <tr className="plan-taches">
          <td />
          <td colSpan={8}>
            <ul aria-label={`Tâches liées à l’action ${a.ref}`}>
              {(taches[a.id] ?? []).map((x) => (
                <li key={x.id} className={x.fait ? 'fait' : undefined}>
                  <span>{x.titre}</span>
                  {x.echeance && <span className="small muted"> · {jourParis(x.echeance)}</span>}
                </li>
              ))}
            </ul>
          </td>
        </tr>
      )}
      {notes.has(a.id) && (
        <tr className="plan-note">
          <td />
          <td colSpan={8}>
            <span className="small muted">{PRIVE}</span>
            <ZoneTexte
              label={`Note privée de l’action ${a.ref}`}
              valeur={a.notePrivee}
              onSave={(v) => edition.sauver('actions', a.id, { notePrivee: v })}
            />
          </td>
        </tr>
      )}
    </Fragment>
  );

  return (
    <div className="stack plan-chantiers">
      {complet.chantiers.map((c) => {
        const actions = complet.actions.filter((a) => a.chantierId === c.id);
        const racines = actions.filter((a) => !a.parentId);
        return (
          <section key={c.id} className="panel plan-chantier">
            <header className="plan-chantier-t">
              <span className="plan-num">{c.numero}</span>
              <Champ
                label="Titre du chantier"
                valeur={c.titre}
                onSave={(v) => edition.sauver('chantiers', c.id, { titre: v })}
              />
              <Champ
                label="Priorité du chantier"
                nullable
                valeur={c.priorite}
                onSave={(v) => edition.sauver('chantiers', c.id, { priorite: v })}
              />
              <button
                className="btn"
                type="button"
                onClick={() =>
                  void edition.ajouter('actions', { chantierId: c.id, titre: 'Nouvelle action' })
                }
              >
                + Action
              </button>
              <button
                className="btn carre danger"
                type="button"
                aria-label="Supprimer le chantier"
                title="Supprimer le chantier"
                onClick={() => {
                  if (window.confirm('Supprimer ce chantier ?'))
                    void edition.supprimer('chantiers', c.id);
                }}
              >
                <Icon name="trash" />
              </button>
            </header>
            {racines.length > 0 && (
              <table className="tbl small plan-table">
                <thead>
                  <tr>
                    <th>Réf.</th>
                    <th>Action</th>
                    <th>Responsables</th>
                    <th>Début</th>
                    <th>Fin</th>
                    <th>Continue</th>
                    <th>Livrable</th>
                    <th>Statut</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {racines.map((a) => (
                    <Fragment key={a.id}>
                      {ligne(a, 1)}
                      {actions.filter((s) => s.parentId === a.id).map((s) => ligne(s, 2))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        );
      })}
      <div>
        <button
          className="btn go"
          type="button"
          onClick={() => void edition.ajouter('chantiers', { titre: 'Nouveau chantier' })}
        >
          + Chantier
        </button>
      </div>
    </div>
  );
}
