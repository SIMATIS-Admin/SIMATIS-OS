import type { Question } from './useGestes.js';

const liste = (qui: string[]) =>
  qui.length <= 3
    ? qui.join(', ').replace(/, ([^,]*)$/, ' et $1')
    : `${qui.slice(0, 2).join(', ')} et ${qui.length - 2} autres`;

// Posée à l'écart du rendez-vous, déjà dessiné à sa nouvelle place.
export function Prevenir({
  question,
  onPrevenir,
  onSans,
  onAnnuler,
}: {
  question: Question;
  onPrevenir: () => void;
  onSans: () => void;
  onAnnuler: () => void;
}) {
  return (
    <div className="mails-annonce agenda-prevenir" role="group" aria-label="Prévenir les invités">
      <div role="status">
        <p>{question.texte}</p>
        <p>Prévenir {liste(question.qui)} par mail ?</p>
      </div>
      <div className="mails-annonce-a">
        <button type="button" onClick={onPrevenir}>
          Prévenir
        </button>
        <button type="button" onClick={onSans}>
          Ne pas prévenir
        </button>
        <button type="button" onClick={onAnnuler}>
          Annuler
        </button>
      </div>
    </div>
  );
}
