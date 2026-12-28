import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

// Les rubriques qui ne servent pas à chaque passage. Échap ou un clic ailleurs referme la liste.
export function MenuPlus({
  entrees,
  bouton: contenu = 'Plus',
  classe = 'btn',
  entete,
}: {
  entrees: { titre: string; agir: () => void }[];
  bouton?: ReactNode;
  classe?: string;
  entete?: ReactNode;
}) {
  const [ouvert, setOuvert] = useState(false);
  const zone = useRef<HTMLDivElement>(null);
  const bouton = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!ouvert) return;
    const clavier = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOuvert(false);
      bouton.current?.focus();
    };
    const dehors = (e: Event) => {
      if (e.target instanceof Node && !zone.current?.contains(e.target)) setOuvert(false);
    };
    document.addEventListener('keydown', clavier);
    document.addEventListener('pointerdown', dehors);
    document.addEventListener('focusin', dehors);
    return () => {
      document.removeEventListener('keydown', clavier);
      document.removeEventListener('pointerdown', dehors);
      document.removeEventListener('focusin', dehors);
    };
  }, [ouvert]);

  return (
    <div className="aj-plus" ref={zone}>
      <button
        ref={bouton}
        type="button"
        className={classe}
        aria-expanded={ouvert}
        aria-controls={id}
        onClick={() => setOuvert(!ouvert)}
      >
        {contenu}
      </button>
      <ul id={id} className="aj-plus-liste" hidden={!ouvert}>
        {entete && <li>{entete}</li>}
        {entrees.map((e) => (
          <li key={e.titre}>
            <button
              type="button"
              onClick={() => {
                // Le bouton du menu reprend le focus : la fenêtre le lui rendra en se fermant.
                bouton.current?.focus();
                setOuvert(false);
                e.agir();
              }}
            >
              {e.titre}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
