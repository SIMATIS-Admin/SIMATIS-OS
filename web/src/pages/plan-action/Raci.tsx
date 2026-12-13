import { Fragment } from 'react';
import type {
  PlanActionDetail,
  PlanComplet,
  PlanResponsabiliteLigne,
  RolePlan,
} from '../../api.js';
import { lignesGantt } from './gantt/calcul.js';
import { CAMPS } from './libelles.js';

const ORDRE: RolePlan[] = ['R', 'A', 'C', 'I'];
const jourFr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

const periode = (r: PlanResponsabiliteLigne) => {
  if (r.du && r.au) return `${r.role} du ${jourFr(r.du)} au ${jourFr(r.au)}`;
  if (r.du) return `${r.role} à partir du ${jourFr(r.du)}`;
  if (r.au) return `${r.role} jusqu’au ${jourFr(r.au)}`;
  return r.role;
};

// Ce qui manque à une action : personne qui la réalise, personne qui décide, ou plusieurs décideurs
// permanents. Seules les actions de premier niveau sont contrôlées : une sous-action suit son action.
const controles = (a: PlanActionDetail, resp: PlanResponsabiliteLigne[]): string[] => {
  if (a.parentId) return [];
  const siennes = resp.filter((r) => r.actionId === a.id);
  const alertes: string[] = [];
  if (!siennes.some((r) => r.role === 'R')) alertes.push('Pas de R');
  const decideurs = siennes.filter((r) => r.role === 'A');
  if (decideurs.length === 0) alertes.push('Pas de A');
  else if (new Set(decideurs.filter((r) => !r.du && !r.au).map((r) => r.acteurId)).size > 1)
    alertes.push('Plusieurs A');
  return alertes;
};

// Actions en lignes, acteurs en colonnes : qui fait quoi, d'un coup d'œil.
export function Raci({ complet }: { complet: PlanComplet }) {
  const { acteurs, responsabilites } = complet;
  const lignes = lignesGantt(complet, new Set());
  return (
    <section className="panel plan-bloc">
      <div className="plan-defile">
        <table className="tbl small raci">
          <thead>
            <tr>
              <th>Réf.</th>
              <th>Action</th>
              {acteurs.map((a) => (
                <th key={a.id} className="raci-acteur">
                  {a.libelle}
                  <span className="small muted"> {CAMPS[a.camp]}</span>
                </th>
              ))}
              <th>Contrôle</th>
            </tr>
          </thead>
          <tbody>
            {lignes.map((l) => {
              if (l.type === 'chantier')
                return (
                  <tr key={l.chantier.id} className="raci-chantier">
                    <td colSpan={acteurs.length + 3}>
                      <b>{l.chantier.numero}</b> {l.chantier.titre}
                    </td>
                  </tr>
                );
              if (l.type !== 'action')
                return <Fragment key={l.type === 'jalons-libres' ? `j-${l.libelle}` : l.type} />;
              const a = l.action;
              return (
                <tr key={a.id} className={l.niveau === 2 ? 'sous-action' : undefined}>
                  <td className="raci-ref">{a.ref}</td>
                  <td>{a.titre}</td>
                  {acteurs.map((u) => {
                    const siennes = responsabilites.filter(
                      (r) => r.actionId === a.id && r.acteurId === u.id,
                    );
                    const roles = ORDRE.filter((r) => siennes.some((s) => s.role === r)).map(
                      (r) => r + (siennes.some((s) => s.role === r && (s.du || s.au)) ? '*' : ''),
                    );
                    return (
                      <td
                        key={u.id}
                        data-acteur={u.id}
                        className="raci-cellule"
                        title={siennes.length ? siennes.map(periode).join(' · ') : undefined}
                      >
                        {roles.join(' · ')}
                      </td>
                    );
                  })}
                  <td className="raci-controle">{controles(a, responsabilites).join(' · ')}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="small muted">
        R : réalise · A : décide · C : consulté · I : informé · * sur une période (passage de
        relais)
      </p>
    </section>
  );
}
