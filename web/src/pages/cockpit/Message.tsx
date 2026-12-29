// Ce qui vient de se passer, avec de quoi revenir en arrière. Toujours présente, pour que le lecteur
// d'écran annonce le texte qui y arrive.
export function Message({
  message,
  onAnnuler,
  onTenir = () => undefined,
}: {
  message: { texte: string; annuler?: unknown } | null;
  onAnnuler: () => void;
  // La souris ou le clavier s'y arrête : ce n'est pas le moment de l'effacer.
  onTenir?: (tenu: boolean) => void;
}) {
  return (
    <div
      className={`aj-message${message ? ' visible' : ''}`}
      onMouseEnter={() => onTenir(true)}
      onMouseLeave={() => onTenir(false)}
      onFocus={() => onTenir(true)}
      onBlur={() => onTenir(false)}
    >
      <span role="status">{message?.texte}</span>
      {!!message?.annuler && (
        <button type="button" onClick={onAnnuler}>
          Annuler
        </button>
      )}
    </div>
  );
}
