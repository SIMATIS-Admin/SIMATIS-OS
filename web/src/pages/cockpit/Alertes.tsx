import { useState } from 'react';
import { Icon } from '../../icons.js';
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

// Rien n'avancera sans un geste du pilote : elle a sa place à part, au-dessus des autres.
export const AlerteRouge = ({ a }: { a: Alerte }) => (
  <p className="aj-alerte rouge" role="status">
    <Icon name="alerte" />
    <span>{a.texte}</span>
    {a.agir && (
      <button type="button" className="btn" onClick={a.agir}>
        {a.action}
      </button>
    )}
  </p>
);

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
            et {autres.length} autre{autres.length > 1 ? 's alertes' : ' alerte'}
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
