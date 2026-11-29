import { COTE, POLICE, type Op } from './visuel.js';

export function Image({ ops, label }: { ops: Op[]; label?: string }) {
  return (
    <svg
      className="mkt-image"
      viewBox={`0 0 ${COTE} ${COTE}`}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      {ops.map((o, n) =>
        o.genre === 'rect' ? (
          <rect
            key={n}
            x={o.x}
            y={o.y}
            width={o.l}
            height={o.h}
            fill={o.couleur}
            opacity={o.opacite}
          />
        ) : o.genre === 'image' ? (
          <image
            key={n}
            x={o.x}
            y={o.y}
            width={o.l}
            height={o.h}
            href={o.href}
            preserveAspectRatio="xMidYMid slice"
          />
        ) : (
          <text
            key={n}
            x={o.x}
            y={o.y}
            fontFamily={POLICE}
            fontSize={o.taille}
            fontWeight={o.graisse}
            fill={o.couleur}
          >
            {/* L'espace final sépare les lignes pour les lecteurs d'écran. */}
            {`${o.texte} `}
          </text>
        ),
      )}
    </svg>
  );
}
