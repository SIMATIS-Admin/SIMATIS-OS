import { useEffect, useRef, useState, type RefObject } from 'react';
import { Icon } from '../../../icons.js';
import { Claude } from './Rangement.js';
import type { Assistant, Portee } from './useAssistant.js';

// La même ligne partout, au même endroit : au pied de la liste, ou juste au-dessus de la décision.
export function Consigne({
  slug,
  assistant,
  portee,
  aide,
  attente,
  idees,
  garde,
  champ,
}: {
  slug: string;
  assistant: Pick<Assistant, 'arret' | 'enCours' | 'demander' | 'renoncer'>;
  portee: Portee;
  aide: string;
  // Ce que Claude est en train de faire de la demande.
  attente: string;
  idees: string[];
  // Une demande incomprise reste écrite : on la corrige au lieu de la retaper.
  garde?: string | undefined;
  champ?: RefObject<HTMLInputElement | null>;
}) {
  const [texte, setTexte] = useState(garde ?? '');
  const [refus, setRefus] = useState<string | null>(null);
  const [part, setPart] = useState(false);
  const derniere = useRef('');
  const ici = useRef<HTMLInputElement>(null);
  const saisie = champ ?? ici;
  useEffect(() => {
    if (garde) setTexte(garde);
  }, [garde]);

  const envoyer = async (demande: string) => {
    if (!demande || part) return saisie.current?.focus();
    setPart(true);
    setRefus(null);
    derniere.current = demande;
    const non = await assistant.demander(demande, portee);
    setPart(false);
    setRefus(non);
    setTexte(non ? demande : '');
  };

  if (assistant.arret)
    return (
      <p className="inbox-consigne arret" role="status">
        <Claude />
        <span>Claude est à l’arrêt : {assistant.arret}.</span>
        <a href={`#/${slug}/parametres/onglet/routines`}>Voir pourquoi</a>
      </p>
    );
  const enCours = assistant.enCours('entree' in portee ? portee.entree : undefined);
  if (enCours)
    return (
      <div className="inbox-consigne occupe">
        <Claude />
        <span role="status">
          {enCours === 'ici' ? attente : 'Claude répond encore à votre autre demande'}
        </span>
        <button
          type="button"
          className="mails-bouton"
          aria-label="Ne plus attendre"
          title="Ne plus attendre"
          onClick={() => {
            if (enCours === 'ici') setTexte(derniere.current);
            assistant.renoncer();
          }}
        >
          <Icon name="x" />
        </button>
      </div>
    );
  return (
    <>
      {refus && (
        <p role="alert" className="inbox-alerte">
          <Icon name="alerte" />
          {refus}
        </p>
      )}
      <form
        className="inbox-consigne"
        onSubmit={(e) => {
          e.preventDefault();
          void envoyer(texte.trim());
        }}
      >
        <Claude />
        <input
          ref={saisie}
          aria-label={aide}
          placeholder={aide}
          maxLength={2000}
          value={texte}
          onChange={(e) => setTexte(e.target.value)}
          onKeyDown={(e) => {
            // Ailleurs, Ctrl+Entrée décide de l'entrée : ici, il envoie la demande.
            if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
            e.preventDefault();
            e.stopPropagation();
            void envoyer(texte.trim());
          }}
        />
        {!texte && idees.length > 0 && (
          <span className="inbox-idees">
            {idees.map((x) => (
              <button type="button" className="inbox-puce" key={x} onClick={() => void envoyer(x)}>
                {x}
              </button>
            ))}
          </span>
        )}
        <button
          type="submit"
          className="mails-bouton inbox-monter"
          aria-label="Envoyer à Claude"
          title="Envoyer à Claude"
          disabled={!texte.trim() || part}
        >
          <Icon name="monter" />
        </button>
      </form>
    </>
  );
}
