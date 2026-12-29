import { useLayoutEffect, type PointerEvent, type RefObject } from 'react';
import type { EvenementVu } from '../../agenda.js';
import type { AgendaOs, TacheVue } from '../../api.js';
import { heureParis, jourParis } from '../taches/creneaux.js';
import { disposer, type Bloc } from './disposer.js';
import { Couleur, Pave, PaveTache, poser, Ruban, teinter } from './Evenement.js';
import {
  annonceDe,
  auJour,
  enBandeau,
  estAutrui,
  nomDe,
  partDuJour,
  teinteDe,
  type Part,
} from './evenements.js';
import { heureDite, jourDit, JOURNEE, semaineDuJour, type Vue } from './temps.js';
import type { Prise, Visee } from './useGrille.js';

const HEURES = Array.from({ length: 24 }, (_, h) => h);
const OUVERTURE = 8 * 60;
const BANDEAU_MAX = 3;
export const DUREE_TACHE = 30;

type Props = {
  vue: Exclude<Vue, 'mois'>;
  jours: string[];
  // Sur un téléphone, un seul jour et une seule colonne.
  etroit: boolean;
  aujourdhui: string;
  maintenant: Date;
  agendas: AgendaOs[];
  evenements: EvenementVu[];
  taches: TacheVue[];
  pret: boolean;
  ouvert: string | null;
  grille: RefObject<HTMLDivElement | null>;
  visee: Visee | null;
  onPrendre: (ev: PointerEvent, prise: Prise) => void;
  onOuvrir: (e: EvenementVu, depuis: HTMLElement) => void;
  onTache: (t: TacheVue) => void;
  onJour: (jour: string) => void;
  onCreer: (jour: string, de: number, agendaId?: string) => void;
};
type ColonneGrille = { cle: string; jour: string; agenda: AgendaOs | null };

export const partTache = (t: TacheVue): Part | null => {
  if (!t.avecHeure || !t.echeance) return null;
  const [h = 0, m = 0] = heureParis(t.echeance).split(':').map(Number);
  const de = h * 60 + m;
  return { de, a: Math.min(JOURNEE, de + (t.dureeMinutes ?? DUREE_TACHE)) };
};

export function Grille(props: Props) {
  const { vue, jours, etroit, aujourdhui, maintenant, agendas, evenements, taches, pret } = props;
  const { ouvert, grille, visee, onPrendre, onOuvrir, onTache, onJour, onCreer } = props;
  const parId = new Map(agendas.map((a) => [a.id, a]));
  const agendaDe = (e: EvenementVu) => (e.agendaId ? parId.get(e.agendaId) : undefined);
  const autres = vue === 'jour' && !etroit ? agendas.filter((a) => a.affiche && estAutrui(a)) : [];
  const colonnes: ColonneGrille[] = [
    ...jours.map((jour) => ({ cle: jour, jour, agenda: null })),
    ...autres.map((agenda) => ({ cle: agenda.id, jour: jours[0]!, agenda })),
  ];
  const feries = new Map(
    evenements.flatMap((e) =>
      agendaDe(e)?.genre === 'feries' ? [[e.debut, e.titre] as const] : [],
    ),
  );
  const bandeau = evenements.filter((e) => enBandeau(e) && agendaDe(e)?.genre !== 'feries');
  const dansColonne = (e: EvenementVu, { agenda }: ColonneGrille) =>
    agenda
      ? e.agendaId === agenda.id || e.aussi.includes(agenda.id)
      : autres.length === 0 || !estAutrui(agendaDe(e));

  // Un week-end vide laisse sa place aux autres jours.
  const estVide = (jour: string) =>
    !evenements.some((e) => auJour(e, jour) && !feries.has(jour)) &&
    !taches.some((t) => t.avecHeure && t.echeance && jourParis(t.echeance) === jour) &&
    visee?.jour !== jour;
  const largeur = ({ jour, agenda }: ColonneGrille, i: number) => {
    if (autres.length > 0) return agenda ? 'minmax(0, 1fr)' : 'minmax(0, 1.6fr)';
    return vue === 'semaine' && i > 4 && estVide(jour) ? 'minmax(0, 0.5fr)' : 'minmax(0, 1fr)';
  };
  const modele = { gridTemplateColumns: `52px ${colonnes.map(largeur).join(' ')}` };

  const present = (() => {
    const [h = 0, m = 0] = heureParis(maintenant.toISOString()).split(':').map(Number);
    return h * 60 + m;
  })();
  // À l'ouverture : la journée de travail, ou plus tôt s'il y a quelque chose, avec l'heure qu'il est.
  const periode = jours.join();
  useLayoutEffect(() => {
    const g = grille.current;
    if (!g || !pret) return;
    const debuts = jours.flatMap((j) =>
      evenements.flatMap((e) => (enBandeau(e) ? [] : (partDuJour(e, j)?.de ?? []))),
    );
    const haut = Math.min(OUVERTURE, ...debuts) - 12;
    const ici = jours.includes(aujourdhui) ? present - g.clientHeight * 0.6 : 0;
    g.scrollTop = Math.max(0, haut, ici);
    // Seulement quand on change de période : une relecture ne fait pas sauter la grille.
  }, [vue, pret, grille]);

  const colonne = (c: ColonneGrille, i: number) => {
    const { jour } = c;
    const vus = new Map<string, { e: EvenementVu; part: Part }>();
    const aFaire = new Map<string, { t: TacheVue; part: Part }>();
    const blocs: Bloc[] = [];
    for (const e of evenements) {
      if (enBandeau(e) || !dansColonne(e, c)) continue;
      const part =
        visee?.id === e.id ? (visee.jour === jour && visee) || null : partDuJour(e, jour);
      if (!part) continue;
      vus.set(e.id, { e, part });
      const ruban = !c.agenda && estAutrui(agendaDe(e));
      blocs.push({
        id: e.id,
        de: part.de,
        a: part.a,
        genre: ruban ? 'ruban' : e.reserve ? 'creneau' : 'pave',
      });
    }
    if (!c.agenda)
      for (const t of taches) {
        const vise = visee?.id === t.id;
        const part = vise ? visee : partTache(t);
        if (!part || (vise ? visee.jour : t.echeance && jourParis(t.echeance)) !== jour) continue;
        aFaire.set(t.id, { t, part });
        blocs.push({ id: t.id, de: part.de, a: part.a, genre: 'pave' });
      }
    const places = disposer(blocs);
    const trace = visee?.id === null && visee.jour === jour && !c.agenda ? visee : null;
    const [x, y] = [new Date(`${jour}T12:00:00Z`).getUTCDay(), feries.has(jour)];
    const classes = [
      'agenda-col',
      jour === aujourdhui && 'actuel',
      (x === 0 || x === 6) && 'we',
      y && 'ferie',
    ];
    return (
      <div
        key={c.cle}
        className={classes.filter(Boolean).join(' ')}
        role="group"
        aria-label={c.agenda ? c.agenda.nom : jourDit(jour)}
        data-jour={jour}
        onPointerDown={(ev) => {
          if (ev.target === ev.currentTarget && (!c.agenda || c.agenda.droits === 'modification'))
            onPrendre(ev, { genre: 'tracer', jour, agendaId: c.agenda?.id });
        }}
        onClick={(ev) => {
          if (ev.target !== ev.currentTarget) return;
          if (c.agenda && c.agenda.droits !== 'modification') return;
          const minute = ev.clientY - ev.currentTarget.getBoundingClientRect().top;
          onCreer(jour, Math.min(23 * 60, Math.floor(minute / 30) * 30), c.agenda?.id);
        }}
      >
        {[...vus.values()].map(({ e, part }) => {
          const place = places.get(e.id)!;
          const commun = { e, agenda: agendaDe(e), place, ouvert: ouvert === e.id, onOuvrir };
          if (!c.agenda && estAutrui(agendaDe(e))) return <Ruban key={e.id} {...commun} />;
          return (
            <Pave
              key={e.id}
              {...commun}
              passe={Date.parse(e.fin) < maintenant.getTime()}
              bouge={visee?.id === e.id}
              onPrendre={
                e.modifiable
                  ? (ev, genre) => onPrendre(ev, { genre, id: e.id, jour, ...part })
                  : undefined
              }
            />
          );
        })}
        {[...aFaire.values()].map(({ t, part }) => (
          <PaveTache
            key={t.id}
            t={t}
            jour={jour}
            part={part}
            place={places.get(t.id)!}
            bouge={visee?.id === t.id}
            onOuvrir={onTache}
            onPrendre={(ev, genre) => onPrendre(ev, { genre, id: t.id, jour, ...part })}
          />
        ))}
        {trace && (
          <div
            className="agenda-pave trace"
            style={poser({ ...trace, colonne: 0, colonnes: 1, rubans: 0 })}
          >
            <b>Nouveau rendez-vous</b>
            <span>
              {heureDite(trace.de)} – {heureDite(trace.a)}
            </span>
          </div>
        )}
        {jour === aujourdhui && (
          <div className={`agenda-maintenant${i > 0 ? ' suite' : ''}`} style={{ top: present }} />
        )}
      </div>
    );
  };

  const chips = (c: ColonneGrille) => {
    const siens = bandeau.filter((e) => auJour(e, c.jour) && dansColonne(e, c));
    return (
      <>
        {siens.slice(0, BANDEAU_MAX).map((e) => (
          <button
            key={e.id}
            type="button"
            className="agenda-chip"
            style={teinter(teinteDe(e, agendaDe(e)))}
            aria-label={annonceDe(e, agendaDe(e)?.nom)}
            aria-haspopup="dialog"
            aria-expanded={ouvert === e.id}
            title={nomDe(e)}
            onClick={(ev) => onOuvrir(e, ev.currentTarget)}
          >
            <Couleur e={e} />
            {nomDe(e)}
          </button>
        ))}
        {siens.length > BANDEAU_MAX && (
          <button type="button" className="agenda-encore" onClick={() => onJour(c.jour)}>
            {siens.length - BANDEAU_MAX} de plus
          </button>
        )}
      </>
    );
  };
  const entete = (c: ColonneGrille) => {
    const { jour, agenda } = c;
    const nom = agenda ? agenda.nom : 'Mes agendas';
    return (
      <div key={c.cle} className="agenda-jour-c">
        {vue === 'semaine' ? (
          <button
            type="button"
            className={`agenda-jour${jour === aujourdhui ? ' actuel' : ''}`}
            aria-label={`Voir ${jourDit(jour)}${feries.has(jour) ? `, ${feries.get(jour)}` : ''}`}
            aria-current={jour === aujourdhui ? 'date' : undefined}
            onClick={() => onJour(jour)}
          >
            <span>{semaineDuJour(jour)}</span>
            <b>{Number(jour.slice(8))}</b>
            {feries.has(jour) && <em title={feries.get(jour)}>{feries.get(jour)}</em>}
          </button>
        ) : (
          autres.length > 0 && (
            <p className="agenda-de">
              {agenda && (
                <i className="agenda-client" style={{ background: teinteAgendaDe(agenda) }} />
              )}
              <span>{nom}</span>
            </p>
          )
        )}
        {vue === 'jour' && !agenda && feries.has(jour) && (
          <p className="agenda-ferie">{feries.get(jour)}</p>
        )}
        {chips(c)}
      </div>
    );
  };
  const tete =
    vue === 'semaine' || autres.length > 0 || bandeau.length > 0 || feries.has(jours[0]!);

  return (
    <div
      ref={grille}
      className={`agenda-grille ${vue}`}
      role="region"
      aria-label={`Rendez-vous, ${vue === 'jour' ? jourDit(jours[0]!) : `semaine du ${jourDit(jours[0]!)}`}`}
      aria-busy={!pret}
      tabIndex={0}
      data-periode={periode}
    >
      {tete && (
        <div className="agenda-tete" style={modele}>
          <span />
          {colonnes.map(entete)}
        </div>
      )}
      <div className="agenda-corps" style={modele}>
        <div className="agenda-heures" aria-hidden="true">
          {HEURES.map((h) => (
            <span key={h} style={{ top: h * 60 }}>
              {h > 0 && heureDite(h * 60)}
            </span>
          ))}
        </div>
        {colonnes.map(colonne)}
      </div>
    </div>
  );
}

const teinteAgendaDe = (a: AgendaOs) => teinteDe({ lienVisio: null } as EvenementVu, a);
