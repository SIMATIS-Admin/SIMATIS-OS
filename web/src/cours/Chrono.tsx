import { useEffect, useState } from 'react';

// Chrono de présentation : un décompte de la durée prévue du support, dessiné comme le cadran du
// Test de VMA (graduations, arc qui se vide, temps restant). Il démarre au premier passage en plein
// écran et ne repart pas de zéro si l'on en sort un instant ; un clic le met en pause ou le relance.
const CIRCONFERENCE = 194.8; // 2π × 31, le rayon de l'arc.
const GRADUATIONS = Array.from({ length: 60 }, (_, i) => i * 6);

export const formatChrono = (secondes: number) => {
  const s = Math.max(0, Math.round(secondes));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

export function Chrono({ dureeMin, actif }: { dureeMin: number; actif: boolean }) {
  // Temps déjà écoulé (pauses exclues) et instant de la reprise en cours (null : arrêté).
  const [cumul, setCumul] = useState(0);
  const [depuis, setDepuis] = useState<number | null>(null);
  const [commence, setCommence] = useState(false);
  const [, setTic] = useState(0);

  useEffect(() => {
    if (actif && !commence) {
      setCommence(true);
      setDepuis(Date.now());
    }
  }, [actif, commence]);

  useEffect(() => {
    if (depuis === null) return;
    const id = setInterval(() => setTic((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [depuis]);

  if (!actif || !commence || dureeMin <= 0) return null;

  const total = dureeMin * 60;
  const ecoule = (cumul + (depuis === null ? 0 : Date.now() - depuis)) / 1000;
  const reste = total - ecoule;
  const pause = depuis === null;
  const depasse = reste < 0;
  // Dernières minutes : 10 % de la durée, au moins deux minutes.
  const attention = !pause && !depasse && reste <= Math.max(120, total / 10);
  const libelle = pause ? 'pause' : depasse ? 'dépassé' : 'restant';
  const basculer = () => {
    if (pause) setDepuis(Date.now());
    else {
      const reprise = depuis;
      setCumul((c) => c + Date.now() - reprise);
      setDepuis(null);
    }
  };

  return (
    <button
      type="button"
      className={`cours-chrono${pause ? ' pause' : ''}${attention ? ' attention' : ''}${depasse && !pause ? ' depasse' : ''}`}
      onClick={basculer}
      aria-label={
        pause
          ? `Chrono en pause, ${formatChrono(reste)} restantes. Cliquer pour reprendre`
          : depasse
            ? `Durée prévue dépassée de ${formatChrono(-reste)}. Cliquer pour mettre en pause`
            : `Temps restant ${formatChrono(reste)}. Cliquer pour mettre en pause`
      }
      title={pause ? 'Reprendre le chrono' : 'Mettre le chrono en pause'}
    >
      <svg viewBox="0 0 80 80" aria-hidden="true">
        <g className="graduations">
          {GRADUATIONS.map((a) => (
            <line
              key={a}
              x1="40"
              y1="3"
              x2="40"
              y2={a % 30 === 0 ? 9 : 7}
              transform={`rotate(${a} 40 40)`}
            />
          ))}
        </g>
        <circle className="c-fond" cx="40" cy="40" r="31" />
        <circle
          className="c-reste"
          cx="40"
          cy="40"
          r="31"
          transform="rotate(-90 40 40)"
          style={{ strokeDashoffset: CIRCONFERENCE * (1 - Math.max(0, reste) / total) }}
        />
        <text className="c-temps" x="40" y="45" textAnchor="middle">
          {(depasse ? '+' : '') + formatChrono(Math.abs(reste))}
        </text>
        <text className="c-lib" x="40" y="57" textAnchor="middle">
          {libelle}
        </text>
      </svg>
    </button>
  );
}
