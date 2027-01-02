import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  actualiserBoite,
  basculerBoite,
  copierBoite,
  effacerBoite,
  fetchAutresBoites,
  fetchColonneMails,
  fetchEtatBoite,
  type AutreBoite,
  type ColonneMails,
  type EtatBoite,
} from '../../messages.js';
import { couleursDesBoites, type UneBoite } from './boites.js';
import { couleurDuClient, type Mandat } from './clients.js';
import { estCopiee, retenirCopie } from './copie.js';

const MINUTE = 60_000;
// Juste après la demande de copie, les premiers mails arrivent en quelques secondes ; un changement de
// messagerie prend quelques minutes.
const VITE = 5_000;
const AUCUN: Mandat[] = [];

// Mon activité montre aussi les boîtes des mandats.
export type Commune = { nom: string; couleur: string | null; mandats: Mandat[] };
export type Boite = {
  etat: EtatBoite | null;
  colonne: ColonneMails | null;
  // Celles qui se lisent ici, la sienne d'abord ; vide tant qu'elle n'est pas copiée.
  toutes: UneBoite[];
  de: (slug: string) => UneBoite | undefined;
  // Les autres ne se sont encore jamais chargées : leurs mails n'auraient pas de nom.
  autresMuettes: boolean;
  echec: boolean;
  // Augmente à chaque actualisation : la liste et la conversation ouverte se relisent alors.
  tour: number;
  actualiser: () => Promise<void>;
  // Montre un réglage de la colonne sans attendre qu'il soit enregistré.
  changer: (effet: (c: ColonneMails) => ColonneMails, boite?: string) => void;
  // `accord` : celui du client, quand la boîte est la sienne.
  copier: (accord: boolean) => Promise<void>;
  // Passe la copie de Gmail à Infomaniak.
  basculer: (quandMeme: boolean) => Promise<void>;
  // Relève une boîte chez son fournisseur, ou toutes, puis relit les copies.
  relever: (boite?: string) => Promise<void>;
  effacer: () => Promise<void>;
};

// État de la copie et compteurs, relus chaque minute tant que la page est visible.
export function useBoite(slug: string, actif: boolean, commune?: Commune): Boite {
  const [etat, setEtat] = useState<EtatBoite | null>(null);
  const [colonne, setColonne] = useState<ColonneMails | null>(null);
  const [autres, setAutres] = useState<AutreBoite[]>([]);
  const [muettes, setMuettes] = useState(false);
  const [echec, setEchec] = useState(false);
  const [tour, setTour] = useState(0);
  const monte = useRef(true);

  const avecAutres = commune !== undefined && commune.mandats.length > 0;
  const actualiser = useCallback(async () => {
    try {
      const e = await fetchEtatBoite(slug);
      retenirCopie(slug, estCopiee(e));
      const [c, a] = estCopiee(e)
        ? await Promise.all([
            fetchColonneMails(slug),
            // Sans réponse, celles déjà connues restent.
            avecAutres ? fetchAutresBoites(slug).catch(() => null) : [],
          ])
        : [null, []];
      if (!monte.current) return;
      setEtat(e);
      setColonne(c);
      if (a) setAutres(a);
      setMuettes(a === null);
      setEchec(false);
      setTour((n) => n + 1);
    } catch {
      // Ce qui est déjà affiché reste ; l'écran ne le signale que s'il n'a encore rien.
      if (monte.current) setEchec(true);
    }
  }, [slug, avecAutres]);
  const changer = useCallback(
    (effet: (c: ColonneMails) => ColonneMails, boite = slug) =>
      boite === slug
        ? setColonne((c) => c && effet(c))
        : setAutres((l) =>
            l.map((b) => (b.slug === boite ? { ...b, colonne: effet(b.colonne) } : b)),
          ),
    [slug],
  );
  const copier = useCallback(
    async (accord: boolean) => {
      const e = await copierBoite(slug, accord);
      retenirCopie(slug, estCopiee(e));
      if (monte.current) setEtat(e);
    },
    [slug],
  );
  const basculer = useCallback(
    async (quandMeme: boolean) => {
      const e = await basculerBoite(slug, quandMeme);
      if (monte.current) setEtat(e);
    },
    [slug],
  );
  const noms = useMemo(() => [slug, ...autres.map((b) => b.slug)], [slug, autres]);
  const relever = useCallback(
    async (boite?: string) => {
      const rendus = await Promise.allSettled(
        (boite ? [boite] : noms).map((b) => actualiserBoite(b)),
      );
      const ratee = rendus.find((r) => r.status === 'rejected');
      // Une boîte muette ne retient pas ce que les autres viennent de recevoir.
      if (!ratee || rendus.length > 1) await actualiser();
      if (ratee) throw ratee.reason;
    },
    [noms, actualiser],
  );
  const effacer = useCallback(async () => {
    await effacerBoite(slug);
    await actualiser();
  }, [slug, actualiser]);

  useEffect(() => {
    monte.current = true;
    if (actif) void actualiser();
    return () => {
      monte.current = false;
    };
  }, [actif, actualiser]);

  const rapide =
    estCopiee(etat) && (etat.copies === 0 || etat.bascule?.etat === 'en_cours') && !etat.erreur;
  const sansCopie = etat !== null && !estCopiee(etat);
  useEffect(() => {
    if (!actif) return;
    const siVisible = () => {
      if (document.visibilityState === 'visible') void actualiser();
    };
    // Sans copie, chaque demande ouvre la boîte chez son fournisseur : un mot de passe refusé toutes les
    // minutes finirait par la bloquer.
    const minuteur = sansCopie ? undefined : window.setInterval(siVisible, rapide ? VITE : MINUTE);
    document.addEventListener('visibilitychange', siVisible);
    return () => {
      window.clearInterval(minuteur);
      document.removeEventListener('visibilitychange', siVisible);
    };
  }, [actif, actualiser, rapide, sansCopie]);

  const { nom = '', couleur = null, mandats = AUCUN } = commune ?? {};
  // L'application refait cette liste à chaque affichage : on compare ce qu'elle dit.
  const cleMandats = JSON.stringify(mandats);
  const toutes = useMemo((): UneBoite[] => {
    if (!estCopiee(etat)) return [];
    const choisie = couleurDuClient(colonne?.libelles ?? [], mandats);
    const boites = [{ slug, nom, couleur, etat, colonne }, ...autres];
    const couleurs = couleursDesBoites(
      boites.map((b) => ({
        slug: b.slug,
        // Un client garde celle que le pilote a donnée à son libellé.
        voulue: (b.slug === slug ? null : choisie(`i:${b.slug}`)) ?? b.couleur,
      })),
    );
    return boites.map((b) => ({ ...b, couleur: couleurs.get(b.slug)! }));
  }, [slug, nom, couleur, cleMandats, etat, colonne, autres]);
  const de = useCallback((s: string) => toutes.find((b) => b.slug === s), [toutes]);

  return {
    etat,
    colonne,
    toutes,
    de,
    autresMuettes: muettes && autres.length === 0,
    echec,
    tour,
    actualiser,
    changer,
    copier,
    basculer,
    relever,
    effacer,
  };
}
