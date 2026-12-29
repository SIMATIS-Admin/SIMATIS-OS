import type { EvenementVu } from '../../agenda.js';
import type { AgendaOs, TacheVue } from '../../api.js';
import { Icon } from '../../icons.js';
import { jourParis } from '../taches/creneaux.js';
import { Couleur, teinter } from './Evenement.js';
import { annonceDe, auJour, enBandeau, estAutrui, heureDe, nomDe, teinteDe } from './evenements.js';
import { heureDite, jourDit, minutesDe, moisDit } from './temps.js';

const SEMAINE = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const MONTRES = 3;
// Au-delà, la dernière ligne dit combien il en reste.
const visibles = <T,>(tous: T[]) => tous.slice(0, tous.length > MONTRES ? MONTRES - 1 : MONTRES);

type Props = {
  jour: string;
  jours: string[];
  etroit: boolean;
  aujourdhui: string;
  maintenant: Date;
  agendas: AgendaOs[];
  evenements: EvenementVu[];
  taches: TacheVue[];
  pret: boolean;
  ouvert: string | null;
  onOuvrir: (e: EvenementVu, depuis: HTMLElement) => void;
  onTache: (t: TacheVue) => void;
  // Ouvre la journée ; sur un téléphone, montre d'abord ses rendez-vous sous le mois.
  onJour: (jour: string) => void;
  onChoisir: (jour: string) => void;
  onCreer: (jour: string, de: number) => void;
};
type Element = { cle: string; heure: number; e?: EvenementVu; t?: TacheVue };

export function Mois(p: Props) {
  const parId = new Map(p.agendas.map((a) => [a.id, a]));
  const agendaDe = (e: EvenementVu) => (e.agendaId ? parId.get(e.agendaId) : undefined);
  const estFerie = (e: EvenementVu) => agendaDe(e)?.genre === 'feries';
  const autrui = ({ e }: Element) => e !== undefined && estAutrui(agendaDe(e));
  const duJour = (jour: string): Element[] =>
    [
      ...p.evenements
        .filter((e) => !estFerie(e) && auJour(e, jour))
        .map((e) => ({
          cle: e.id,
          e,
          heure: enBandeau(e) || jourParis(e.debut) !== jour ? -1 : minutesDe(e.debut),
        })),
      ...p.taches
        .filter((t) => t.avecHeure && t.echeance && jourParis(t.echeance) === jour)
        .map((t) => ({ cle: t.id, t, heure: minutesDe(t.echeance!) })),
      // Ce qui dure plus d'un jour d'abord, et l'agenda des autres après celui de Marc.
    ].sort((x, y) => Number(autrui(x)) - Number(autrui(y)) || x.heure - y.heure);
  const ferie = (jour: string) => p.evenements.find((e) => estFerie(e) && auJour(e, jour))?.titre;

  const element = ({ cle, e, t, heure }: Element, liste = false) => {
    if (t)
      return (
        <button
          key={cle}
          type="button"
          className={`agenda-mois-e tache${t.fait ? ' passe' : ''}`}
          aria-label={`Tâche${t.fait ? ' faite' : ''} : ${t.titre}, ${heureDite(heure)}`}
          onClick={() => p.onTache(t)}
        >
          <time>{heureDite(heure)}</time>
          <Icon name="check" />
          <b>{t.titre}</b>
        </button>
      );
    const a = agendaDe(e!);
    const passe = !e!.journee && Date.parse(e!.fin) < p.maintenant.getTime();
    return (
      <button
        key={cle}
        type="button"
        className={`agenda-mois-e${e!.reserve ? ' creneau' : ''}${e!.maReponse === 'attente' ? ' attend' : ''}${passe ? ' passe' : ''}`}
        style={teinter(teinteDe(e!, a))}
        aria-label={annonceDe(e!, a && !a.principal ? a.nom : undefined)}
        aria-haspopup="dialog"
        aria-expanded={p.ouvert === cle}
        title={liste ? undefined : nomDe(e!)}
        onClick={(ev) => p.onOuvrir(e!, ev.currentTarget)}
      >
        {heure >= 0 ? <time>{heureDe(e!)}</time> : liste && <time>Journée</time>}
        <Couleur e={e!} />
        <b>{nomDe(e!)}</b>
      </button>
    );
  };

  const choisi = duJour(p.jour);
  return (
    <div
      className="agenda-mois"
      role="region"
      aria-label={`Rendez-vous, ${moisDit(p.jour)}`}
      aria-busy={!p.pret}
      tabIndex={0}
    >
      <div className="agenda-mois-t" aria-hidden="true">
        {SEMAINE.map((s) => (
          <span key={s}>{s.slice(0, 3)}</span>
        ))}
      </div>
      <div className="agenda-mois-g">
        {p.jours.map((jour) => {
          const tous = duJour(jour);
          const fete = ferie(jour);
          const classes = [
            'agenda-mois-j',
            jour.slice(0, 7) !== p.jour.slice(0, 7) && 'dehors',
            jour === p.aujourdhui && 'actuel',
            fete && 'ferie',
            p.etroit && jour === p.jour && 'choisi',
          ];
          const combien = `${tous.length} rendez-vous`;
          return (
            <div
              key={jour}
              className={classes.filter(Boolean).join(' ')}
              role="group"
              aria-label={jourDit(jour)}
              onClick={(ev) => {
                if (ev.target === ev.currentTarget) p.onCreer(jour, 9 * 60);
              }}
            >
              <button
                type="button"
                className="agenda-mois-n"
                aria-label={`${p.etroit ? '' : 'Voir '}${jourDit(jour)}${fete ? `, ${fete}` : ''}${p.etroit && tous.length > 0 ? `, ${combien}` : ''}`}
                aria-current={jour === p.aujourdhui ? 'date' : undefined}
                aria-pressed={p.etroit ? jour === p.jour : undefined}
                onClick={() => (p.etroit ? p.onChoisir(jour) : p.onJour(jour))}
              >
                {Number(jour.slice(8))}
              </button>
              {p.etroit ? (
                <span className="agenda-points" aria-hidden="true">
                  {tous.slice(0, 3).map(({ cle, e }) => (
                    <i key={cle} style={e && teinter(teinteDe(e, agendaDe(e)))} />
                  ))}
                </span>
              ) : (
                <>
                  {fete && <em>{fete}</em>}
                  {visibles(tous).map((x) => element(x))}
                  {tous.length > MONTRES && (
                    <button type="button" className="agenda-encore" onClick={() => p.onJour(jour)}>
                      {tous.length - visibles(tous).length} de plus
                    </button>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
      {p.etroit && (
        <section className="agenda-mois-l" aria-label={jourDit(p.jour)}>
          <h3>{jourDit(p.jour)}</h3>
          {ferie(p.jour) && <em>{ferie(p.jour)}</em>}
          {choisi.length > 0 ? choisi.map((x) => element(x, true)) : <p>Rien ce jour-là.</p>}
          <button type="button" className="btn" onClick={() => p.onJour(p.jour)}>
            Voir la journée
          </button>
        </section>
      )}
    </div>
  );
}
