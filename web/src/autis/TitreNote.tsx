import { useEffect, useId, useRef, useState } from 'react';
import { Icone } from './Icone.js';

/** Titre de la note ouverte, modifiable sur place. */
export function TitreNote({
  titre,
  desactive,
  enregistrer,
}: {
  titre: string;
  desactive: boolean;
  enregistrer: (titre: string) => Promise<void>;
}) {
  // Présent seulement pendant la saisie : sinon le titre suit la synchronisation.
  const [saisie, setSaisie] = useState<string | null>(null);
  const [erreur, setErreur] = useState('');
  const [attente, setAttente] = useState(false);
  const champ = useRef<HTMLInputElement>(null);
  const annule = useRef(false);
  const aide = useId();
  const enCours = useRef({ saisie, titre, attente, enregistrer });
  useEffect(() => {
    enCours.current = { saisie, titre, attente, enregistrer };
  });
  useEffect(() => {
    // La note peut se fermer, ou la page disparaître, sans que le champ perde le focus.
    const sauver = () => {
      const e = enCours.current;
      const propre = e.saisie?.trim();
      if (propre && propre !== e.titre && !e.attente) void e.enregistrer(propre).catch(() => {});
    };
    window.addEventListener('pagehide', sauver);
    return () => {
      window.removeEventListener('pagehide', sauver);
      sauver();
    };
  }, []);
  const valider = async () => {
    const propre = saisie?.trim();
    if (annule.current || !propre || propre === titre) {
      annule.current = false;
      setErreur('');
      return setSaisie(null);
    }
    setAttente(true);
    try {
      await enregistrer(propre);
      setErreur('');
      setSaisie(null);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Le nom n’a pas été enregistré. Réessayez.');
    } finally {
      setAttente(false);
    }
  };
  return (
    <>
      <div className="autis-titre-note">
        <input
          ref={champ}
          className="autis-titre"
          aria-label="Titre de la note"
          aria-describedby={erreur ? aide : undefined}
          aria-invalid={!!erreur || undefined}
          placeholder="Sans titre"
          value={saisie ?? titre}
          maxLength={200}
          disabled={desactive}
          readOnly={attente}
          enterKeyHint="done"
          onChange={(e) => setSaisie(e.target.value)}
          onBlur={() => void valider()}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
            e.preventDefault();
            annule.current = e.key === 'Escape';
            e.currentTarget.blur();
          }}
        />
        <button
          className="autis-nu autis-carre"
          aria-label="Modifier le titre"
          title="Modifier le titre"
          disabled={desactive}
          onClick={() => {
            champ.current?.focus();
            champ.current?.select();
          }}
        >
          <Icone nom="crayon" />
        </button>
      </div>
      {erreur && (
        <p id={aide} className="autis-champ-erreur" role="alert">
          {erreur} Votre saisie est gardée.
        </p>
      )}
    </>
  );
}
