import { useState } from 'react';
import { Fenetre } from '../Fenetre.js';

export type Alerte = { texte: string; action?: string; agir?: () => void; lien?: string };

const Geste = ({ a, onFait }: { a: Alerte; onFait?: () => void }) =>
  a.lien ? (
    <a href={a.lien}>{a.action}</a>
  ) : a.agir ? (
    <button
      type="button"
      onClick={() => {
        onFait?.();
        a.agir?.();
      }}
    >
      {a.action}
    </button>
  ) : null;

// Une seule ligne, la plus importante (la première) : les autres attendent derrière un bouton.
export function Alertes({ alertes }: { alertes: Alerte[] }) {
  const [ouvert, setOuvert] = useState(false);
  const [premiere, ...autres] = alertes;
  if (!premiere) return null;
  return (
    <>
      <p className="aj-alerte" role="status">
        <span>{premiere.texte}</span>
        <Geste a={premiere} />
        {autres.length > 0 && (
          <button type="button" onClick={() => setOuvert(true)}>
            et {autres.length} autre{autres.length > 1 ? 's' : ''}
          </button>
        )}
      </p>
      {ouvert && (
        <Fenetre titre="À régler" onFermer={() => setOuvert(false)}>
          <ul className="aj-alertes">
            {alertes.map((a) => (
              <li key={a.texte}>
                <span>{a.texte}</span>
                <Geste a={a} onFait={() => setOuvert(false)} />
              </li>
            ))}
          </ul>
        </Fenetre>
      )}
    </>
  );
}
