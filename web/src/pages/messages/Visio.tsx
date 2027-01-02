import { useEffect, useImperativeHandle, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { useInviter } from '../agenda/useInviter.js';
import type { Marque } from './boites.js';
import { DeBoite, teinte } from './DeBoite.js';

export type Inviter = ReturnType<typeof useInviter>['inviter'];

// Les invitations d'une boîte. Chacune a les siennes : « Annuler » et « La reprendre » reviennent
// dans l'agenda d'où le mail partait, même quand on en lit déjà un d'une autre boîte.
export function Visio({
  slug,
  marque,
  ici,
  zone,
  poignee,
  onFait,
  onEnCours,
}: {
  slug: string;
  // À qui elle est, quand plusieurs se lisent au même endroit.
  marque: Marque | undefined;
  ici: string | undefined;
  // Où s'affichent ses annonces, avec celles de l'écran.
  zone: HTMLElement | null;
  // Pour la boîte du mail ouvert.
  poignee: Ref<Inviter> | undefined;
  onFait: () => void;
  onEnCours: (oui: boolean) => void;
}) {
  const { inviter, enCours, annonces, fenetre } = useInviter(
    slug,
    onFait,
    ici,
    marque && (
      <p className="mails-pour" style={teinte(marque)}>
        Vous invitez pour <DeBoite marque={marque} />
      </p>
    ),
  );
  useImperativeHandle(poignee, () => inviter);
  useEffect(() => onEnCours(enCours), [enCours, onEnCours]);
  return (
    <>
      {fenetre}
      {zone && createPortal(annonces, zone)}
    </>
  );
}
