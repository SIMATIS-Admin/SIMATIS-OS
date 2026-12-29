import { useCallback, useEffect, useRef, useState } from 'react';
import {
  annulerGesteAgenda,
  prevenirInvites,
  type EvenementVu,
  type ResultatGeste,
} from '../../agenda.js';
import { ApiError } from '../../api.js';
import { fetchRedaction } from '../../messages.js';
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
const SECONDE = 1000;
// Le serveur continue seul : on arrête seulement de l'attendre.
const PATIENCE = 90 * SECONDE;
const attendre = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
const HORS_AGENDA = 'Il est dans l’OS seulement : l’envoi vers votre agenda n’est pas activé.';

// Chaque geste se voit tout de suite, s'annonce, s'annule, et revient à sa place s'il est refusé.
export function useGestes(slug: string, relire: (oublier?: boolean) => Promise<void>) {
  const [provisoires, setProvisoires] = useState<ReadonlyMap<string, Provisoire>>(new Map());
  const [fait, setFait] = useState<Fait | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const enAttente = useRef(questions);
  enAttente.current = questions;

  const ferme = useRef(false);
  useEffect(() => {
    ferme.current = false;
    return () => {
      ferme.current = true;
    };
  }, []);

  const montrer = useCallback((id: string, p?: Provisoire) => {
    setProvisoires((avant) => {
      const apres = new Map(avant);
      if (p === undefined) apres.delete(id);
      else apres.set(id, p);
      return apres;
    });
  }, []);
  // Annuler retire le mail : son absence ne voudra pas dire qu'il est parti.
  const annules = useRef(new Set<string>());
  const defaire = useCallback(
    async (jeton: string): Promise<Fait> => {
      annules.current.add(jeton);
      try {
        await annulerGesteAgenda(slug, jeton);
        return { texte: 'C’est annulé.' };
      } catch (e) {
        annules.current.delete(jeton);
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

  // Null : annulé, ou l'écran est fermé.
  const issueDuMail = async (id: string, part: number): Promise<{ refus?: string } | null> => {
    await attendre(Math.max(0, part - Date.now()));
    while (!ferme.current && Date.now() < part + PATIENCE) {
      try {
        const { etat, erreur } = await fetchRedaction(slug, id);
        if (etat === 'envoye') return {};
        if (etat === 'brouillon') return null;
        if (etat === 'echec')
          return { refus: `pas parti. ${erreur ?? ''} Il vous attend dans Mails, aux brouillons.` };
        if (etat === 'a_verifier') return { refus: `peut-être pas parti. ${erreur ?? ''}` };
        if (etat === 'a_envoyer' && erreur)
          return { refus: `pas encore parti. ${erreur} L’OS réessaie tout seul.` };
      } catch (e) {
        // Déjà rangé parmi les mails envoyés.
        if (e instanceof ApiError && e.status === 404) return {};
      }
      await attendre(SECONDE);
    }
    return ferme.current ? null : { refus: 'pas encore parti. L’envoi continue tout seul.' };
  };
  const prevenir = async (q: Question) => {
    try {
      const { id, envoyerLe } = await prevenirInvites(slug, q.jeton);
      oublierQuestion(q.jeton);
      const a = q.qui.length === 1 ? q.qui[0] : `${q.qui.length} personnes`;
      const depart: Fait = {
        texte: `Mail à ${a}, il part dans 10 secondes.`,
        annuler: () => defaire(q.jeton),
      };
      setFait(depart);
      const issue = await issueDuMail(id, Date.parse(envoyerLe));
      if (annules.current.has(q.jeton)) return;
      if (issue?.refus) setFait({ texte: '', refus: `Votre mail à ${a} n’est ${issue.refus}` });
      // Ce qui a été annoncé depuis garde sa place, et son bouton Annuler.
      else if (issue) setFait((f) => (!f || f === depart ? { texte: `Mail envoyé à ${a}.` } : f));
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
