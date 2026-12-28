/**
 * Texte de la note, sur toute sa hauteur. Un champ ne grandit pas seul avec son contenu : le reflet
 * invisible posé dans la même case (voir autis.css) donne la hauteur, sans calcul ni saut d’écran.
 */
export function TexteNote({
  texte,
  indication,
  desactive,
  modifier,
}: {
  texte: string;
  indication: string;
  desactive: boolean;
  modifier: (texte: string) => void;
}) {
  return (
    <label className="autis-texte-label" data-texte={texte}>
      <span className="sr-only">Texte de la note</span>
      <textarea
        placeholder={indication}
        value={texte}
        disabled={desactive}
        onChange={(e) => modifier(e.target.value)}
      />
    </label>
  );
}
