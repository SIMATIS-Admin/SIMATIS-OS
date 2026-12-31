import { useEffect, useState } from 'react';
import { fetchReservation, reglerReservation, type ReservationReponse } from '../../api.js';
import { depuis, Echec, messageDe } from './communs.js';

// L'OS dépose les heures chaque minute : l'écran suit sans qu'on le recharge.
const RELIRE_MS = 20_000;

type Page = Extract<ReservationReponse, { possible: true }>;

function etatDe({ active, publieLe, nombre }: Page): string {
  if (!active)
    return publieLe
      ? 'Extinction en cours : la page n’aura plus d’heure dans une minute.'
      : 'Éteinte : la page invite à vous écrire.';
  if (!publieLe) return 'Allumée : les heures arrivent sur le site dans une minute.';
  const heures = nombre > 1 ? `${nombre} heures proposées` : 'Une seule heure proposée';
  return `${heures}, mises à jour ${depuis(publieLe)}.`;
}

export function PageReservation({ slug }: { slug: string }) {
  const [page, setPage] = useState<Page | null>(null);
  const [occupe, setOccupe] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let vivant = true;
    // Sans réponse, l'écran garde ce qu'il montrait : rien d'autre ici n'en dépend.
    const lire = () =>
      fetchReservation(slug).then(
        (r) => vivant && setPage(r.possible ? r : null),
        () => undefined,
      );
    void lire();
    const timer = setInterval(() => void lire(), RELIRE_MS);
    return () => {
      vivant = false;
      clearInterval(timer);
    };
  }, [slug]);
  if (!page) return null;

  const basculer = () => {
    setOccupe(true);
    setError(null);
    reglerReservation(slug, !page.active)
      .then(
        (r) => setPage(r.possible ? r : null),
        (e: unknown) => setError(messageDe(e)),
      )
      .finally(() => setOccupe(false));
  };
  return (
    <div className="field">
      <span>Page de rendez-vous du site</span>
      <label className="check">
        <input type="checkbox" checked={page.active} disabled={occupe} onChange={basculer} />
        <span>
          <b>Proposer mes heures libres sur le site</b>
          <small className="muted">
            {' · '}
            15 minutes en visio, du lundi au vendredi, 9 h 30 à 12 h et 14 h à 17 h, de demain à
            trois semaines. Un rendez-vous pris est confirmé tout seul.
          </small>
        </span>
      </label>
      {page.active && page.publieLe && page.empeche ? (
        <p className="alert amber" style={{ margin: 0 }}>
          La page ne propose aucune heure pour l’instant. {page.empeche}
        </p>
      ) : (
        <p className="small muted" role="status" style={{ margin: 0 }}>
          {etatDe(page)}
        </p>
      )}
      {(error ?? page.erreur) && <Echec>{error ?? page.erreur}</Echec>}
    </div>
  );
}
