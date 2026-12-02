import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import './chrono.css';

// Chrono de présentation, commun aux visionneuses (supports et diaporamas) : un décompte dessiné
// comme le cadran du Test de VMA. Il démarre au premier passage en mode présentation et continue si
// l'on en sort. Un clic : pause ou reprise. Glisser : le déplacer. Double-clic : régler la durée,
// recommencer ou le remettre dans son coin. Durée, temps écoulé et place se gardent dans ce
// navigateur, par support : recharger la page ne remet pas le chrono à zéro.
const CIRCONFERENCE = 194.8; // 2π × 31, le rayon de l'arc.
const GRADUATIONS = Array.from({ length: 60 }, (_, i) => i * 6);
const TAILLE = 84;
const SEUIL_GLISSER = 4;
const DELAI_DOUBLE_CLIC = 250;

type Etat = {
  dureeMin: number;
  cumul: number; // ms écoulées avant la reprise en cours (pauses exclues)
  depuis: number | null; // instant de la reprise en cours ; null : arrêté
  commence: boolean;
  place: { x: number; y: number } | null; // fraction de la scène ; null : coin haut droit
};
// Un chrono laissé de côté plus de six heures (une répétition la veille) repart de zéro.
const OUBLI_MS = 6 * 3600_000;

export const formatChrono = (secondes: number) => {
  const s = Math.max(0, Math.round(secondes));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

const cleStockage = (cle: string) => `simatis-chrono:${cle}`;
const lire = (cle: string): (Partial<Etat> & { maj?: number }) | null => {
  try {
    const brut = localStorage.getItem(cleStockage(cle));
    return brut ? (JSON.parse(brut) as Partial<Etat>) : null;
  } catch {
    return null;
  }
};
const ecrire = (cle: string, etat: Etat) => {
  try {
    localStorage.setItem(cleStockage(cle), JSON.stringify({ ...etat, maj: Date.now() }));
  } catch {
    // Stockage indisponible (navigation privée) : le chrono marche, sans mémoire.
  }
};

const initial = (cle: string, dureeMin: number): Etat => {
  const lu = lire(cle);
  const perime = typeof lu?.maj !== 'number' || Date.now() - lu.maj > OUBLI_MS;
  const reprise = !perime && lu?.commence === true;
  return {
    dureeMin: typeof lu?.dureeMin === 'number' && lu.dureeMin > 0 ? lu.dureeMin : dureeMin,
    cumul: reprise && typeof lu?.cumul === 'number' ? lu.cumul : 0,
    depuis: reprise && typeof lu?.depuis === 'number' ? lu.depuis : null,
    commence: reprise,
    place:
      lu?.place && typeof lu.place.x === 'number' && typeof lu.place.y === 'number'
        ? lu.place
        : null,
  };
};

const borne = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function Chrono({
  cle,
  dureeMin,
  actif,
}: {
  cle: string;
  dureeMin: number;
  actif: boolean;
}) {
  const [etat, setEtat] = useState<Etat>(() => initial(cle, dureeMin));
  const [reglage, setReglage] = useState(false);
  const [saisie, setSaisie] = useState('');
  const [, setTic] = useState(0);
  const bouton = useRef<HTMLButtonElement>(null);
  const glisse = useRef<{ dx: number; dy: number; x0: number; y0: number; bouge: boolean } | null>(
    null,
  );
  const clicDiffere = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => ecrire(cle, etat), [cle, etat]);

  useEffect(() => {
    if (actif && !etat.commence) setEtat((e) => ({ ...e, commence: true, depuis: Date.now() }));
  }, [actif, etat.commence]);

  useEffect(() => {
    if (etat.depuis === null) return;
    const id = setInterval(() => setTic((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [etat.depuis]);

  useEffect(
    () => () => {
      if (clicDiffere.current) clearTimeout(clicDiffere.current);
    },
    [],
  );

  if (!actif || !etat.commence || etat.dureeMin <= 0) return null;

  const total = etat.dureeMin * 60;
  const ecoule = (etat.cumul + (etat.depuis === null ? 0 : Date.now() - etat.depuis)) / 1000;
  const reste = total - ecoule;
  const pause = etat.depuis === null;
  const depasse = reste < 0;
  // Dernières minutes : 10 % de la durée, au moins deux minutes.
  const attention = !pause && !depasse && reste <= Math.max(120, total / 10);

  const basculerPause = () =>
    setEtat((e) =>
      e.depuis === null
        ? { ...e, depuis: Date.now() }
        : { ...e, cumul: e.cumul + Date.now() - e.depuis, depuis: null },
    );

  const scene = () => bouton.current?.parentElement?.getBoundingClientRect() ?? null;

  const appui = (ev: ReactPointerEvent<HTMLButtonElement>) => {
    const r = ev.currentTarget.getBoundingClientRect();
    glisse.current = {
      dx: ev.clientX - r.left,
      dy: ev.clientY - r.top,
      x0: ev.clientX,
      y0: ev.clientY,
      bouge: false,
    };
    ev.currentTarget.setPointerCapture?.(ev.pointerId);
  };
  const mouvement = (ev: ReactPointerEvent<HTMLButtonElement>) => {
    const g = glisse.current;
    const s = scene();
    if (!g || !s) return;
    if (!g.bouge && Math.hypot(ev.clientX - g.x0, ev.clientY - g.y0) < SEUIL_GLISSER) return;
    g.bouge = true;
    const largeur = Math.max(1, s.width);
    const hauteur = Math.max(1, s.height);
    const x = borne(ev.clientX - s.left - g.dx, 0, largeur - TAILLE) / largeur;
    const y = borne(ev.clientY - s.top - g.dy, 0, hauteur - TAILLE) / hauteur;
    setEtat((e) => ({ ...e, place: { x, y } }));
  };
  const relache = () => {
    const g = glisse.current;
    glisse.current = null;
    if (!g || g.bouge) return;
    // Un clic simple met en pause ; on attend de savoir s'il s'agit d'un double-clic.
    if (clicDiffere.current) clearTimeout(clicDiffere.current);
    clicDiffere.current = setTimeout(() => {
      clicDiffere.current = null;
      basculerPause();
    }, DELAI_DOUBLE_CLIC);
  };
  const ouvrirReglage = () => {
    if (clicDiffere.current) clearTimeout(clicDiffere.current);
    clicDiffere.current = null;
    setSaisie(String(etat.dureeMin));
    setReglage(true);
  };

  const appliquer = () => {
    const n = Number.parseInt(saisie, 10);
    if (Number.isFinite(n) && n > 0 && n <= 600) setEtat((e) => ({ ...e, dureeMin: n }));
    setReglage(false);
  };
  const recommencer = () => {
    const n = Number.parseInt(saisie, 10);
    setEtat((e) => ({
      ...e,
      dureeMin: Number.isFinite(n) && n > 0 && n <= 600 ? n : e.dureeMin,
      cumul: 0,
      depuis: Date.now(),
    }));
    setReglage(false);
  };
  const auCoin = () => {
    setEtat((e) => ({ ...e, place: null }));
    setReglage(false);
  };

  // Place en fractions de la scène, passée au CSS qui la garde dans le cadre (chrono.css).
  const place = etat.place
    ? ({
        '--chrono-x': `${(etat.place.x * 100).toFixed(3)}%`,
        '--chrono-y': `${(etat.place.y * 100).toFixed(3)}%`,
      } as CSSProperties)
    : undefined;
  // Le panneau de réglage s'ouvre sous le chrono, ou au-dessus s'il est dans le bas de la scène.
  const enBas = (etat.place?.y ?? 0) > 0.55;
  const aGauche = (etat.place?.x ?? 1) < 0.5;

  return (
    <>
      <button
        ref={bouton}
        type="button"
        className={`chrono-presentation${pause ? ' pause' : ''}${attention ? ' attention' : ''}${depasse && !pause ? ' depasse' : ''}${etat.place ? ' deplace' : ''}`}
        style={place}
        onPointerDown={appui}
        onPointerMove={mouvement}
        onPointerUp={relache}
        onPointerCancel={() => (glisse.current = null)}
        onDoubleClick={ouvrirReglage}
        onKeyDown={(ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            ev.stopPropagation();
            basculerPause();
          }
        }}
        aria-label={
          pause
            ? `Chrono en pause, ${formatChrono(reste)} restantes`
            : depasse
              ? `Durée prévue dépassée de ${formatChrono(-reste)}`
              : `Temps restant ${formatChrono(reste)}`
        }
        title="Clic : pause ou reprise · Glisser : déplacer · Double-clic : régler"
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
            {pause ? 'pause' : depasse ? 'dépassé' : 'restant'}
          </text>
        </svg>
      </button>
      {reglage && (
        <form
          className={`chrono-reglage${enBas ? ' haut' : ''}${aGauche ? ' gauche' : ''}`}
          style={
            etat.place
              ? {
                  left: aGauche ? `${(etat.place.x * 100).toFixed(3)}%` : 'auto',
                  right: aGauche
                    ? 'auto'
                    : `calc(${(100 - etat.place.x * 100).toFixed(3)}% - ${TAILLE}px)`,
                  top: enBas
                    ? 'auto'
                    : `calc(${(etat.place.y * 100).toFixed(3)}% + ${TAILLE + 8}px)`,
                  bottom: enBas ? `calc(${(100 - etat.place.y * 100).toFixed(3)}% + 8px)` : 'auto',
                }
              : undefined
          }
          role="dialog"
          aria-label="Régler le chrono"
          onSubmit={(ev) => {
            ev.preventDefault();
            appliquer();
          }}
          onKeyDown={(ev) => {
            if (ev.key === 'Escape') setReglage(false);
          }}
        >
          <div className="chrono-reglage-tete">
            <span>Régler le chrono</span>
            <button
              type="button"
              className="chrono-fermer"
              aria-label="Fermer"
              onClick={() => setReglage(false)}
            >
              ×
            </button>
          </div>
          <label>
            Durée
            <span>
              <input
                type="number"
                min={1}
                max={600}
                value={saisie}
                onChange={(ev) => setSaisie(ev.target.value)}
                autoFocus
              />
              min
            </span>
          </label>
          <div className="chrono-reglage-actions">
            <button type="submit" className="chrono-bouton principal">
              Appliquer
            </button>
            <button type="button" className="chrono-bouton" onClick={recommencer}>
              Recommencer
            </button>
          </div>
          <button type="button" className="chrono-lien" onClick={auCoin}>
            Remettre au coin
          </button>
        </form>
      )}
    </>
  );
}
