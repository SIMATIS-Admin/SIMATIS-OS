import { useEffect, useState } from 'react';
import {
  fetchHistoriquePlan,
  fetchSuiviPlan,
  type EntreeHistoriquePlan,
  type StatutPlan,
  type SuiviPlan,
} from '../../api.js';

const messageErreur = (e: unknown) => (e instanceof Error ? e.message : String(e));
// « AAAA-MM-JJ » devient « JJ/MM/AAAA » sans passer par un fuseau : un jour de planning n'a pas d'heure.
const jour = (iso: string) => iso.split('-').reverse().join('/');
const quand = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const retard = (n: number) => `${n} jour${n > 1 ? 's' : ''} de retard`;

// Où en est le plan : avancement, retards, jalons, puis l'historique des changements. Tout est calculé
// par le serveur à chaque lecture ; `version` change quand le plan change, pour relire.
export function Suivi({
  slug,
  id,
  statut,
  version,
  onErreur,
}: {
  slug: string;
  id: string;
  statut: StatutPlan;
  version: string;
  onErreur: (message: string) => void;
}) {
  const [suivi, setSuivi] = useState<SuiviPlan | null>(null);
  const [historique, setHistorique] = useState<EntreeHistoriquePlan[]>([]);

  useEffect(() => {
    Promise.all([fetchSuiviPlan(slug, id), fetchHistoriquePlan(slug, id)])
      .then(([s, h]) => {
        setSuivi(s);
        setHistorique(h);
      })
      .catch((e: unknown) => onErreur(messageErreur(e)));
  }, [slug, id, version]);

  if (!suivi) return <section className="panel plan-bloc empty">Chargement…</section>;
  const { avancement: av } = suivi;

  return (
    <div className="stack plan-suivi">
      <section className="panel plan-bloc">
        <h3>Avancement</h3>
        <p>
          {`${av.faites} action${av.faites > 1 ? 's' : ''} faite${av.faites > 1 ? 's' : ''} sur ${av.total} (${av.pourcentage} %)`}
        </p>
        <progress
          className="plan-progression"
          max={100}
          value={av.pourcentage}
          aria-label="Avancement du plan"
        />
      </section>

      <section className="panel plan-bloc">
        <h3>En retard</h3>
        {suivi.retards.length === 0 ? (
          <p className="muted">Rien n’est en retard.</p>
        ) : (
          <ul className="plan-liste-suivi">
            {suivi.retards.map((r) => (
              <li key={r.ref} className="plan-retard">
                {`${r.ref} ${r.titre} — ${retard(r.jours)} (prévu le ${jour(r.fin)})`}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel plan-bloc">
        <h3>Jalons</h3>
        {suivi.jalonsManques.length === 0 ? (
          <p className="muted">Aucun jalon manqué.</p>
        ) : (
          <ul className="plan-liste-suivi">
            {suivi.jalonsManques.map((j) => (
              <li key={`${j.date}${j.libelle}`} className="plan-retard">
                {`${j.libelle} — ${retard(j.jours)} (prévu le ${jour(j.date)})`}
              </li>
            ))}
          </ul>
        )}
        {suivi.prochainsJalons.length === 0 ? (
          <p className="muted">Aucun jalon à venir.</p>
        ) : (
          <ul className="plan-liste-suivi">
            {suivi.prochainsJalons.map((j) => (
              <li key={`${j.date}${j.libelle}`}>{`${jour(j.date)} — ${j.libelle}`}</li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel plan-bloc">
        <h3>Historique</h3>
        {historique.length === 0 ? (
          <p className="muted">
            {statut === 'brouillon'
              ? 'L’historique commence à la validation du plan.'
              : 'Aucune modification pour l’instant.'}
          </p>
        ) : (
          <ul className="plan-historique">
            {historique.map((e) => (
              <li key={e.id}>
                <span className="small muted">{quand(e.quand)}</span>
                <span>{e.resume}</span>
                {e.raison && <span className="small muted">Demandé : {e.raison}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
