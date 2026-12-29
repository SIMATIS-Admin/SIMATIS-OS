import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../../api.js';
import { noterVolet, type NotesVisio, type Volet } from '../../visio/volet.js';

const PAUSE = 800;
const ENCORE = 4_000;

// Ce que le serveur n'a pas encore. Le navigateur le garde aussi : une visio dure, et ni une coupure
// ni une page rechargée ne doivent faire perdre ce qui y a été noté.
type Reserve = NotesVisio & {
  // Les notes du serveur quand celles-ci ont été commencées.
  base: string;
};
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

// Les notes et les points cochés, gardés au fil de la frappe et en quittant l'écran.
export function useNotes(slug: string, volet: Volet) {
  const cle = cleDe(slug, volet.id);
  const [reprise] = useState(() => lireReserve(cle));
  const [notes, setNotes] = useState(() => {
    if (reprise?.notes === undefined) return volet.notes;
    const { notes: ecrites, base } = reprise;
    return volet.notes === base || volet.notes === ecrites || !volet.notes
      ? ecrites
      : `${volet.notes}\n\n${ecrites}`;
  });
  const [points, setPoints] = useState(() => reprise?.points ?? pointsDe(volet));
  const [etat, setEtat] = useState<EtatNotes>(reprise ? 'echec' : 'intact');
  const base = useRef(volet.notes);
  const attend = useRef<NotesVisio | null>(
    reprise && {
      ...(reprise.notes === undefined ? {} : { notes }),
      ...(reprise.points === undefined ? {} : { points: reprise.points }),
    },
  );
  const envoi = useRef<Promise<boolean> | null>(null);
  const minuteur = useRef(0);
  const moi = useRef(Symbol(cle));

  // Vrai quand le serveur a tout.
  const garder = useCallback(async (): Promise<boolean> => {
    window.clearTimeout(minuteur.current);
    // Un envoi à la fois : deux envois croisés pourraient arriver dans le mauvais ordre.
    if (envoi.current) await envoi.current;
    const quoi = attend.current;
    if (!quoi) return true;
    if (tenues.get(cle) !== undefined && tenues.get(cle) !== moi.current) return false;
    attend.current = null;
    const essai = noterVolet(slug, volet.id, quoi).then(
      () => {
        base.current = quoi.notes ?? base.current;
        if (attend.current) reserver(cle, { ...attend.current, base: base.current });
        else {
          reserver(cle, null);
          setEtat('garde');
        }
        return true;
      },
      (e: unknown) => {
        // Une frappe plus récente l'emporte.
        attend.current = { ...quoi, ...attend.current };
        if (refuse(e)) setEtat({ refus: (e as ApiError).message });
        else {
          setEtat('echec');
          minuteur.current = window.setTimeout(() => void garder(), ENCORE);
        }
        return false;
      },
    );
    envoi.current = essai;
    const fait = await essai;
    if (envoi.current === essai) envoi.current = null;
    return fait && attend.current ? garder() : fait;
  }, [slug, volet.id, cle]);

  const changer = (quoi: NotesVisio, dans: number) => {
    attend.current = { ...attend.current, ...quoi };
    reserver(cle, { ...attend.current, base: base.current });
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
    // Écrit depuis un autre appareil : repris si rien n'attend ici.
    reprendre: useCallback((relu: Volet) => {
      if (attend.current || envoi.current) return;
      base.current = relu.notes;
      setNotes(relu.notes);
      setPoints(pointsDe(relu));
    }, []),
  };
}
