import type { CandidatCockpit } from '../../api.js';
import { Note } from './Carte.js';
import { heureLisible } from './outils.js';

// La tâche commencée, rappelée en tête de page tant qu'elle n'est pas terminée.
export function EnCours({
  carte,
  espace,
  occupe,
  lien,
  onReprendre,
  onFini,
  onPause,
}: {
  carte: CandidatCockpit & { depuis: string };
  espace: string;
  occupe: boolean;
  // Où elle se fait ; sans lien ni geste, seule sa note l'accompagne.
  lien: string | undefined;
  onReprendre: (() => void) | undefined;
  onFini: () => void;
  onPause: () => void;
}) {
  return (
    <section className="aj-en-cours" aria-label="En cours" aria-busy={occupe}>
      <div>
        <p className="aj-depuis">
          En cours depuis {heureLisible(carte.depuis)}, {espace}
        </p>
        <p className="aj-titre">{carte.titre}</p>
        <Note texte={carte.note} />
      </div>
      <div className="aj-gestes">
        {onReprendre ? (
          <button type="button" className="btn clair" onClick={onReprendre}>
            Reprendre
          </button>
        ) : (
          lien && (
            <a className="btn clair" href={lien}>
              Reprendre
            </a>
          )
        )}
        <button type="button" className="btn" onClick={onFini}>
          Terminé
        </button>
        <button type="button" className="btn" onClick={onPause}>
          Mettre en pause
        </button>
      </div>
    </section>
  );
}
