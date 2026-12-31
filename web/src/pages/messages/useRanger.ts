import { useCallback, useRef, useState, type DragEvent, type PointerEvent } from 'react';
import type { LibelleMail, SectionMail } from '../../messages.js';
import type { Sections } from './useSections.js';

// À la souris, un libellé s'emporte d'une section à l'autre, et une section entre deux autres.
type Tenu = { quoi: 'libelle'; l: LibelleMail } | { quoi: 'section'; id: string };
type Cote = 'dedans' | 'avant' | 'apres';

const TYPE_COLONNE = 'application/x-simatis-colonne';

// null quand rien ne bougerait.
export function ordreApres(
  ids: string[],
  id: string,
  vers: string,
  cote: 'avant' | 'apres',
): string[] | null {
  if (id === vers) return null;
  const sans = ids.filter((x) => x !== id);
  sans.splice(sans.indexOf(vers) + (cote === 'apres' ? 1 : 0), 0, id);
  return sans.every((x, i) => x === ids[i]) ? null : sans;
}

export function useRanger({ liste, deplacer, ordonner }: Sections) {
  const [tenu, setTenu] = useState<Tenu | null>(null);
  const [cible, setCible] = useState<{ id: string; cote: Cote } | null>(null);
  // Au doigt, la colonne défile et tout passe par les menus ; un menu ouvert ne se traîne pas.
  const retenue = useRef(false);
  const lacher = useCallback(() => {
    setTenu(null);
    setCible(null);
  }, []);

  const poignee = (t: Tenu) => ({
    draggable: true,
    onPointerDown: (e: PointerEvent) => {
      retenue.current =
        e.pointerType === 'touch' ||
        (e.target instanceof Element && e.target.closest('.mails-menu') !== null);
    },
    onDragStart: (e: DragEvent) => {
      if (retenue.current) return e.preventDefault();
      // Sans quoi un lien emporte son adresse, qu'un champ de saisie accepterait.
      e.dataTransfer.clearData();
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(TYPE_COLONNE, '');
      // Les sections se replient pendant qu'on en déplace une. Changer la page avant la fin de cet
      // événement ferait abandonner le geste au navigateur.
      setTimeout(() => setTenu(t));
    },
    onDragEnd: () => setTimeout(lacher),
  });

  const ordre = (s: SectionMail, cote: Cote) =>
    tenu?.quoi === 'section' && cote !== 'dedans'
      ? ordreApres(
          liste.map((x) => x.id),
          tenu.id,
          s.id,
          cote,
        )
      : null;
  const coteDe = (e: DragEvent, s: SectionMail): Cote | null => {
    if (tenu?.quoi === 'libelle') return tenu.l.sectionId === s.id ? null : 'dedans';
    const { top, height } = e.currentTarget.getBoundingClientRect();
    const cote = e.clientY < top + height / 2 ? 'avant' : 'apres';
    return ordre(s, cote) && cote;
  };
  const accueil = (s: SectionMail) =>
    tenu
      ? {
          onDragOver: (e: DragEvent) => {
            const cote = coteDe(e, s);
            setCible(cote && { id: s.id, cote });
            if (!cote) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
          },
          onDragLeave: () => setCible(null),
          onDrop: (e: DragEvent) => {
            const cote = coteDe(e, s);
            if (!cote) return;
            e.preventDefault();
            const ids = ordre(s, cote);
            if (tenu.quoi === 'libelle') void deplacer(tenu.l, s);
            else if (ids) void ordonner(ids);
            lacher();
          },
        }
      : {};
  return {
    tenu,
    poignee,
    accueil,
    // Comment montrer que `s` recevrait ce qu'on tient.
    marque: (s: SectionMail) => (cible?.id === s.id ? cible.cote : undefined),
  };
}
