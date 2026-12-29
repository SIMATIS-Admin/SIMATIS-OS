import type { Question } from './useGestes.js';

const liste = (qui: string[]) =>
  qui.length <= 3
    ? qui.join(', ').replace(/, ([^,]*)$/, ' et $1')
    : `${qui.slice(0, 2).join(', ')} et ${qui.length - 2} autres`;

// Posée à l'écart du rendez-vous, déjà dessiné à sa nouvelle place.
export function Prevenir({
  question,
  occupee,
  onPrevenir,
  onSans,
  onAnnuler,
}: {
  question: Question;
  // Une réponse est en train de partir.
  occupee: boolean;
  onPrevenir: () => void;
  onSans: () => void;
  onAnnuler: () => void;
}) {
  const { ratee } = question;
  return (
    <div className="mails-annonce agenda-prevenir" role="group" aria-label="Prévenir les invités">
      <div role="status">
        <p>{question.texte}</p>
        {ratee ? (
          <p>
            {ratee.perdue
              ? 'Le rendez-vous est enregistré, mais l’OS n’a plus répondu. L’invitation est peut-être partie : regardez dans Mails, ou réessayez, elle ne partira pas deux fois.'
              : `Le rendez-vous est enregistré, mais l’invitation n’est pas partie. ${ratee.pourquoi}`}
          </p>
        ) : (
          <p>Prévenir {liste(question.qui)} par mail ?</p>
        )}
      </div>
      <div className="mails-annonce-a">
        <button type="button" disabled={occupee} onClick={onPrevenir}>
          {ratee ? 'Réessayer' : 'Prévenir'}
        </button>
        <button type="button" disabled={occupee} onClick={onSans}>
          {ratee ? 'Ne pas envoyer' : 'Ne pas prévenir'}
        </button>
        <button type="button" disabled={occupee} onClick={onAnnuler}>
          Annuler
        </button>
      </div>
    </div>
  );
}
