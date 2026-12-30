import type { CSSProperties, PointerEvent } from 'react';
import type { EvenementVu } from '../../agenda.js';
import type { AgendaOs, TacheVue } from '../../api.js';
import { Icon } from '../../icons.js';
import { teinteLibelle } from '../messages/textes.js';
import type { Place } from './disposer.js';
import { annonceDe, plage, teinteDe, type Part } from './evenements.js';
import { heureDite, jourDit } from './temps.js';

const RUBAN = 26;
export const teinter = (c: string) => ({ ['--c' as string]: c }) as CSSProperties;
export const poser = ({ de, a, colonne, colonnes, rubans }: Place): CSSProperties => {
  const libre = `(100% - ${rubans * RUBAN}px)`;
  return {
    top: de + 1,
    height: a - de - 3,
    left: `calc(${libre} * ${colonne / colonnes} + 2px)`,
    width: `calc(${libre} / ${colonnes} - 4px)`,
  };
};
const COURT = 30;
// Le nom prend souvent deux lignes : en dessous, le lieu serait coupé.
const AVEC_LIEU = 75;

type Props = {
  e: EvenementVu;
  agenda: AgendaOs | undefined;
  place: Place;
  passe: boolean;
  ouvert: boolean;
  bouge: boolean;
  onOuvrir: (e: EvenementVu, depuis: HTMLElement) => void;
  // Absent quand il ne se déplace pas.
  onPrendre?: ((ev: PointerEvent, genre: 'deplacer' | 'etirer') => void) | undefined;
};

export const Couleur = ({ e }: { e: EvenementVu }) =>
  e.client ? (
    <i className="agenda-client" style={{ background: teinteLibelle(e.client.fond) }} />
  ) : null;

export function Pave({ e, agenda, place, passe, ouvert, bouge, onOuvrir, onPrendre }: Props) {
  const classes = [
    'agenda-pave',
    e.reserve && 'creneau',
    e.maReponse === 'attente' && 'attend',
    place.a - place.de <= COURT && 'court',
    passe && 'passe',
    ouvert && 'on',
    bouge && 'bouge',
  ];
  return (
    <button
      type="button"
      className={classes.filter(Boolean).join(' ')}
      style={{ ...poser(place), ...teinter(teinteDe(e, agenda)) }}
      aria-label={annonceDe(e, agenda && !agenda.principal ? agenda.nom : undefined)}
      aria-haspopup="dialog"
      aria-expanded={ouvert}
      data-evenement={e.id}
      onPointerDown={onPrendre && ((ev) => onPrendre(ev, 'deplacer'))}
      onClick={(ev) => onOuvrir(e, ev.currentTarget)}
    >
      <b>
        <Couleur e={e} />
        {e.statut === 'a_trier' && <Icon name="alerte" />}
        {e.titre}
      </b>
      <span>
        {e.lienVisio && <Icon name="camera" />}
        {plage(e)}
      </span>
      {e.lieu && place.a - place.de >= AVEC_LIEU && <span>{e.lieu}</span>}
      {onPrendre && (
        <i className="agenda-poignee" onPointerDown={(ev) => onPrendre(ev, 'etirer')} />
      )}
    </button>
  );
}

export function Ruban({
  e,
  agenda,
  place,
  ouvert,
  onOuvrir,
}: Pick<Props, 'e' | 'agenda' | 'place' | 'ouvert' | 'onOuvrir'>) {
  return (
    <button
      type="button"
      className={`agenda-ruban${ouvert ? ' on' : ''}`}
      style={{
        top: place.de + 1,
        height: place.a - place.de - 3,
        right: place.colonne * RUBAN + 1,
        ...teinter(teinteDe(e, agenda)),
      }}
      title={`${agenda?.nom ?? ''} : ${e.titre}, ${plage(e)}`}
      aria-label={annonceDe(e, agenda?.nom)}
      aria-haspopup="dialog"
      aria-expanded={ouvert}
      data-evenement={e.id}
      onClick={(ev) => onOuvrir(e, ev.currentTarget)}
    >
      {agenda?.nom.trim().charAt(0).toUpperCase()}
    </button>
  );
}

export function PaveTache({
  t,
  jour,
  part,
  place,
  bouge,
  onOuvrir,
  onPrendre,
}: {
  t: TacheVue;
  jour: string;
  part: Part;
  place: Place;
  bouge: boolean;
  onOuvrir: (t: TacheVue) => void;
  onPrendre: (ev: PointerEvent, genre: 'deplacer' | 'etirer') => void;
}) {
  const plage = `${heureDite(part.de)} – ${heureDite(part.a)}`;
  return (
    <button
      type="button"
      className={`agenda-pave tache${place.a - place.de <= COURT ? ' court' : ''}${t.fait ? ' passe' : ''}${bouge ? ' bouge' : ''}`}
      style={poser(place)}
      aria-label={`Tâche${t.fait ? ' faite' : ''} : ${t.titre}, ${jourDit(jour)}, ${plage}`}
      onPointerDown={(ev) => onPrendre(ev, 'deplacer')}
      onClick={() => onOuvrir(t)}
    >
      <b>
        <Icon name="check" />
        {t.titre}
      </b>
      <span>{plage}</span>
      <i className="agenda-poignee" onPointerDown={(ev) => onPrendre(ev, 'etirer')} />
    </button>
  );
}
