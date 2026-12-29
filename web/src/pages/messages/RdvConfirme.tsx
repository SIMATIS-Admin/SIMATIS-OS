import { Icon } from '../../icons.js';
import type { RdvConfirme as Confirme } from '../../messages.js';
import { heureDite, jourDit, minutesDe } from '../agenda/temps.js';
import { jourParis } from '../taches/creneaux.js';

const quand = (iso: string) => `${jourDit(jourParis(iso))} à ${heureDite(minutesDe(iso))}`;
const LIEN = {
  envoye: 'Le lien est parti dans cette conversation.',
  part: 'Le lien part dans cette conversation.',
  non: 'Le lien n’a pas été envoyé dans cette conversation.',
};

// Un client a donné son heure : ce qu'elle gêne, et la visio à créer ou déjà créée.
export function RdvConfirme({
  slug,
  c,
  occupe,
  onCreer,
}: {
  slug: string;
  c: Confirme;
  occupe: boolean;
  onCreer: () => void;
}) {
  const { cree } = c;
  const etat = c.pris
    ? ` Attention, vous avez déjà « ${c.pris} ».`
    : c.libre
      ? ' Vous êtes libre.'
      : '';
  return (
    <div className="mails-confirme" role="group" aria-label="Rendez-vous confirmé">
      <Icon name={cree ? 'cal' : 'camera'} />
      {cree ? (
        <p>
          <b>
            {cree.visio ? 'Visio créée' : 'Rendez-vous dans l’agenda'} : {quand(cree.debut)}.
          </b>
          {cree.visio && ` ${LIEN[cree.lien]}`}
        </p>
      ) : (
        <p>
          <b>
            {c.qui} confirme {quand(c.debut)}.
          </b>
          {etat} L’invitation contient le lien et lui sert de réponse.
        </p>
      )}
      {cree ? (
        <a className="btn" href={`#/${slug}/agenda/ouvrir/jour-${jourParis(cree.debut)}`}>
          Voir dans l’agenda
        </a>
      ) : (
        <button type="button" className="btn primary" aria-disabled={occupe} onClick={onCreer}>
          {occupe ? 'Ouverture…' : 'Créer la visio'}
        </button>
      )}
    </div>
  );
}
