import { useRef, type DragEvent, type PointerEvent } from 'react';
import type { GesteMail, LigneMail } from '../../messages.js';
import { objetDe, pluriel } from './textes.js';

// À la souris, des mails s'emportent de la liste vers un dossier de la colonne.
export type Glisse = {
  lignes: LigneMail[];
  // `vers` : le nom du dossier, pour l'annonce.
  deposer: (geste: GesteMail, vers: string) => void;
};

// Un type à soi : lâchés ailleurs, dans un champ ou une autre fenêtre, ils ne font rien.
const TYPE_MAILS = 'application/x-simatis-mails';

// Sous le curseur, une étiquette plutôt que la ligne entière, qui cacherait la colonne.
function montrer(transfert: DataTransfer, lignes: LigneMail[]) {
  const image = document.createElement('div');
  image.className = 'mails-emportes';
  image.textContent =
    lignes.length === 1
      ? objetDe(lignes[0]!)
      : pluriel(lignes.length, 'conversation', 'conversations');
  document.body.append(image);
  transfert.setDragImage(image, -12, -8);
  // Le navigateur en prend une copie dès la fin de l'événement.
  setTimeout(() => image.remove());
}

// `emporter` : null sur une boîte qui ne se classe pas d'ici.
export function useEmporter(emporter: (() => LigneMail[]) | null, lacher: () => void) {
  // Au doigt, la ligne se glisse déjà de côté ; un bouton ou un menu garde ses propres gestes.
  const retenue = useRef(false);
  return {
    noter: (e: PointerEvent) => {
      retenue.current =
        e.pointerType === 'touch' ||
        (e.target instanceof Element && e.target.closest('input, button, .mails-menu') !== null);
    },
    poignee: emporter
      ? {
          draggable: true,
          onDragStart: (e: DragEvent) => {
            if (retenue.current) return e.preventDefault();
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData(TYPE_MAILS, '');
            montrer(e.dataTransfer, emporter());
          },
          onDragEnd: lacher,
        }
      : {},
  };
}
