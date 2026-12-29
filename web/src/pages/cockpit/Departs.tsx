import { useEffect, useState } from 'react';
import {
  confirmer,
  decaler,
  DELAI,
  reessayer,
  retirer,
  rouvrir,
  useDeparts,
  type Depart,
} from '../../departs.js';
import { A_VERIFIER } from '../../envoiRelance.js';
import '../../departs.css';

const DUREE_PARTI = 6_000;

// Pourquoi un mail n'est pas parti ; rien s'il part ou est parti.
export const raisonDepart = (d: Depart) => {
  switch (d.etat) {
    case 'refuse':
      return d.motif ?? '';
    case 'ferme':
      return 'Les envois réels sont fermés.';
    case 'endormi':
      return "Le Mac dormait à l'heure prévue.";
    case 'incertain':
      return A_VERIFIER;
    default:
      return '';
  }
};

// La même chose, dite sur la feuille qui revient.
export const avisDepart = (d: Depart) => {
  const raison = raisonDepart(d);
  return raison && d.etat !== 'incertain' ? `Ce mail n'est pas parti. ${raison}` : raison;
};

function Ligne({ d, maintenant }: { d: Depart; maintenant: number }) {
  const secondes = Math.ceil(Math.min(DELAI, Math.max(0, d.partLe - maintenant)) / 1_000);
  const rendre = (
    <button
      type="button"
      aria-label={`Rouvrir le mail à ${d.nom}`}
      onClick={() => rouvrir(d.id, avisDepart(d))}
    >
      Rouvrir
    </button>
  );
  switch (d.etat) {
    case 'attente':
      return (
        <>
          {/* Lu une fois : le compte qui défile ne se répète pas à voix haute. */}
          <span>
            Mail à {d.nom} : <span className="sr-only">part dans trente secondes</span>
            <span aria-hidden="true">
              part dans {secondes}
              {'\u00a0'}s
            </span>
          </span>
          <button
            type="button"
            aria-label={`Annuler le mail à ${d.nom}`}
            onClick={() => rouvrir(d.id, "Envoi annulé : rien n'est parti.")}
          >
            Annuler
          </button>
        </>
      );
    case 'envoi':
      return <span>Mail à {d.nom} : envoi en cours…</span>;
    case 'parti':
      return <span>Mail envoyé à {d.nom}</span>;
    case 'sans_suite':
      return (
        <>
          <span>
            Mail envoyé à {d.nom}, mais la suite n'a pas pu s'enregistrer. {d.motif}
          </span>
          <button
            type="button"
            aria-label={`Réessayer pour ${d.nom}`}
            onClick={() => void reessayer(d.id)}
          >
            Réessayer
          </button>
          <button
            type="button"
            aria-label={`Revoir ${d.nom} dans 7 jours`}
            onClick={() => void decaler(d.id)}
          >
            Revoir dans 7 jours
          </button>
        </>
      );
    case 'incertain':
      return (
        <>
          <span>
            Mail à {d.nom} : {raisonDepart(d)}
          </span>
          <button
            type="button"
            aria-label={`Le mail à ${d.nom} est parti`}
            onClick={() => void confirmer(d.id)}
          >
            Il est parti
          </button>
          {rendre}
        </>
      );
    default:
      return (
        <>
          <span>
            Mail à {d.nom} non envoyé. {raisonDepart(d)}
          </span>
          {rendre}
          <button
            type="button"
            aria-label={`Fermer : mail à ${d.nom}`}
            onClick={() => retirer(d.id)}
          >
            Fermer
          </button>
        </>
      );
  }
}

// Les mails qui attendent leur départ, sur tous les écrans de l'OS.
export function Departs() {
  const tous = useDeparts();
  const [maintenant, setMaintenant] = useState(() => Date.now());
  const visibles = tous.filter(
    (d) => d.etat !== 'parti' || maintenant - (d.finiLe ?? 0) < DUREE_PARTI,
  );
  const bouge = visibles.some((d) => d.etat === 'attente' || d.etat === 'parti');
  useEffect(() => {
    if (!bouge) return;
    setMaintenant(Date.now());
    const id = setInterval(() => setMaintenant(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [bouge]);
  return (
    <ul className="departs" aria-live="polite" aria-label="Mails en partance">
      {visibles.map((d) => (
        <li
          key={d.id}
          className={
            ['refuse', 'ferme', 'endormi', 'incertain', 'sans_suite'].includes(d.etat)
              ? 'souci'
              : ''
          }
        >
          <Ligne d={d} maintenant={maintenant} />
        </li>
      ))}
    </ul>
  );
}
