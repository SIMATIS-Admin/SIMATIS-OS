import { useEffect, useState } from 'react';
import { Icon } from '../../icons.js';

export type Fait = {
  // Ce qui a été fait ; vide quand rien ne l'a été.
  texte: string;
  // Ce qui a été refusé, et pourquoi. L'annonce reste alors jusqu'à ce qu'on la ferme.
  refus?: string;
  annuler?: () => Promise<Fait | void>;
  // Le nom du bouton, quand ce n'est pas « Annuler ».
  mot?: string;
  // Décompte affiché après le texte, et jamais lu à voix haute.
  compte?: string;
  // Reste affiché tant que ce qu'il annonce dure.
  tenir?: boolean;
};

const DUREE = 10_000;

// Ce qui vient d'être fait, avec de quoi revenir dessus.
export function Annonce({
  fait,
  onAnnuler,
  onFini,
}: {
  fait: Fait | null;
  onAnnuler: () => void;
  onFini: () => void;
}) {
  const [tenue, setTenue] = useState(false);
  const passe = fait !== null && !fait.refus && !fait.tenir && !tenue;
  useEffect(() => {
    if (!passe) return;
    const minuteur = window.setTimeout(onFini, DUREE);
    return () => window.clearTimeout(minuteur);
  }, [fait, passe, onFini]);
  // Les deux zones existent avant leur texte : sans cela, il ne serait pas lu à voix haute.
  return (
    <div
      className="mails-annonce"
      onPointerEnter={() => setTenue(true)}
      onPointerLeave={() => setTenue(false)}
      onFocus={() => setTenue(true)}
      onBlur={() => setTenue(false)}
    >
      <div role="status">
        {fait?.texte && (
          <p>
            {fait.texte}
            {fait.compte && <span aria-hidden="true"> {fait.compte}</span>}
          </p>
        )}
      </div>
      {fait?.refus && <p role="alert">{fait.refus}</p>}
      {fait && (
        <div className="mails-annonce-a">
          {fait.annuler && (
            <button type="button" onClick={onAnnuler} title={`${fait.mot ?? 'Annuler'} (Z)`}>
              {fait.mot ?? 'Annuler'}
            </button>
          )}
          {!fait.tenir && (
            <button
              type="button"
              className="fermer"
              aria-label="Fermer ce message"
              onClick={onFini}
            >
              <Icon name="x" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
