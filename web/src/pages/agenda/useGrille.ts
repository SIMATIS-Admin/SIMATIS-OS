import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { JOURNEE } from './temps.js';

const PAS = 15;
// En dessous, c'est un clic.
const SEUIL = 4;
const BORD = 36;

export type Prise =
  | { genre: 'tracer'; jour: string; agendaId?: string | undefined }
  | { genre: 'deplacer' | 'etirer'; id: string; jour: string; de: number; a: number }
  // Une tâche venue d'à côté.
  | { genre: 'poser'; id: string; duree: number };
// Là où le geste poserait le rendez-vous.
export type Visee = { id: string | null; jour: string; de: number; a: number };
type Point = { jour: string; minute: number };

const auPas = (m: number, sens: 'floor' | 'round' | 'ceil' = 'round') => Math[sens](m / PAS) * PAS;
const borner = (m: number, min: number, max: number) => Math.min(Math.max(m, min), max);

export function viser(prise: Prise, depart: Point | null, ici: Point): Visee {
  if (prise.genre === 'tracer') {
    const [haut, bas] = [depart!.minute, ici.minute].sort((x, y) => x - y) as [number, number];
    const de = auPas(haut, 'floor');
    return { id: null, jour: prise.jour, de, a: Math.max(de + PAS, auPas(bas, 'ceil')) };
  }
  if (prise.genre === 'poser') {
    const de = borner(auPas(ici.minute, 'floor'), 0, JOURNEE - PAS);
    return { id: prise.id, jour: ici.jour, de, a: Math.min(JOURNEE, de + prise.duree) };
  }
  if (prise.genre === 'etirer') {
    const a = borner(auPas(ici.minute), prise.de + PAS, JOURNEE);
    return { id: prise.id, jour: prise.jour, de: prise.de, a };
  }
  const de = borner(auPas(prise.de + ici.minute - depart!.minute), 0, JOURNEE - PAS);
  return { id: prise.id, jour: ici.jour, de, a: Math.min(JOURNEE, de + prise.a - prise.de) };
}

// Le lâcher qui termine un geste n'est pas un clic sur ce qui se trouve dessous.
function avalerLeClic() {
  const avaler = (clic: Event) => {
    clic.preventDefault();
    clic.stopPropagation();
  };
  window.addEventListener('click', avaler, { capture: true, once: true });
  window.setTimeout(() => window.removeEventListener('click', avaler, true), 0);
}

// Tracer, déplacer, étirer à la souris. Au doigt, la grille défile : tout se fait par la fiche.
export function useGrille(
  grille: RefObject<HTMLElement | null>,
  onFini: (prise: Prise, visee: Visee) => void,
) {
  const [visee, setVisee] = useState<Visee | null>(null);
  const fini = useRef(onFini);
  fini.current = onFini;
  const arreter = useRef<(() => void) | null>(null);
  useEffect(() => () => arreter.current?.(), []);

  const prendre = useCallback(
    (ev: PointerEvent, prise: Prise) => {
      if (ev.button !== 0 || ev.pointerType === 'touch') return;
      ev.stopPropagation();
      arreter.current?.();
      const [x, y] = [ev.clientX, ev.clientY];
      const pointer = (cx: number, cy: number): Point | null => {
        const colonnes = [...(grille.current?.querySelectorAll<HTMLElement>('[data-jour]') ?? [])];
        for (const c of colonnes) {
          const r = c.getBoundingClientRect();
          if (cx >= r.left && cx < r.right)
            return { jour: c.dataset.jour!, minute: borner(cy - r.top, 0, JOURNEE) };
        }
        return null;
      };
      const depart = pointer(x, y);
      if (!depart && prise.genre !== 'poser') return;
      let derniere: Visee | null = null;
      let parti = false;

      const bouger = (e: globalThis.PointerEvent) => {
        if (!parti && Math.hypot(e.clientX - x, e.clientY - y) < SEUIL) return;
        parti = true;
        e.preventDefault();
        const cadre = grille.current?.getBoundingClientRect();
        if (cadre && grille.current) {
          if (e.clientY > cadre.bottom - BORD) grille.current.scrollTop += PAS;
          else if (e.clientY < cadre.top + BORD * 2) grille.current.scrollTop -= PAS;
        }
        const dedans = !cadre || (e.clientX >= cadre.left && e.clientY >= cadre.top);
        const ici = dedans ? pointer(e.clientX, e.clientY) : null;
        if (ici) derniere = viser(prise, depart, ici);
        // Sortie de la grille, une tâche retourne à sa place.
        else if (prise.genre === 'poser') derniere = null;
        setVisee(derniere);
      };
      const clore = () => {
        window.removeEventListener('pointermove', bouger);
        window.removeEventListener('pointerup', lacher);
        window.removeEventListener('pointercancel', renoncer);
        window.removeEventListener('keydown', echap, true);
        arreter.current = null;
        setVisee(null);
      };
      const lacher = () => {
        const v = derniere;
        clore();
        if (!parti) return;
        avalerLeClic();
        if (v) fini.current(prise, v);
      };
      const renoncer = () => clore();
      const echap = (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        clore();
        if (!parti) return;
        // La souris est encore enfoncée : c'est son lâcher qui ne doit rien ouvrir.
        const oublier = () => window.removeEventListener('pointerup', avalerLeClic, true);
        window.addEventListener('pointerup', avalerLeClic, { capture: true, once: true });
        window.addEventListener('pointerdown', oublier, { capture: true, once: true });
      };
      window.addEventListener('pointermove', bouger);
      window.addEventListener('pointerup', lacher);
      window.addEventListener('pointercancel', renoncer);
      window.addEventListener('keydown', echap, true);
      arreter.current = clore;
    },
    [grille],
  );
  return { visee, prendre };
}
