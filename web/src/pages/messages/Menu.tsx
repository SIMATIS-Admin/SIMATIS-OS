import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../../icons.js';

type Props = {
  // Nom du bouton, dit aussi en infobulle, avec sa touche.
  nom: string;
  touche?: string;
  icone?: string;
  // Écrit à côté de l'icône quand la barre a la place.
  mot?: string;
  // À la place de l'icône seule.
  contenu?: ReactNode;
  classe?: string;
  // Aligné sur le bord droit de son bouton.
  droite?: boolean;
  large?: boolean;
  children: (fermer: () => void) => ReactNode;
};

// Sans cette couche du navigateur, le menu reste affiché à sa place, dans la page.
const COUCHE = 'showPopover' in HTMLElement.prototype ? 'manual' : undefined;
const ACTIFS = 'input, select, button:not(:disabled), a';
const SAISIE = 'input:not([type="checkbox"])';
const auDoigt = () => window.matchMedia?.('(hover: none)').matches ?? false;

// Un seul comportement de menu : flèches, Échap, clic au-dehors, retour du clavier sur le bouton.
// Posé dans la couche du dessus : la liste qui défile dessous ne le coupe jamais.
export function Menu({
  nom,
  touche,
  icone,
  mot,
  contenu,
  classe = 'mails-bouton',
  droite = false,
  large = false,
  children,
}: Props) {
  const [ouvert, setOuvert] = useState(false);
  const boite = useRef<HTMLSpanElement>(null);
  const bouton = useRef<HTMLButtonElement>(null);
  const panneau = useRef<HTMLDivElement>(null);
  const id = useId();
  const fermer = () => {
    setOuvert(false);
    bouton.current?.focus();
  };

  useLayoutEffect(() => {
    const p = panneau.current;
    const b = bouton.current?.getBoundingClientRect();
    if (!ouvert || !p || !b) return;
    p.showPopover?.();
    const { offsetWidth: l, offsetHeight: h } = p;
    const dessous = b.bottom + 6 + h <= innerHeight - 8 || b.top - h - 6 < 8;
    const x = droite ? b.right - l : b.left;
    const y = dessous ? b.bottom + 6 : b.top - h - 6;
    p.style.left = `${Math.max(8, Math.min(x, innerWidth - l - 8))}px`;
    p.style.top = `${Math.max(8, Math.min(y, innerHeight - h - 8))}px`;
    // Le clavier du téléphone cacherait le menu avant qu'on l'ait lu.
    const actifs = [...p.querySelectorAll<HTMLElement>(ACTIFS)];
    actifs.find((x) => !auDoigt() || !x.matches(SAISIE))?.focus();
  }, [ouvert, droite]);

  useEffect(() => {
    if (!ouvert) return;
    const dehors = (e: Event) => {
      if (!(e.target instanceof Element) || boite.current?.contains(e.target)) return;
      setOuvert(false);
      if (e.target.closest('input, textarea, select')) return;
      // Ce clic ferme le menu et rien d'autre : il ne doit pas agir sur la ligne qui est dessous.
      const avaler = (clic: Event) => {
        clic.preventDefault();
        clic.stopPropagation();
      };
      window.addEventListener('click', avaler, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener('click', avaler, true), 350);
    };
    // La liste a bougé dessous : le menu ne serait plus à sa place.
    const bouge = (e: Event) => {
      // Au doigt, le clavier qui s'ouvre ou se ferme déplace la page entière.
      if (auDoigt() && !(e.target instanceof Element)) return;
      if (e.target instanceof Node && panneau.current?.contains(e.target)) return;
      setOuvert(false);
    };
    document.addEventListener('pointerdown', dehors, true);
    window.addEventListener('resize', bouge);
    document.addEventListener('scroll', bouge, true);
    return () => {
      document.removeEventListener('pointerdown', dehors, true);
      window.removeEventListener('resize', bouge);
      document.removeEventListener('scroll', bouge, true);
    };
  }, [ouvert]);

  return (
    <span
      ref={boite}
      className="mails-menu-boite"
      onKeyDown={(e) => {
        if (!ouvert) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          return fermer();
        }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        // Dans un champ de date, les flèches changent la date.
        if (e.target instanceof HTMLInputElement && e.target.type === 'date') return;
        e.preventDefault();
        const actifs = [...(panneau.current?.querySelectorAll<HTMLElement>(ACTIFS) ?? [])];
        const ici = actifs.indexOf(document.activeElement as HTMLElement);
        const pas = e.key === 'ArrowDown' ? 1 : -1;
        actifs[(ici + pas + actifs.length) % actifs.length]?.focus();
      }}
    >
      <button
        ref={bouton}
        type="button"
        className={classe}
        aria-label={nom}
        data-touche={touche}
        title={contenu ? undefined : touche ? `${nom} (${touche})` : nom}
        aria-expanded={ouvert}
        aria-controls={ouvert ? id : undefined}
        onClick={() => setOuvert(!ouvert)}
      >
        {contenu ?? (icone && <Icon name={icone} />)}
        {mot && <span className="mails-mot">{mot}</span>}
      </button>
      {ouvert && (
        <div
          ref={panneau}
          id={id}
          popover={COUCHE}
          role="group"
          aria-label={nom}
          className={`mails-menu${large ? ' large' : ''}`}
        >
          {children(fermer)}
        </div>
      )}
    </span>
  );
}

export const Choix = ({
  icone,
  aide,
  coche,
  onClick,
  children,
}: {
  icone?: string;
  aide?: ReactNode;
  // Parmi plusieurs, celui qui est choisi.
  coche?: boolean;
  onClick: () => void;
  children: ReactNode;
}) => (
  <button type="button" className="mails-item" aria-pressed={coche} onClick={onClick}>
    {icone && <Icon name={icone} />}
    <span>
      {children}
      {aide && <small> {aide}</small>}
    </span>
    {coche && <Icon name="check" />}
  </button>
);
