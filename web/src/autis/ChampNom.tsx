import { useEffect, useId, useRef, useState } from 'react';

/** Champ de nom sur place : Entrée ou sortie enregistre, Échap annule. */
export function ChampNom({
  etiquette,
  initial,
  enregistrer,
  fermer,
}: {
  etiquette: string;
  initial: string;
  enregistrer: (nom: string) => Promise<void>;
  /** `clavier` : la sortie vient du clavier, le focus est à replacer. */
  fermer: (clavier: boolean) => void;
}) {
  // Le nom de départ est figé : la synchronisation ne doit pas écraser la saisie.
  const [depart] = useState(initial);
  const [nom, setNom] = useState(initial);
  const [erreur, setErreur] = useState('');
  const [attente, setAttente] = useState(false);
  const champ = useRef<HTMLInputElement>(null);
  // Entrée retire le champ, ce qui provoque aussi une sortie : une seule doit compter.
  const fini = useRef(false);
  const aide = useId();
  useEffect(() => {
    champ.current?.focus();
    champ.current?.select();
  }, []);
  const valider = async (clavier: boolean) => {
    if (fini.current) return;
    fini.current = true;
    const propre = nom.trim();
    if (!propre || propre === depart) return fermer(clavier);
    setAttente(true);
    setErreur('');
    try {
      await enregistrer(propre);
      fermer(clavier);
    } catch (e) {
      fini.current = false;
      setErreur(e instanceof Error ? e.message : 'Le nom n’a pas été enregistré. Réessayez.');
    } finally {
      setAttente(false);
    }
  };
  return (
    <div className="autis-champ-nom">
      <input
        ref={champ}
        className="autis-champ"
        aria-label={etiquette}
        aria-describedby={aide}
        aria-invalid={!!erreur || undefined}
        value={nom}
        maxLength={200}
        readOnly={attente}
        enterKeyHint="done"
        onChange={(e) => setNom(e.target.value)}
        onBlur={() => void valider(false)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            void valider(true);
          } else if (e.key === 'Escape' && !attente) {
            e.preventDefault();
            fini.current = true;
            fermer(true);
          }
        }}
      />
      {erreur ? (
        <p id={aide} className="autis-champ-erreur" role="alert">
          {erreur} Votre saisie est gardée.
        </p>
      ) : (
        <p id={aide} className="autis-champ-aide">
          {attente ? 'Enregistrement du nom…' : 'Entrée pour enregistrer, Échap pour annuler.'}
        </p>
      )}
    </div>
  );
}
