import type { MouseEvent } from 'react';
import { Icon } from '../../icons.js';

// Le second clic d'un double-clic tombe déjà sur l'entrée d'après : il ne doit rien décider.
export const sansDouble = (e: MouseEvent) => {
  if (e.detail < 2) return;
  e.preventDefault();
  e.stopPropagation();
};

export const Case = ({
  nom,
  coche,
  partiel = false,
  onChange,
}: {
  nom: string;
  coche: boolean;
  // Vrai pour une partie seulement de ce que la case représente.
  partiel?: boolean;
  // Avec Maj, toute la suite depuis la dernière cochée.
  onChange: (suite: boolean) => void;
}) => (
  <input
    type="checkbox"
    className="inbox-case"
    aria-label={nom}
    checked={coche}
    ref={(el) => {
      if (el) el.indeterminate = partiel;
    }}
    onChange={(e) => onChange((e.nativeEvent as globalThis.MouseEvent).shiftKey)}
  />
);

export const Bouton = ({
  icone,
  nom,
  mot,
  touche,
  classe = '',
  actif,
  onClick,
}: {
  icone: string;
  nom: string;
  // Écrit à côté de l'icône quand la barre a la place.
  mot?: string;
  touche?: string;
  classe?: string;
  actif?: boolean;
  onClick: () => void;
}) => (
  <button
    type="button"
    className={`mails-bouton ${classe}`}
    aria-label={nom}
    aria-pressed={actif}
    title={touche ? `${nom} (${touche})` : nom}
    data-touche={touche}
    onClick={onClick}
  >
    <Icon name={icone} />
    {mot && <span className="mails-mot">{mot}</span>}
  </button>
);
