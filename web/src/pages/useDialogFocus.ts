import { useEffect, useRef, useState } from 'react';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

// Fenêtres ouvertes. Une fenêtre peut en ouvrir une autre (le cap du mois et ses réglages) : seule
// celle du dessus répond au clavier, sinon Échap fermerait les deux d'un coup.
const pile: HTMLElement[] = [];
const dessus = (root: HTMLElement) =>
  !pile.some(
    (r, i) => r !== root && (root.contains(r) || (i > pile.indexOf(root) && !r.contains(root))),
  );

export function useDialogFocus<T extends HTMLElement>(onClose: () => void) {
  const ref = useRef<T>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // Lu avant que la fenêtre s'affiche : un champ `autoFocus` prend le clavier dès qu'elle est là.
  const [previous] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;

    const focusables = () => [...root.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (!root.contains(document.activeElement)) (focusables()[0] ?? root).focus();
    pile.push(root);

    const onKeyDown = (event: KeyboardEvent) => {
      if (!dessus(root)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        close.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) {
        event.preventDefault();
        root.focus();
        return;
      }
      const first = items[0];
      const last = items.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      pile.splice(pile.indexOf(root), 1);
      previous?.focus?.();
    };
  }, [previous]);

  return ref;
}
