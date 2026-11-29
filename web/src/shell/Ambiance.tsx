import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '../icons.js';
import { AMBIANCES, AMBIANCE_KEY, ambianceValide, lireAmbiance } from './ambiances.js';

export function Ambiance() {
  const [ambiance, setAmbiance] = useState(lireAmbiance);
  const menu = useRef<HTMLDetailsElement>(null);
  const bouton = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    document.documentElement.dataset.ambiance = ambiance;
  }, [ambiance]);

  useEffect(() => {
    const synchroniser = (event: StorageEvent) => {
      if (event.key === AMBIANCE_KEY || event.key === null) setAmbiance(lireAmbiance());
    };
    const fermer = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target) && menu.current)
        menu.current.open = false;
    };
    window.addEventListener('storage', synchroniser);
    document.addEventListener('pointerdown', fermer);
    return () => {
      window.removeEventListener('storage', synchroniser);
      document.removeEventListener('pointerdown', fermer);
    };
  }, []);

  const choisir = (value: string) => {
    if (!ambianceValide(value)) return;
    setAmbiance(value);
    try {
      localStorage.setItem(AMBIANCE_KEY, value);
    } catch {
      // Le choix reste utilisable pour cette visite si le navigateur bloque le stockage.
    }
    if (menu.current) menu.current.open = false;
    bouton.current?.focus();
  };
  const nom = AMBIANCES.find((item) => item.id === ambiance)!.nom;

  return (
    <details
      className="ambiances"
      ref={menu}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          if (menu.current) menu.current.open = false;
          bouton.current?.focus();
        }
      }}
    >
      <summary ref={bouton} aria-label={`Ambiance : ${nom}`} title={`Ambiance : ${nom}`}>
        <span className={`ambiance-vignette ${ambiance}`} aria-hidden="true" />
        <Icon name="down" />
      </summary>
      <fieldset className="ambiances-menu">
        <legend>Ambiance</legend>
        {AMBIANCES.map((item) => (
          <label key={item.id}>
            <span className={`ambiance-vignette ${item.id}`} aria-hidden="true" />
            <span>{item.nom}</span>
            <input
              type="radio"
              aria-label={item.nom}
              name="ambiance"
              value={item.id}
              checked={ambiance === item.id}
              onChange={() => choisir(item.id)}
            />
          </label>
        ))}
      </fieldset>
    </details>
  );
}
