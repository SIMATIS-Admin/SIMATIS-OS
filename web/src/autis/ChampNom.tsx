import { useEffect, useId, useRef, useState } from 'react';

/**
 * Fermer un champ déplace les lignes suivantes : si un clic est en cours, il doit d’abord aboutir.
 */
function useApresClic() {
  const appuye = useRef(false);
  useEffect(() => {
    const appui = () => (appuye.current = true);
    const relache = () => (appuye.current = false);
    window.addEventListener('pointerdown', appui, true);
    window.addEventListener('pointerup', relache, true);
    window.addEventListener('pointercancel', relache, true);
    return () => {
      window.removeEventListener('pointerdown', appui, true);
      window.removeEventListener('pointerup', relache, true);
      window.removeEventListener('pointercancel', relache, true);
    };
  }, []);
  return (action: () => void) => {
    const differer = () => setTimeout(action, 0);
    if (!appuye.current) return void differer();
    const fin = () => {
      window.removeEventListener('pointerup', fin);
      window.removeEventListener('pointercancel', fin);
      differer();
    };
    window.addEventListener('pointerup', fin);
    window.addEventListener('pointercancel', fin);
  };
}

/** Champ de nom sur place : Entrée ou sortie enregistre, Échap annule. */
export function ChampNom({
  etiquette,
  initial,
  brouillon,
  enregistrer,
  fermer,
  perdu,
}: {
  etiquette: string;
  initial: string;
  /** Saisie refusée plus tôt, à reprendre. */
  brouillon?: string;
  enregistrer: (nom: string) => Promise<void>;
  /** `clavier` : la sortie vient du clavier, le focus est à replacer. */
  fermer: (clavier: boolean) => void;
  /** Échec survenu après la disparition du champ : l’écran doit le dire à sa place. */
  perdu?: (nom: string, erreur: string) => void;
}) {
  // Le nom de départ est figé : la synchronisation ne doit pas écraser la saisie.
  const [depart] = useState(initial);
  const [nom, setNom] = useState(brouillon ?? initial);
  const [erreur, setErreur] = useState('');
  const [attente, setAttente] = useState(false);
  const champ = useRef<HTMLInputElement>(null);
  // Entrée retire le champ, ce qui provoque aussi une sortie : une seule doit compter.
  const fini = useRef(false);
  const present = useRef(false);
  const apresClic = useApresClic();
  const aide = useId();
  useEffect(() => {
    champ.current?.focus();
    champ.current?.select();
    present.current = true;
    return () => {
      present.current = false;
    };
  }, []);
  const valider = async (clavier: boolean) => {
    if (fini.current) return;
    fini.current = true;
    const propre = nom.trim();
    const quitter = () => (clavier ? fermer(true) : apresClic(() => fermer(false)));
    if (!propre || propre === depart) return quitter();
    setAttente(true);
    setErreur('');
    try {
      await enregistrer(propre);
      quitter();
    } catch (e) {
      const raison = e instanceof Error ? e.message : 'Réessayez.';
      if (!present.current) return perdu?.(propre, raison);
      fini.current = false;
      setErreur(raison);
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
