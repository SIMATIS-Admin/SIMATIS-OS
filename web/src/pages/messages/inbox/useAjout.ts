import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ajouterDepuisEchange,
  ApiError,
  ajouterSujet,
  annulerEchange,
  fetchEchange,
  ouvrirEchange,
  repondreEchange,
  type EchangeAjout,
  type SujetVue,
} from '../../../api.js';
import { dire, useSuivi } from './useAssistant.js';

const TITRE_MAX = 120;
const CLE = 'simatis.inbox.ajout';

// Le client de la vue d'où l'on ajoute : une entreprise de l'espace, ou un mandat entier.
export type ClientRepris = {
  nom: string;
  couleur: string | null;
  espace: string;
  entreprise?: string;
};
// Confiée à Claude, l'entrée se suit même si le pilote change de page ou ferme l'OS.
type Confiee = { id: string; espace: string; entreprise?: string | undefined };
const lireConfiee = (slug: string): Confiee | null => {
  try {
    return JSON.parse(localStorage.getItem(`${CLE}.${slug}`) ?? 'null') as Confiee | null;
  } catch {
    return null;
  }
};
const garderConfiee = (slug: string, c: Confiee | null) => {
  try {
    if (c) localStorage.setItem(`${CLE}.${slug}`, JSON.stringify(c));
    else localStorage.removeItem(`${CLE}.${slug}`);
  } catch {
    // Fenêtre privée : elle se suit tant que cette page reste ouverte.
  }
};

export type Ajouter = {
  texte: string;
  ecrire: (t: string) => void;
  // Claude lit l'entrée, ou la réponse à sa question.
  occupe: boolean;
  // Partie : on peut cesser de l'attendre, ou quitter la page.
  confiee: boolean;
  question: string | null;
  erreur: string | null;
  telQuel: (client: ClientRepris | null) => void;
  avecClaude: (client: ClientRepris | null) => void;
  repondre: (texte: string) => void;
  abandonner: () => void;
};

export function useAjout(
  slug: string,
  // `claude` : préparée par lui, donc à relire.
  onAjoutee: (s: SujetVue, claude: boolean) => Promise<void>,
): Ajouter {
  const [texte, setTexte] = useState('');
  const [confiee, setConfiee] = useState(() => lireConfiee(slug));
  const [lu, setLu] = useState<EchangeAjout | null>(null);
  const [part, setPart] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const fini = useRef(onAjoutee);
  fini.current = onAjoutee;
  // Une seule lecture à la fois : l'entrée préparée ne s'ajoute pas deux fois.
  const enLecture = useRef(false);

  const suivre = useCallback(
    (c: Confiee | null) => {
      garderConfiee(slug, c);
      setConfiee(c);
      if (!c) setLu(null);
    },
    [slug],
  );
  const ajoutee = async (s: SujetVue, claude: boolean) => {
    suivre(null);
    setTexte('');
    setErreur(null);
    await fini.current(s, claude);
  };
  const lire = async () => {
    if (!confiee || enLecture.current) return;
    enLecture.current = true;
    try {
      const e = await fetchEchange(confiee.espace, confiee.id);
      if (e.statut === 'attente_pilote' && e.brouillon && !e.erreur) {
        const r = await ajouterDepuisEchange(confiee.espace, confiee.id, confiee.entreprise);
        await ajoutee(r.sujet, true);
      } else if (e.statut === 'ajoute' || e.statut === 'annule') suivre(null);
      else {
        // Reprise sur une autre page : ce qui avait été écrit revient avec la question ou l'échec.
        const dit = e.messages.find((m) => m.de === 'pilote')?.texte;
        if (dit) setTexte((t) => t || dit);
        setErreur(e.erreur);
        setLu(e);
        if (e.erreur) suivre(null);
      }
    } catch (e) {
      // Une coupure passe, et Claude travaille toujours : seul un refus met fin au suivi.
      if (e instanceof ApiError && e.status < 500) {
        setErreur(dire(e));
        suivre(null);
      }
    } finally {
      enLecture.current = false;
    }
  };
  const attend = confiee !== null && lu?.statut !== 'attente_pilote';
  useSuivi(attend, () => void lire(), 2_000);
  const reprise = useRef(lire);
  useEffect(() => void reprise.current(), []);

  const tenter = async (faire: () => Promise<void>) => {
    if (part) return;
    setPart(true);
    setErreur(null);
    try {
      await faire();
    } catch (e) {
      setErreur(dire(e));
    } finally {
      setPart(false);
    }
  };
  const net = texte.trim();
  return {
    texte,
    ecrire: setTexte,
    occupe: part || attend,
    confiee: attend,
    question:
      lu?.statut === 'attente_pilote' && !lu.brouillon
        ? ([...lu.messages].reverse().find((m) => m.de === 'claude')?.texte ?? null)
        : null,
    erreur,
    telQuel: (client) =>
      void tenter(async () => {
        const titre = net.split('\n')[0]!.trim();
        const court =
          titre.length > TITRE_MAX ? `${titre.slice(0, TITRE_MAX - 1).trimEnd()}…` : titre;
        const s = await ajouterSujet(client?.espace ?? slug, {
          titre: court,
          ...(court === net ? {} : { resume: net }),
          ...(client?.entreprise ? { entrepriseId: client.entreprise } : {}),
        });
        if (confiee) void annulerEchange(confiee.espace, confiee.id).catch(() => undefined);
        await ajoutee(s, false);
      }),
    avecClaude: (client) =>
      void tenter(async () => {
        const espace = client?.espace ?? slug;
        const { id } = await ouvrirEchange(espace, net);
        setLu(null);
        suivre({ id, espace, entreprise: client?.entreprise });
      }),
    repondre: (reponse) =>
      void tenter(async () => {
        if (!confiee || !reponse.trim()) return;
        setLu(await repondreEchange(confiee.espace, confiee.id, reponse.trim()));
      }),
    abandonner: () => {
      if (confiee) void annulerEchange(confiee.espace, confiee.id).catch(() => undefined);
      suivre(null);
    },
  };
}
