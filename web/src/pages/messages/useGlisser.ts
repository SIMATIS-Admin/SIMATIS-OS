import { useRef, type PointerEvent } from 'react';

const SEUIL = 80;
// Au doigt, une ligne se glisse : à droite pour classer, à gauche pour la faire revenir demain. null : ce
// côté ne fait rien.
export function useGlisser(droite: (() => void) | null, gauche: (() => void) | null) {
  const geste = useRef<{ x: number; y: number; dx: number; va: boolean } | null>(null);
  const avaler = useRef(false);
  const finir = (li: HTMLElement, garder: boolean) => {
    const g = geste.current;
    geste.current = null;
    if (!g?.va) return;
    li.style.removeProperty('--dx');
    delete li.dataset.sens;
    delete li.dataset.pret;
    // Le doigt levé vaut un clic : il ouvrirait la ligne.
    avaler.current = true;
    if (garder && Math.abs(g.dx) > SEUIL) (g.dx > 0 ? droite : gauche)?.();
  };
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      avaler.current = false;
      if (e.pointerType !== 'touch') return;
      if (e.target instanceof Element && e.target.closest('input, button, .mails-menu')) return;
      geste.current = { x: e.clientX, y: e.clientY, dx: 0, va: false };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const g = geste.current;
      if (!g) return;
      const dx = e.clientX - g.x;
      if (!g.va) {
        // Le doigt descend : c'est la liste qui défile.
        if (Math.abs(e.clientY - g.y) > 10) return void (geste.current = null);
        if (Math.abs(dx) < 12 || !(dx > 0 ? droite : gauche)) return;
        g.va = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }
      g.dx = dx;
      const li = e.currentTarget;
      li.style.setProperty('--dx', `${dx}px`);
      li.dataset.sens = dx > 0 ? 'droite' : 'gauche';
      if (Math.abs(dx) > SEUIL) li.dataset.pret = '';
      else delete li.dataset.pret;
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => finir(e.currentTarget, true),
    onPointerCancel: (e: PointerEvent<HTMLElement>) => finir(e.currentTarget, false),
    onClickCapture: (e: { preventDefault: () => void; stopPropagation: () => void }) => {
      if (!avaler.current) return;
      avaler.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}
