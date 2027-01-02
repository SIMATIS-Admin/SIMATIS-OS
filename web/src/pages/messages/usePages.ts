import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchPageMails,
  type FiltreMails,
  type GesteMail,
  type LigneMail,
  type PageMails,
  type VueMails,
} from '../../messages.js';
import { dansLaVue, effet } from './gestesMails.js';

export type DemandeListe = {
  vue: VueMails;
  filtre: FiltreMails;
  q: string;
  // Une seule boîte ; absente : toutes celles que l'espace montre.
  boite?: string | undefined;
};
// Un geste montré avant que la liste relue ne le montre. `tenu` : le serveur l'a enregistré.
type Couche = { ids: ReadonlySet<string>; geste: GesteMail; tenu: boolean };
type Lue = { cle: string; page: PageMails | null; pages: number; echec: boolean };
export type Pages = {
  page: PageMails | null;
  echec: boolean;
  echecSuite: boolean;
  // Dans l'ordre affiché.
  ordre: LigneMail[];
  recharger: () => void;
  suivante: () => void;
  // Montre un geste sans attendre. À la réponse, `finir` dit s'il tient ou s'il se défait.
  couvrir: (ids: string[], geste: GesteMail) => (tenu: boolean) => void;
};

const toutes = (p: PageMails) => [...p.revenues, ...p.aRepondre, ...p.lignes];

const reunir = (a: PageMails, b: PageMails): PageMails => {
  const deja = new Set(toutes(a).map((l) => l.id));
  return {
    revenues: a.revenues,
    aRepondre: a.aRepondre,
    lignes: [...a.lignes, ...b.lignes.filter((l) => !deja.has(l.id))],
    suite: b.suite,
  };
};

// Pages chargées d'une liste. `tour` change : toutes sont relues, sans rien vider à l'écran.
export function usePages(
  slug: string,
  { vue, filtre, q, boite }: DemandeListe,
  actif: boolean,
  tour: number,
): Pages {
  const cle = JSON.stringify([slug, vue, filtre, q, boite]);
  const [lue, setLue] = useState<Lue>({ cle: '', page: null, pages: 0, echec: false });
  const [echecSuite, setEchecSuite] = useState(false);
  // Seule la dernière demande a le droit d'écrire : changer de dossier annule la précédente.
  const jeton = useRef(0);
  const enSuite = useRef(false);
  const courante = lue.cle === cle ? lue : null;
  const pages = useRef(1);
  pages.current = Math.max(1, courante?.pages ?? 1);
  const couches = useRef<Couche[]>([]);
  const [version, redessiner] = useState(0);

  const charger = useCallback(
    async (combien: number) => {
      const mien = ++jeton.current;
      // Cette relecture part après leur réponse : ce qu'elle rend les contient déjà.
      const contenues = couches.current.filter((c) => c.tenu);
      try {
        let page = await fetchPageMails(slug, { vue, filtre, q, boite });
        let nb = 1;
        while (page.suite && nb < combien) {
          page = reunir(
            page,
            await fetchPageMails(slug, { vue, filtre, q, boite, suite: page.suite }),
          );
          nb += 1;
        }
        if (mien !== jeton.current) return;
        couches.current = couches.current.filter((c) => !contenues.includes(c));
        setLue({ cle, page, pages: nb, echec: false });
        redessiner((n) => n + 1);
      } catch {
        if (mien === jeton.current)
          setLue((l) => (l.cle === cle && l.page ? l : { cle, page: null, pages: 0, echec: true }));
      }
    },
    [slug, vue, filtre, q, boite, cle],
  );

  const tourLu = useRef(tour);
  useEffect(() => {
    if (!actif) return;
    enSuite.current = false;
    setEchecSuite(false);
    tourLu.current = tour;
    void charger(1);
    // Le tour a son propre effet : il ne doit pas revenir à la première page.
  }, [actif, charger]);
  useEffect(() => {
    if (!actif || tourLu.current === tour || enSuite.current) return;
    tourLu.current = tour;
    void charger(pages.current);
  }, [actif, tour, charger]);

  const suite = courante?.page?.suite;
  const suivante = useCallback(() => {
    if (!suite || enSuite.current) return;
    enSuite.current = true;
    setEchecSuite(false);
    const mien = ++jeton.current;
    fetchPageMails(slug, { vue, filtre, q, boite, suite })
      .then(
        (page) => {
          if (mien !== jeton.current) return;
          setLue((l) => (l.page ? { ...l, page: reunir(l.page, page), pages: l.pages + 1 } : l));
        },
        () => mien === jeton.current && setEchecSuite(true),
      )
      .finally(() => {
        enSuite.current = false;
      });
  }, [slug, vue, filtre, q, boite, suite]);

  const couvrir = useCallback((ids: string[], geste: GesteMail) => {
    const couche: Couche = { ids: new Set(ids), geste, tenu: false };
    couches.current = [...couches.current, couche];
    redessiner((n) => n + 1);
    return (tenu: boolean) => {
      if (tenu) couche.tenu = true;
      else couches.current = couches.current.filter((c) => c !== couche);
      redessiner((n) => n + 1);
    };
  }, []);
  const brute = courante?.page ?? null;
  const page = useMemo((): PageMails | null => {
    if (!brute || couches.current.length === 0) return brute;
    const maintenant = new Date();
    const montrer = (lignes: LigneMail[]) =>
      lignes.flatMap((l) => {
        const siennes = couches.current.filter((c) => c.ids.has(l.id));
        if (siennes.length === 0) return [l];
        const apres = siennes.reduce((x, c) => effet(x, c.geste), l);
        return dansLaVue(apres, { vue, filtre, q }, maintenant) ? [apres] : [];
      });
    return {
      ...brute,
      revenues: montrer(brute.revenues),
      aRepondre: montrer(brute.aRepondre),
      lignes: montrer(brute.lignes),
    };
    // `version` : les couches ne sont pas un état, elles le disent en changeant ce numéro.
  }, [brute, version, vue, filtre, q]);
  return {
    page,
    echec: courante?.echec ?? false,
    echecSuite,
    ordre: page ? toutes(page) : [],
    recharger: () => {
      setLue({ cle: '', page: null, pages: 0, echec: false });
      void charger(1);
    },
    suivante,
    couvrir,
  };
}
