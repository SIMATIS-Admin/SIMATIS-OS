import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { Icone } from './Icone.js';

export type Ancre = { right: number; bottom: number };
export const petitEcran = () => window.matchMedia?.('(max-width: 760px)').matches ?? false;
const LARGEUR = 340;
const MARGE = 8;

/** Fenêtre courte : près de la commande sur Mac, en bas de l’écran sur téléphone. */
export function Fenetre({
  titre,
  ancre,
  fermer,
  children,
}: {
  titre: string;
  ancre?: Ancre;
  fermer: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const depuisFond = useRef(false);
  const titreId = useId();
  useLayoutEffect(() => {
    const avant = document.activeElement as HTMLElement | null;
    const d = ref.current!;
    if (typeof d.showModal === 'function') d.showModal();
    else d.setAttribute('open', '');
    d.querySelector<HTMLElement>('[data-premier]')?.focus();
    if (!petitEcran()) {
      const a = ancre ?? {
        right: (window.innerWidth + LARGEUR) / 2,
        bottom: window.innerHeight / 4,
      };
      const gauche = Math.min(a.right - LARGEUR, window.innerWidth - LARGEUR - MARGE);
      const haut = Math.min(a.bottom + 4, window.innerHeight - d.offsetHeight - MARGE);
      d.style.setProperty('--gauche', `${Math.max(MARGE, gauche)}px`);
      d.style.setProperty('--haut', `${Math.max(MARGE, haut)}px`);
    }
    return () => {
      d.close?.();
      avant?.focus();
    };
    // La place est prise à l’ouverture : la fenêtre ne doit pas bouger ensuite.
  }, []);
  useEffect(() => {
    // iOS pose son clavier par-dessus la page : la fenêtre remonte d’autant.
    const vue = window.visualViewport;
    if (!vue) return;
    const suivre = () => {
      const clavier = Math.max(0, window.innerHeight - vue.height - vue.offsetTop);
      ref.current?.style.setProperty('--clavier', `${clavier}px`);
      ref.current?.style.setProperty('--visible', `${vue.height}px`);
    };
    suivre();
    vue.addEventListener('resize', suivre);
    vue.addEventListener('scroll', suivre);
    return () => {
      vue.removeEventListener('resize', suivre);
      vue.removeEventListener('scroll', suivre);
    };
  }, []);
  const surFond = (e: React.MouseEvent) => {
    if (e.target !== ref.current) return false;
    const r = ref.current.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  return (
    <dialog
      ref={ref}
      className="autis-fenetre"
      aria-labelledby={titreId}
      style={{ '--largeur': `${LARGEUR}px` } as CSSProperties}
      onCancel={(e) => {
        e.preventDefault();
        fermer();
      }}
      onMouseDown={(e) => {
        depuisFond.current = surFond(e);
      }}
      onClick={(e) => {
        // Une sélection de texte qui finit hors de la fenêtre ne doit pas la fermer.
        if (depuisFond.current && surFond(e)) fermer();
      }}
    >
      <div className="autis-fenetre-titre">
        <h2 id={titreId}>{titre}</h2>
        <button type="button" className="autis-nu autis-carre" aria-label="Fermer" onClick={fermer}>
          <Icone nom="fermer" />
        </button>
      </div>
      {children}
    </dialog>
  );
}
