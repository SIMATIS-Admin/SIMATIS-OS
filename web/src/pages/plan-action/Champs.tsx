import { useEffect, useState } from 'react';

// Champ modifiable sur place : la valeur est envoyée quand on quitte le champ et qu'elle a changé.
// Si l'envoi est refusé, le champ reprend sa valeur d'avant (le message s'affiche dans PlanVue).
export function Champ({
  valeur,
  onSave,
  label,
  type = 'text',
  nullable = false,
}: {
  valeur: string | null;
  onSave: (valeur: string | null) => Promise<void>;
  label: string;
  type?: 'text' | 'date';
  // Un champ vidé s'enregistre à `null` (date facultative) ; sinon la chaîne vide part telle quelle.
  nullable?: boolean;
}) {
  const [v, setV] = useState(valeur ?? '');
  useEffect(() => setV(valeur ?? ''), [valeur]);
  const quitter = async () => {
    if (v === (valeur ?? '')) return;
    try {
      await onSave(nullable && v === '' ? null : v);
    } catch {
      setV(valeur ?? '');
    }
  };
  return (
    <input
      className="input"
      type={type}
      aria-label={label}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => void quitter()}
    />
  );
}

export function ZoneTexte({
  valeur,
  onSave,
  label,
}: {
  valeur: string | null;
  onSave: (valeur: string | null) => Promise<void>;
  label: string;
}) {
  const [v, setV] = useState(valeur ?? '');
  useEffect(() => setV(valeur ?? ''), [valeur]);
  const quitter = async () => {
    if (v === (valeur ?? '')) return;
    try {
      await onSave(v === '' ? null : v);
    } catch {
      setV(valeur ?? '');
    }
  };
  return (
    <textarea
      className="input"
      rows={2}
      aria-label={label}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => void quitter()}
    />
  );
}
