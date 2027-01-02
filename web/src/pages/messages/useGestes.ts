import { useCallback, useRef, useState } from 'react';
import { ApiError } from '../../api.js';
import {
  annulerGeste,
  classerMails,
  creerFiltre,
  creerLibelle,
  GESTES_MAX,
  type GesteMail,
  type LigneMail,
  type NouveauFiltreMail,
} from '../../messages.js';
import type { Fait } from './Annonce.js';
import { dit } from './gestesMails.js';
import { pluriel } from './textes.js';
import type { Boite } from './useBoite.js';
import type { Pages } from './usePages.js';

const raison = (e: unknown, sinon: string) => (e instanceof ApiError ? e.message : sinon);

// Un refus reste jusqu'à ce qu'on le ferme, et n'efface pas de quoi revenir sur ce qui a réussi.
const joindre = (avant: Fait | null, f: Fait): Fait => {
  if (!avant || (!avant.refus && !f.refus)) return f;
  if (f.refus && !f.texte) return { ...avant, refus: f.refus };
  return { refus: avant.refus, ...f };
};

export type Gestes = ReturnType<typeof useGestes>;

type Lot = { boite: string; lot: string };

// Classe des conversations, chacune dans sa boîte : l'effet se voit tout de suite, s'annonce, et
// s'annule.
export function useGestes({ actualiser, de }: Boite, couvrir: Pages['couvrir']) {
  const [fait, setFait] = useState<Fait | null>(null);
  // Heure du dernier geste annoncé : la touche Z annule le plus récent, geste ou envoi.
  const le = useRef(0);
  const annoncer = useCallback((f: Fait) => {
    le.current = Date.now();
    setFait((avant) => joindre(avant, f));
  }, []);

  // Ce qu'une boîte refuse, avec son nom quand il y en a plusieurs.
  const refuser = useCallback(
    (boite: string, seule: boolean, e: unknown, sinon: string) =>
      `${seule ? '' : `${de(boite)?.nom ?? boite} : `}${raison(e, sinon)}`,
    [de],
  );
  const annuler = useCallback(
    async (lots: Lot[]): Promise<Fait> => {
      const boites = [...new Set(lots.map((l) => l.boite))];
      const refus: string[] = [];
      let annules = 0;
      for (const boite of boites)
        try {
          // Du dernier au premier : chacun remet ce qu'il avait trouvé.
          for (const { lot } of lots.filter((l) => l.boite === boite).reverse())
            await annulerGeste(boite, lot);
          annules += 1;
        } catch (e) {
          refus.push(refuser(boite, boites.length === 1, e, 'Ce geste n’a pas pu être annulé.'));
        }
      void actualiser();
      return {
        texte: annules > 0 ? 'C’est annulé.' : '',
        ...(refus.length > 0 ? { refus: refus.join(' ') } : {}),
      };
    },
    [actualiser, refuser],
  );

  // `muet` : l'OS l'a fait de lui-même, le pilote n'a rien demandé. `vers` : le libellé où il a rangé.
  const faire = useCallback(
    async (
      lignes: LigneMail[],
      geste: GesteMail,
      muet = false,
      vers?: string,
    ): Promise<boolean> => {
      const lots: Lot[] = [];
      let faits = 0;
      const refusees = new Map<string, string>();
      const boites = [...new Set(lignes.map((l) => l.boite))];
      const paquets = boites.flatMap((boite) => {
        const siennes = lignes.filter((l) => l.boite === boite).map((l) => l.id);
        return Array.from({ length: Math.ceil(siennes.length / GESTES_MAX) }, (_, i) => ({
          boite,
          ids: siennes.slice(i * GESTES_MAX, (i + 1) * GESTES_MAX),
        }));
      });
      // Couverts tous ensemble : un grand choix ne quitte pas la liste par morceaux.
      const enCours = paquets.map((p) => ({ ...p, finir: couvrir(p.ids, geste) }));
      for (const { boite, ids, finir } of enCours) {
        // Une boîte qui a refusé n'est plus sollicitée ; les autres continuent.
        if (refusees.has(boite)) {
          finir(false);
          continue;
        }
        try {
          const r = await classerMails(boite, ids, geste);
          lots.push({ boite, lot: r.lot });
          faits += r.faits;
          finir(true);
        } catch (e) {
          finir(false);
          const sinon = 'Votre geste n’a pas été enregistré. Réessayez dans un instant.';
          refusees.set(boite, refuser(boite, boites.length === 1, e, sinon));
        }
      }
      const refus = refusees.size > 0 ? [...refusees.values()].join(' ') : undefined;
      void actualiser();
      if (!muet) {
        const texte = faits > 0 ? dit(geste, faits, new Date(), vers) : '';
        // Une étoile se voit : elle laisse en place ce qui s'annule encore.
        if (texte || refus !== undefined)
          annoncer({
            texte,
            ...(refus === undefined ? {} : { refus }),
            ...(lots.length > 0 ? { annuler: () => annuler(lots) } : {}),
          });
      }
      return refus === undefined;
    },
    [couvrir, actualiser, annoncer, annuler, refuser],
  );

  const creer = useCallback(
    async (boite: string, nom: string, fond: string | null) =>
      (await creerLibelle(boite, { nom, fond })).id,
    [],
  );
  // Un refus se dit dans la fenêtre du filtre, qui garde la saisie.
  const filtrer = useCallback(
    async (boite: string, filtre: NouveauFiltreMail) => {
      const { lot, faits } = await creerFiltre(boite, filtre);
      void actualiser();
      const classees = pluriel(
        faits,
        'conversation déjà reçue classée',
        'conversations déjà reçues classées',
      );
      annoncer({
        texte: faits > 0 ? `Filtre créé, et ${classees}.` : 'Filtre créé.',
        annuler: () => annuler([{ boite, lot }]),
      });
    },
    [actualiser, annoncer, annuler],
  );

  return {
    fait,
    le,
    annoncer,
    faire,
    creer,
    filtrer,
    // Revient sur ce qui est annoncé.
    revenir: async () => {
      const revenir = fait?.annuler;
      if (!revenir) return;
      setFait(null);
      const suite = await revenir();
      if (suite) annoncer(suite);
    },
    fini: useCallback(() => setFait(null), []),
  };
}
