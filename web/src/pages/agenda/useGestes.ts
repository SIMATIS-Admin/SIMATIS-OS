import { useCallback, useRef, useState } from 'react';
import {
  annulerGesteAgenda,
  prevenirInvites,
  type EvenementVu,
  type ResultatGeste,
} from '../../agenda.js';
import { ApiError } from '../../api.js';
import type { Fait } from '../messages/Annonce.js';
import { raison } from './useRelu.js';

// Un changement que les invités ne connaissent pas encore.
export type Question = {
  jeton: string;
  // Le rendez-vous, tant qu'il existe.
  id: string | null;
  texte: string;
  qui: string[];
};
// Ce que l'écran montre avant que le serveur ait répondu. `null` : retiré.
export type Provisoire = Pick<EvenementVu, 'debut' | 'fin' | 'journee'> | null;
export type Refus = { texte: string; ailleurs: boolean };
const DELAI = 10_000;
const HORS_AGENDA = 'Il est dans l’OS seulement : l’envoi vers votre agenda n’est pas activé.';

// Chaque geste se voit tout de suite, s'annonce, s'annule, et revient à sa place s'il est refusé.
export function useGestes(slug: string, relire: (oublier?: boolean) => Promise<void>) {
  const [provisoires, setProvisoires] = useState<ReadonlyMap<string, Provisoire>>(new Map());
  const [fait, setFait] = useState<Fait | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const enAttente = useRef(questions);
  enAttente.current = questions;

  const montrer = useCallback((id: string, p?: Provisoire) => {
    setProvisoires((avant) => {
      const apres = new Map(avant);
      if (p === undefined) apres.delete(id);
      else apres.set(id, p);
      return apres;
    });
  }, []);
  const defaire = useCallback(
    async (jeton: string): Promise<Fait> => {
      try {
        await annulerGesteAgenda(slug, jeton);
        return { texte: 'C’est annulé.' };
      } catch (e) {
        return { texte: '', refus: raison(e) };
      } finally {
        await relire(true);
      }
    },
    [slug, relire],
  );

  const suiteDe = (id: string) => enAttente.current.find((q) => q.id === id)?.jeton;
  const oublierQuestion = (jeton: string) =>
    setQuestions((avant) => avant.filter((q) => q.jeton !== jeton));

  // `faire` reçoit le geste précédent sur ce rendez-vous, si ses invités n'en savent encore rien.
  const geste = useCallback(
    async (
      faire: (suite: { suiteDe?: string }) => Promise<ResultatGeste>,
      texte: string,
      { id, provisoire }: { id?: string; provisoire?: Provisoire } = {},
    ): Promise<Refus | null> => {
      if (id && provisoire !== undefined) montrer(id, provisoire);
      const precedent = id ? suiteDe(id) : undefined;
      try {
        const r = await faire(precedent ? { suiteDe: precedent } : {});
        await relire(true);
        if (precedent) oublierQuestion(precedent);
        if (r.prevenir && r.prevenir.length > 0) {
          const q = { jeton: r.jeton, id: r.id, texte, qui: r.prevenir };
          setQuestions((avant) => [...avant, q]);
          setFait(null);
        } else
          setFait({
            texte: r.dansLOs ? `${texte} ${HORS_AGENDA}` : texte,
            annuler: () => defaire(r.jeton),
          });
        return null;
      } catch (e) {
        // Changé ailleurs : la version à jour remplace celle que Marc avait sous les yeux.
        const ailleurs = e instanceof ApiError && e.status === 409;
        if (ailleurs) await relire(true);
        return { texte: raison(e), ailleurs };
      } finally {
        if (id) montrer(id);
      }
    },
    [montrer, relire, defaire],
  );

  const prevenir = async (q: Question) => {
    try {
      await prevenirInvites(slug, q.jeton);
      oublierQuestion(q.jeton);
      const a = q.qui.length === 1 ? q.qui[0] : `${q.qui.length} personnes`;
      setFait({ texte: `Mail à ${a}, il part dans 10 secondes.`, annuler: () => defaire(q.jeton) });
      window.setTimeout(
        () =>
          setFait((f) => (f?.texte.startsWith('Mail à') ? { texte: `Mail envoyé à ${a}.` } : f)),
        DELAI,
      );
    } catch (e) {
      setFait({ texte: '', refus: raison(e) });
    }
  };

  return {
    provisoires,
    fait,
    dire: setFait,
    questions,
    geste,
    prevenir,
    sansPrevenir: (q: Question) => oublierQuestion(q.jeton),
    annulerQuestion: async (q: Question) => {
      oublierQuestion(q.jeton);
      setFait(await defaire(q.jeton));
    },
    // Revient sur ce qui est annoncé.
    revenir: async () => {
      const revenir = fait?.annuler;
      if (!revenir) return;
      setFait(null);
      const suite = await revenir();
      if (suite) setFait(suite);
    },
  };
}
