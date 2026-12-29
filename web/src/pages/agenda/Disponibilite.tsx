import { useMemo } from 'react';
import { fetchPeriode, type EvenementVu } from '../../agenda.js';
import { fetchTaches, type AgendaOs, type TacheVue } from '../../api.js';
import { jourParis } from '../taches/creneaux.js';
import { estAutrui } from './evenements.js';
import {
  chevauche,
  creneauxLibres,
  douteSur,
  heuresDe,
  occupations,
  unAgendaCache,
  type Occupation,
} from './libre.js';
import type { Saisie } from './saisie.js';
import { heureDite, instantDe, jourDit, minutesDe } from './temps.js';
import { useRelu } from './useRelu.js';

const [FRISE_DE, FRISE_A] = [8 * 60, 20 * 60];
const place = (de: number, a: number) => {
  const [x, y] = [Math.max(de, FRISE_DE), Math.min(a, FRISE_A)];
  if (y <= x) return { display: 'none' };
  const large = FRISE_A - FRISE_DE;
  return { left: `${((x - FRISE_DE) / large) * 100}%`, width: `${((y - x) / large) * 100}%` };
};
const quoi = (gene: Occupation[]) => {
  const reste = gene.length - 1;
  const suite = reste > 0 ? `, et ${reste} autre${reste > 1 ? 's' : ''}` : '';
  return `${gene[0]!.nom}, ${heuresDe(gene[0]!)}${suite}`;
};

// Ce que l'OS sait d'une journée. Tâches nulles : elles n'ont pas pu être lues.
export type Journee = {
  evenements: EvenementVu[];
  taches: TacheVue[] | null;
  // Pourquoi l'OS ne peut pas affirmer qu'une heure est libre.
  doute: string | null;
};
type Props = {
  slug: string;
  saisie: Pick<Saisie, 'jour' | 'de' | 'duree'>;
  agendas: AgendaOs[];
  // L'agenda où ira le rendez-vous.
  choisi: AgendaOs | undefined;
  // Ce qui est déjà lu ; au-delà, le jour choisi se lit ici.
  jours: string[];
  lue: Journee;
  visible: (t: TacheVue) => boolean;
  maintenant: Date;
  // Le rendez-vous qu'on modifie ne se gêne pas lui-même.
  sauf: string | null;
  onHeure: (de: number) => void;
};

export function Disponibilite(p: Props) {
  const { slug, agendas, choisi, visible, sauf } = p;
  const { jour, de, duree } = p.saisie;
  const autre = estAutrui(choisi) ? choisi : undefined;
  const connue = p.jours.includes(jour);
  const { lu, echec } = useRelu(
    jour,
    async (): Promise<Journee> => {
      const [agenda, siennes] = await Promise.allSettled([
        fetchPeriode(slug, jour, jour),
        fetchTaches(slug, jour, jour),
      ]);
      if (agenda.status === 'rejected') throw agenda.reason;
      const t = siennes.status === 'fulfilled' ? siennes.value : null;
      return {
        evenements: agenda.value.evenements,
        taches: t && [...t.taches, ...t.enRetard].filter(visible),
        doute: douteSur(agenda.value),
      };
    },
    !connue && jour !== '',
  );
  const { evenements = null, taches = null, doute = null } = (connue ? p.lue : lu) ?? {};
  // Marc va dans une salle : il doit être libre, elle aussi. L'agenda d'un collègue se suffit.
  const salle = autre?.genre === 'salle';
  const { siennes, lautre, occupees } = useMemo(() => {
    if (!evenements) return { siennes: [], lautre: [], occupees: null };
    const siennes = autre && !salle ? [] : occupations(jour, evenements, agendas, taches ?? []);
    const lautre = autre ? occupations(jour, evenements, agendas, [], autre) : [];
    const parId = new Map([...siennes, ...lautre].map((o) => [o.id, o]));
    return { siennes, lautre, occupees: [...parId.values()].sort((x, y) => x.de - y.de) };
  }, [evenements, taches, agendas, jour, autre, salle]);

  const instant = p.maintenant.toISOString();
  const gene = occupees ? chevauche(occupees, de, de + duree, sauf).length > 0 : false;
  const passe = jour !== '' && instantDe(jour, de) < instant;
  const libres = creneauxLibres(occupees ?? [], duree, {
    n: 4,
    sauf,
    depuis: jour === jourParis(instant) ? minutesDe(instant) : 0,
  })
    .filter((h) => h !== de)
    .slice(0, 3);

  const dispo = (): string | null => {
    if (jour === '') return null;
    if (!occupees) return echec ? 'La journée n’a pas pu être relue.' : 'Lecture de la journée…';
    const quand = `${jourDit(jour)} à ${heureDite(de)}`;
    const [moi, lui] = [siennes, lautre].map((l) => chevauche(l, de, de + duree, sauf));
    const reserve = unAgendaCache(agendas) ? ', d’après les agendas affichés' : '';
    const oubli = taches ? '' : ' Vos tâches n’ont pas pu être lues.';
    if (!autre) {
      if (moi!.length > 0) return `En même temps que ${quoi(moi!)}.`;
      return doute ?? `Vous êtes libre ${quand}${reserve}.${oubli}`;
    }
    if (doute && lui!.length === 0) return doute;
    const phrase =
      lui!.length > 0
        ? `${autre.nom} est déjà pris : ${quoi(lui!)}.`
        : autre.affiche
          ? `${autre.nom} est libre ${quand}.`
          : `${autre.nom} n’est pas affiché : l’OS ne sait pas s’il est libre.`;
    if (!salle) return phrase;
    return moi!.length > 0
      ? `${phrase} Vous avez ${quoi(moi!)}.`
      : `${phrase} Vous êtes libre${reserve}.${oubli}`;
  };

  return (
    <div className="agenda-dispo">
      <div className="agenda-frise" aria-hidden="true">
        {occupees?.map((o) => o.id !== sauf && <i key={o.id} style={place(o.de, o.a)} />)}
        <b className={gene ? 'gene' : undefined} style={place(de, de + duree)} />
        {[8, 10, 12, 14, 16, 18, 20].map((h) => (
          <span key={h} style={{ left: `${((h * 60 - FRISE_DE) / (FRISE_A - FRISE_DE)) * 100}%` }}>
            {h}
          </span>
        ))}
      </div>
      <p role="status" className={gene ? 'gene' : undefined}>
        {dispo()}
        {passe && ' Cette heure est passée.'}
      </p>
      {occupees && !doute && libres.length > 0 && (
        <p className="agenda-aussi">
          {gene ? 'Libre :' : 'Aussi libre :'}
          {libres.map((h) => (
            <button key={h} type="button" className="btn" onClick={() => p.onHeure(h)}>
              {heureDite(h)}
            </button>
          ))}
        </p>
      )}
    </div>
  );
}
