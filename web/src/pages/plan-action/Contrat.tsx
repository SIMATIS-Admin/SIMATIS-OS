import { useState } from 'react';
import {
  ajouterDateContrat,
  supprimerDateContrat,
  type DateContratPlan,
  type PlanComplet,
} from '../../api.js';
import { depassementsContrat } from './gantt/ecart.js';

const jourFr = (iso: string) => iso.split('-').reverse().join('/');
const messageErreur = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Les dates d'un contrat ou d'un calendrier imposé : elles ne bougent pas avec le plan, et le Gantt
// montre quelle action les dépasse.
export function Contrat({
  slug,
  id,
  complet,
  dates,
  onChange,
  onErreur,
}: {
  slug: string;
  id: string;
  complet: PlanComplet;
  dates: DateContratPlan[];
  onChange: () => void;
  onErreur: (message: string) => void;
}) {
  const [libelle, setLibelle] = useState('');
  const [date, setDate] = useState('');
  const [actionId, setActionId] = useState('');
  const depassements = new Map(depassementsContrat(complet, dates).map((d) => [d.dateId, d]));

  const envoyer = async (appel: () => Promise<unknown>, apres?: () => void) => {
    try {
      await appel();
      apres?.();
      onChange();
    } catch (e) {
      onErreur(messageErreur(e));
    }
  };
  const ajouter = () => {
    if (!libelle.trim() || !date) return;
    void envoyer(
      () =>
        ajouterDateContrat(slug, id, {
          libelle: libelle.trim(),
          date,
          actionId: actionId || null,
        }),
      () => {
        setLibelle('');
        setDate('');
        setActionId('');
      },
    );
  };

  return (
    <section className="panel plan-bloc plan-contrat">
      <h3>Dates du contrat</h3>
      <p className="small muted">
        Les dates imposées par le contrat ne bougent pas quand on décale le plan : le Gantt montre
        les actions qui les dépassent.
      </p>
      {dates.length === 0 ? (
        <p className="small muted">Aucune date de contrat pour l’instant.</p>
      ) : (
        <ul>
          {dates.map((d) => {
            const action = complet.actions.find((a) => a.id === d.actionId);
            const depasse = depassements.get(d.id);
            return (
              <li key={d.id}>
                <b>{d.libelle}</b>
                <span className="small muted">
                  {' '}
                  · {jourFr(d.date)}
                  {action ? ` · action ${action.ref}` : ''}
                </span>
                {depasse && (
                  <span className="plan-depassement">
                    {' '}
                    {depasse.ref} dépasse de {depasse.jours} j
                  </span>
                )}
                <button
                  type="button"
                  className="btn"
                  aria-label={`Supprimer la date « ${d.libelle} »`}
                  onClick={() => void envoyer(() => supprimerDateContrat(slug, id, d.id))}
                >
                  Supprimer
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="plan-contrat-ajout">
        <input
          className="input"
          aria-label="Libellé de la date du contrat"
          placeholder="Libellé, par exemple « Livraison de la phase 1 »"
          value={libelle}
          onChange={(e) => setLibelle(e.target.value)}
        />
        <input
          className="input"
          type="date"
          aria-label="Date du contrat"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        <select
          className="input"
          aria-label="Action concernée"
          value={actionId}
          onChange={(e) => setActionId(e.target.value)}
        >
          <option value="">Aucune action</option>
          {complet.actions.map((a) => (
            <option key={a.id} value={a.id}>
              {a.ref} {a.titre}
            </option>
          ))}
        </select>
        <button type="button" className="btn" onClick={ajouter}>
          Ajouter la date
        </button>
      </div>
    </section>
  );
}
