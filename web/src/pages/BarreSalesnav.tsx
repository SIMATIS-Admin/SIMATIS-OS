import { useEffect, useState } from 'react';
import { fetchIndicateursSalesnav, type IndicateursSalesnav } from '../api.js';
import { useLibelles } from '../shell/essentiel.js';

const ELEMENTS = [
  { type: 'demande_envoyee', libelle: 'demandes envoyées' },
  { type: 'demande_recue', libelle: 'demandes reçues' },
  { type: 'message_envoye', libelle: 'messages envoyés' },
  { type: 'reponse_recue', libelle: 'réponses reçues' },
] as const;

// La barre de l'état commercial : l'activité du jour sur Sales Navigator. Elle n'apparaît que si les
// chiffres sont disponibles ; un clic ouvre la sous-section SalesNav du Radar. En mode essentiel, la
// ligne reste visible et dit que la prospection n'est pas encore connectée.
export function BarreSalesnav({ slug }: { slug: string }) {
  // undefined : chargement en cours ; null : chiffres indisponibles.
  const [indic, setIndic] = useState<IndicateursSalesnav | null>();
  const { essentiel, prospection } = useLibelles();

  useEffect(() => {
    let actif = true;
    fetchIndicateursSalesnav(slug).then(
      (i) => actif && setIndic(i),
      () => actif && setIndic(null),
    );
    return () => {
      actif = false;
    };
  }, [slug]);

  if (indic === undefined || (!indic && !essentiel)) return null;
  const connectee = indic && (!essentiel || ELEMENTS.some((e) => indic.semaine[e.type] > 0));
  return (
    <a
      className="cockpit-salesnav"
      href={`#/${slug}/radar/ouvrir/salesnav`}
      aria-label={`Activité ${prospection} du jour`}
    >
      <strong>{prospection}</strong>
      {connectee ? (
        <>
          <dl className="cockpit-salesnav-details">
            {ELEMENTS.map((e) => (
              <div key={e.type}>
                <dt>{e.libelle}</dt>
                <dd className="num">{indic.jour[e.type]}</dd>
                <small>{indic.semaine[e.type]} sur 7 jours</small>
              </div>
            ))}
          </dl>
          <span className="cockpit-salesnav-quota">
            {indic.pause
              ? 'en pause'
              : `${indic.jour.demande_envoyee} / ${indic.quotaJour} par jour`}
          </span>
        </>
      ) : (
        <span className="cockpit-salesnav-quota">pas encore connectée</span>
      )}
    </a>
  );
}
