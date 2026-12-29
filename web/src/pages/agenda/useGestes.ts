import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  annulerGesteAgenda,
  prevenirInvites,
  sansPrevenirInvites,
  type EvenementVu,
  type MailInvitation,
  type QuestionAgenda,
  type ResultatGeste,
} from '../../agenda.js';
import { ApiError } from '../../api.js';
import { fetchRedaction } from '../../messages.js';
import type { Fait } from '../messages/Annonce.js';
import { quandDe } from './evenements.js';
import { raison } from './useRelu.js';

export type Question = {
  jeton: string;
  texte: string;
  qui: string[];
  // L'invitation que Marc a relue n'a pas pu partir : la même attend un nouvel essai.
  ratee?: Ratee | undefined;
};
type Ratee = {
  mail: MailInvitation;
  pourquoi: string;
  // Sans réponse de l'OS, l'invitation est peut-être partie : le serveur, lui, ne demande plus rien.
  perdue: QuestionAgenda | null;
  // Rend à l'écran l'invitation annulée.
  reprendre: () => void;
};
// Ce que l'écran montre avant que le serveur ait répondu. `null` : retiré.
export type Provisoire = Pick<EvenementVu, 'debut' | 'fin' | 'journee'> | null;
// `perdue` : l'OS a peut-être fait ce qu'on lui demandait, sans que sa réponse arrive.
export type Refus = { texte: string; ailleurs: boolean; perdue: boolean };
type Questions = QuestionAgenda[] | undefined;
// Fait, mais pas encore relu : tient lieu de lecture jusqu'à la prochaine qui réussit.
type Tenu = { depuis: Questions };

const SECONDE = 1000;
// Le serveur continue seul : on arrête seulement de l'attendre.
const PATIENCE = 90 * SECONDE;
const attendre = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
const HORS_AGENDA = 'Il est dans l’OS seulement : l’envoi vers votre agenda n’est pas activé.';

const enTexte = (q: QuestionAgenda, texte: string | undefined): string => {
  const quoi = texte ?? `${q.titre}${q.supprime ? ' : supprimé' : `, ${quandDe(q)}`}.`;
  return q.dansLOs ? `${quoi} ${HORS_AGENDA}` : quoi;
};
const avec = (jetons: ReadonlySet<string>, jeton: string) => new Set(jetons).add(jeton);
const sans = (jetons: ReadonlySet<string>, jeton: string) =>
  new Set([...jetons].filter((j) => j !== jeton));

// Chaque geste se voit tout de suite, s'annonce, s'annule, et revient à sa place s'il est refusé.
export function useGestes(
  slug: string,
  relire: (oublier?: boolean) => Promise<boolean>,
  // Les questions sans réponse, telles que le serveur les a rendues à la dernière lecture.
  recues: Questions,
) {
  const [fait, setFait] = useState<Fait | null>(null);
  const [montres, setMontres] = useState<ReadonlyMap<string, { p: Provisoire; tenu: Tenu | null }>>(
    new Map(),
  );
  const [posees, setPosees] = useState<
    { sur?: string | undefined; q: QuestionAgenda; tenu: Tenu }[]
  >([]);
  const [reglees, setReglees] = useState<ReadonlySet<string>>(new Set());
  const [occupees, setOccupees] = useState<ReadonlySet<string>>(new Set());
  const [ratees, setRatees] = useState<ReadonlyMap<string, Ratee>>(new Map());
  // Ce que chaque geste de cet écran annonçait.
  const textes = useRef(new Map<string, string>());
  const lues = useRef(recues);
  lues.current = recues;

  const ferme = useRef(false);
  useEffect(() => {
    ferme.current = false;
    return () => {
      ferme.current = true;
    };
  }, []);

  const provisoires = useMemo(
    () =>
      new Map(
        [...montres].flatMap(([id, { p, tenu }]) =>
          tenu && tenu.depuis !== recues ? [] : [[id, p] as const],
        ),
      ),
    [montres, recues],
  );
  const questions = useMemo((): Question[] => {
    const siennes = posees.filter(({ tenu }) => tenu.depuis === recues);
    const autres = (recues ?? []).filter((q) => !siennes.some(({ sur }) => sur && sur === q.id));
    const connues = [...autres, ...siennes.map(({ q }) => q)];
    const perdues = [...ratees.values()].flatMap(({ perdue }) =>
      perdue && !connues.some((q) => q.jeton === perdue.jeton) ? [perdue] : [],
    );
    return [...connues, ...perdues]
      .filter((q) => !reglees.has(q.jeton))
      .map((q) => ({
        jeton: q.jeton,
        qui: q.qui,
        texte: enTexte(q, textes.current.get(q.jeton)),
        ratee: ratees.get(q.jeton),
      }));
  }, [recues, posees, reglees, ratees]);

  // Annuler retire le mail : son absence ne voudra pas dire qu'il est parti.
  const annules = useRef(new Set<string>());
  const defaire = useCallback(
    async (jeton: string): Promise<Fait> => {
      annules.current.add(jeton);
      try {
        await annulerGesteAgenda(slug, jeton);
        setReglees((r) => avec(r, jeton));
        return { texte: 'C’est annulé.' };
      } catch (e) {
        annules.current.delete(jeton);
        // Le mail retiré, la question se repose : c'est le serveur qui le dit.
        setReglees((r) => sans(r, jeton));
        return { texte: '', refus: raison(e) };
      } finally {
        await relire(true);
      }
    },
    [slug, relire],
  );

  const geste = useCallback(
    async (
      faire: () => Promise<ResultatGeste>,
      texte: string,
      { id, provisoire }: { id?: string; provisoire?: Provisoire } = {},
    ): Promise<Refus | null> => {
      const mien = { p: provisoire ?? null, tenu: null };
      const montre = id !== undefined && provisoire !== undefined;
      // Seulement le sien : un second geste a pu suivre sur le même rendez-vous.
      const changer = (tenu?: Tenu) =>
        setMontres((avant) => {
          if (!id || avant.get(id) !== mien) return avant;
          const apres = new Map(avant);
          if (tenu) apres.set(id, { ...mien, tenu });
          else apres.delete(id);
          return apres;
        });
      if (montre) setMontres((avant) => new Map(avant).set(id, mien));
      try {
        const r = await faire();
        textes.current.set(r.jeton, texte);
        const lu = await relire(true);
        const tenu = { depuis: lues.current };
        const { jeton, prevenir, dansLOs } = r;
        if (!prevenir?.length)
          setFait({
            texte: dansLOs ? `${texte} ${HORS_AGENDA}` : texte,
            annuler: () => defaire(jeton),
          });
        else {
          setFait(null);
          if (!lu) {
            const q = { jeton, id: r.id, qui: prevenir, dansLOs, supprime: r.id === null };
            const reste = { titre: '', debut: '', fin: '', journee: false };
            setPosees((avant) => [
              ...avant.filter(({ sur }) => !sur || sur !== id),
              { sur: id, q: { ...reste, ...q }, tenu },
            ]);
          }
        }
        changer(lu ? undefined : tenu);
        return null;
      } catch (e) {
        // Changé ailleurs : la version à jour remplace celle que Marc avait sous les yeux.
        const ailleurs = e instanceof ApiError && e.status === 409;
        const perdue = !(e instanceof ApiError);
        const relu = (ailleurs || perdue) && (await relire(true));
        changer();
        return {
          texte:
            perdue && relu
              ? 'La réponse de l’OS s’est perdue en route. L’agenda vient d’être relu : il montre ce qui est enregistré.'
              : raison(e),
          ailleurs,
          perdue,
        };
      }
    },
    [relire, defaire],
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

  // Répond à une question : elle reste posée tant que le serveur n'a pas la réponse.
  const repondre = async <T>(q: Question, faire: () => Promise<T>): Promise<T | null> => {
    setOccupees((o) => avec(o, q.jeton));
    try {
      const r = await faire();
      setReglees((avant) => avec(avant, q.jeton));
      return r;
    } catch (e) {
      setFait({ texte: '', refus: raison(e) });
      // Trop tard, peut-être : le serveur sait ce qui se demande encore.
      if (e instanceof ApiError) {
        setRatees((m) => {
          const ratee = m.get(q.jeton);
          return ratee?.perdue ? new Map(m).set(q.jeton, { ...ratee, perdue: null }) : m;
        });
        await relire();
      }
      return null;
    } finally {
      setOccupees((o) => sans(o, q.jeton));
    }
  };
  const suivreLeMail = async (
    { jeton, qui }: Pick<Question, 'jeton' | 'qui'>,
    mail: { id: string; envoyerLe: string },
    { avant = '', reprendre }: { avant?: string; reprendre?: () => void } = {},
  ) => {
    const a = qui.length === 1 ? qui[0] : `${qui.length} personnes`;
    const depart: Fait = {
      texte: `${avant}Mail à ${a}, il part dans 10 secondes.`,
      annuler: async () => {
        const fait = await defaire(jeton);
        if (!fait.refus) reprendre?.();
        return fait;
      },
    };
    setFait(depart);
    const issue = await issueDuMail(mail.id, Date.parse(mail.envoyerLe));
    if (annules.current.has(jeton)) return;
    if (issue?.refus) setFait({ texte: '', refus: `Votre mail à ${a} n’est ${issue.refus}` });
    // Ce qui a été annoncé depuis garde sa place, et son bouton Annuler.
    else if (issue) setFait((f) => (!f || f === depart ? { texte: `Mail envoyé à ${a}.` } : f));
  };
  const prevenir = async (q: Question) => {
    const mail = await repondre(q, () => prevenirInvites(slug, q.jeton, q.ratee?.mail));
    if (mail) await suivreLeMail(q, mail, q.ratee && { reprendre: q.ratee.reprendre });
  };
  // Une réponse perdue se redemande : le serveur rend le mail déjà préparé, sans en faire un second.
  const confier = (jeton: string, mail: MailInvitation) =>
    prevenirInvites(slug, jeton, mail).catch((e: unknown) => {
      if (e instanceof ApiError) throw e;
      return prevenirInvites(slug, jeton, mail);
    });

  // Crée le rendez-vous et répond aussitôt à la question « Prévenir ? » : le mail relu, ou rien.
  const inviter = async (
    creer: () => Promise<ResultatGeste>,
    texte: string,
    mail: MailInvitation | null,
    // Annulée avant de partir, l'invitation revient à l'écran.
    reprendre: () => void,
  ): Promise<Refus | null> => {
    let parti: { r: ResultatGeste; mail: { id: string; envoyerLe: string } } | undefined;
    let sansMail = false;
    const refus = await geste(async () => {
      const r = await creer();
      const { jeton, id, prevenir: qui, dansLOs } = r;
      if (!qui?.length) {
        sansMail = mail !== null;
        return r;
      }
      try {
        if (mail) parti = { r, mail: await confier(jeton, mail) };
        else await sansPrevenirInvites(slug, jeton);
        return { ...r, prevenir: null };
      } catch (e) {
        // Le rendez-vous est là : la question reste posée, avec ce mail.
        const reste = { titre: '', debut: '', fin: '', journee: false, supprime: false };
        const perdue = e instanceof ApiError ? null : { ...reste, jeton, id, qui, dansLOs };
        if (mail)
          setRatees((m) => new Map(m).set(jeton, { mail, pourquoi: raison(e), perdue, reprendre }));
        return r;
      }
    }, texte);
    // Le serveur n'avait personne à prévenir : l'heure est passée, par exemple.
    if (sansMail && !refus)
      setFait((f) => f && { ...f, texte: `${f.texte} Aucun mail n’est parti.` });
    if (parti) {
      const { jeton, prevenir: qui, dansLOs } = parti.r;
      const avant = `${texte} ${dansLOs ? `${HORS_AGENDA} ` : ''}`;
      void suivreLeMail({ jeton, qui: qui! }, parti.mail, { avant, reprendre });
    }
    return refus;
  };

  return {
    provisoires,
    fait,
    dire: setFait,
    questions,
    occupees,
    geste,
    inviter,
    prevenir,
    sansPrevenir: (q: Question) => repondre(q, () => sansPrevenirInvites(slug, q.jeton)),
    annulerQuestion: async (q: Question) => {
      setOccupees((o) => avec(o, q.jeton));
      const fait = await defaire(q.jeton);
      setFait(fait);
      if (!fait.refus) q.ratee?.reprendre();
      setOccupees((o) => sans(o, q.jeton));
    },
    // Revient sur ce qui est annoncé.
    revenir: async () => {
      const revenir = fait?.annuler;
      if (!revenir) return;
      setFait(null);
      try {
        const suite = await revenir();
        if (suite) setFait(suite);
      } catch (e) {
        setFait({ texte: '', refus: raison(e) });
      }
    },
  };
}
