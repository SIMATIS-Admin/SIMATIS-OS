import { useCallback, useEffect, useRef, useState } from 'react';
import { reunirNotes } from '../../../../src/visio/reunir.js';
import { ApiError } from '../../api.js';
import { noterVolet, type NotesVisio, type Volet } from '../../visio/volet.js';

const PAUSE = 800;
const ENCORE = 4_000;

// Ce que le serveur n'a pas encore, envoi en route compris. Le navigateur le garde aussi : une visio
// dure, et ni une coupure ni une page rechargée ne doivent faire perdre ce qui y a été noté.
type Reserve = NotesVisio & {
  // Les dernières notes lues sur le serveur, et celles envoyées sans savoir si elles sont arrivées.
  base: string;
  incertains?: string[];
};
const INCERTAINS_MAX = 5;
const PREFIXE = 'visio.notes:';
const enMemoire = new Map<string, Reserve>();
const cleDe = (slug: string, rdvId: string) => `${PREFIXE}${slug}:${rdvId}`;
function lireReserve(cle: string): Reserve | null {
  const vive = enMemoire.get(cle);
  if (vive) return vive;
  try {
    return JSON.parse(localStorage.getItem(cle) ?? 'null') as Reserve | null;
  } catch {
    return null;
  }
}
function reserver(cle: string, r: Reserve | null): void {
  if (r) enMemoire.set(cle, r);
  else enMemoire.delete(cle);
  try {
    if (r) localStorage.setItem(cle, JSON.stringify(r));
    else localStorage.removeItem(cle);
  } catch {
    // Navigation privée : la mémoire de la page suffit tant qu'elle reste ouverte.
  }
}
// Pour les essais ; `memoire` : comme si la page venait d'être rechargée.
export function oublierNotes({ memoire = false } = {}): void {
  const cles = [...enMemoire.keys()];
  enMemoire.clear();
  tenues.clear();
  if (!memoire) for (const c of cles) reserver(c, null);
}

const refuse = (e: unknown) => e instanceof ApiError && e.status < 500;
// Le seul écran ouvert sur ces notes : un écran quitté cesse de réessayer quand un autre s'ouvre.
const tenues = new Map<string, symbol>();

export type EtatNotes = 'intact' | 'en_cours' | 'garde' | 'echec' | { refus: string };

const pointsDe = (volet: Volet) => volet.aborder.filter((p) => p.fait).map((p) => p.id);

// Un instant de la page. Une lecture partie avant la dernière frappe ne sait rien d'elle.
let horloge = 0;
export const instant = () => ++horloge;

// Les notes et les points cochés, gardés au fil de la frappe et en quittant l'écran.
export function useNotes(slug: string, volet: Volet) {
  const cle = cleDe(slug, volet.id);
  const [reprise] = useState(() => lireReserve(cle));
  const [notes, setNotes] = useState(() =>
    reprise?.notes === undefined
      ? volet.notes
      : reunirNotes([reprise.base, ...(reprise.incertains ?? [])], volet.notes, reprise.notes),
  );
  const [points, setPoints] = useState(() => reprise?.points ?? pointsDe(volet));
  const [etat, setEtat] = useState<EtatNotes>(reprise ? 'echec' : 'intact');
  // Ce que le serveur a, et le texte qui lui correspondait à l'écran : ils diffèrent quand un autre
  // appareil a écrit pendant une frappe.
  const commun = useRef({ serveur: volet.notes, ecran: volet.notes });
  const incertains = useRef<string[]>([]);
  const attend = useRef<NotesVisio | null>(
    reprise && {
      ...(reprise.notes === undefined ? {} : { notes }),
      ...(reprise.points === undefined ? {} : { points: reprise.points }),
    },
  );
  const enRoute = useRef<NotesVisio | null>(null);
  const dernier = useRef(0);
  const envoi = useRef<Promise<boolean> | null>(null);
  const minuteur = useRef(0);
  const affichage = useRef(0);
  const moi = useRef(Symbol(cle));

  const pourServeur = useCallback((quoi: NotesVisio): NotesVisio => {
    const { serveur, ecran } = commun.current;
    return quoi.notes === undefined
      ? quoi
      : { ...quoi, notes: reunirNotes([ecran], serveur, quoi.notes) };
  }, []);
  const mettreEnReserve = useCallback(() => {
    const reste = { ...enRoute.current, ...(attend.current && pourServeur(attend.current)) };
    reserver(
      cle,
      enRoute.current || attend.current
        ? { ...reste, base: commun.current.serveur, incertains: incertains.current }
        : null,
    );
  }, [cle, pourServeur]);

  const montrer = useCallback(() => {
    const { serveur, ecran } = commun.current;
    if (serveur === ecran || attend.current?.notes !== undefined) return;
    commun.current = { serveur, ecran: serveur };
    setNotes(serveur);
  }, []);

  // Vrai quand le serveur a tout.
  const garder = useCallback(async (): Promise<boolean> => {
    window.clearTimeout(minuteur.current);
    // Un envoi à la fois : deux envois croisés pourraient arriver dans le mauvais ordre.
    if (envoi.current) await envoi.current;
    const quoi = attend.current;
    if (!quoi) return true;
    if (tenues.get(cle) !== undefined && tenues.get(cle) !== moi.current) return false;
    const envoye = pourServeur(quoi);
    const connues = [commun.current.serveur, ...incertains.current];
    attend.current = null;
    enRoute.current = envoye;
    if (envoye.notes !== undefined)
      incertains.current = [envoye.notes, ...incertains.current].slice(0, INCERTAINS_MAX);
    mettreEnReserve();
    const essai = noterVolet(slug, volet.id, {
      ...envoye,
      ...(envoye.notes === undefined ? {} : { connues }),
    }).then(
      (garde) => {
        dernier.current = instant();
        enRoute.current = null;
        if (quoi.notes !== undefined) {
          incertains.current = [];
          commun.current = { serveur: garde.notes, ecran: quoi.notes };
          // Complété par un autre appareil : montré à la première pause, jamais sous les doigts.
          affichage.current = window.setTimeout(montrer, PAUSE);
        }
        mettreEnReserve();
        if (!attend.current) setEtat('garde');
        return true;
      },
      (e: unknown) => {
        // Une frappe plus récente l'emporte.
        attend.current = { ...quoi, ...attend.current };
        enRoute.current = null;
        if (refuse(e)) {
          if (quoi.notes !== undefined) incertains.current = incertains.current.slice(1);
          setEtat({ refus: (e as ApiError).message });
        } else {
          setEtat('echec');
          minuteur.current = window.setTimeout(() => void garder(), ENCORE);
        }
        mettreEnReserve();
        return false;
      },
    );
    envoi.current = essai;
    const fait = await essai;
    if (envoi.current === essai) envoi.current = null;
    return fait && attend.current ? garder() : fait;
  }, [slug, volet.id, cle, pourServeur, mettreEnReserve, montrer]);

  const changer = (quoi: NotesVisio, dans: number) => {
    dernier.current = instant();
    window.clearTimeout(affichage.current);
    attend.current = { ...attend.current, ...quoi };
    mettreEnReserve();
    setEtat((e) => (e === 'echec' ? e : 'en_cours'));
    window.clearTimeout(minuteur.current);
    minuteur.current = window.setTimeout(() => void garder(), dans);
  };

  useEffect(() => {
    tenues.set(cle, moi.current);
    if (attend.current) void garder();
    const cachee = () => {
      if (document.visibilityState === 'hidden') void garder();
    };
    document.addEventListener('visibilitychange', cachee);
    return () => {
      document.removeEventListener('visibilitychange', cachee);
      void garder();
    };
  }, [cle, garder]);

  return {
    notes,
    points,
    etat,
    garder,
    ecrire: (texte: string) => {
      setNotes(texte);
      changer({ notes: texte }, PAUSE);
    },
    cocher: (id: string) => {
      const suite = points.includes(id) ? points.filter((p) => p !== id) : [...points, id];
      setPoints(suite);
      changer({ points: suite }, 0);
    },
    // Écrit depuis un autre appareil : repris si rien n'a bougé ici depuis le départ de la lecture.
    reprendre: useCallback((relu: Volet, partie: number) => {
      if (attend.current || envoi.current || partie < dernier.current) return;
      commun.current = { serveur: relu.notes, ecran: relu.notes };
      setNotes(relu.notes);
      setPoints(pointsDe(relu));
    }, []),
  };
}
