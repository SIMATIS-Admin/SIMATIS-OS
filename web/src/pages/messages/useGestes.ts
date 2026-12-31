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

// Classe des conversations : l'effet se voit tout de suite, s'annonce, et s'annule.
export function useGestes(slug: string, { actualiser }: Boite, couvrir: Pages['couvrir']) {
  const [fait, setFait] = useState<Fait | null>(null);
  // Heure du dernier geste annoncé : la touche Z annule le plus récent, geste ou envoi.
  const le = useRef(0);
  const annoncer = useCallback((f: Fait) => {
    le.current = Date.now();
    setFait((avant) => joindre(avant, f));
  }, []);

  const annuler = useCallback(
    async (lots: string[]): Promise<Fait> => {
      try {
        // Du dernier au premier : chacun remet ce qu'il avait trouvé.
        for (const lot of [...lots].reverse()) await annulerGeste(slug, lot);
        return { texte: 'C’est annulé.' };
      } catch (e) {
        return { texte: '', refus: raison(e, 'Ce geste n’a pas pu être annulé.') };
      } finally {
        void actualiser();
      }
    },
    [slug, actualiser],
  );

  // `muet` : l'OS l'a fait de lui-même, le pilote n'a rien demandé. `vers` : le libellé où il a rangé.
  const faire = useCallback(
    async (
      lignes: LigneMail[],
      geste: GesteMail,
      muet = false,
      vers?: string,
    ): Promise<boolean> => {
      const lots: string[] = [];
      let faits = 0;
      let refus: string | undefined;
      const paquets = Array.from({ length: Math.ceil(lignes.length / GESTES_MAX) }, (_, i) =>
        lignes.slice(i * GESTES_MAX, (i + 1) * GESTES_MAX).map((l) => l.id),
      );
      // Couverts tous ensemble : un grand choix ne quitte pas la liste par morceaux.
      const enCours = paquets.map((ids) => ({ ids, finir: couvrir(ids, geste) }));
      for (const { ids, finir } of enCours) {
        if (refus !== undefined) {
          finir(false);
          continue;
        }
        try {
          const r = await classerMails(slug, ids, geste);
          lots.push(r.lot);
          faits += r.faits;
          finir(true);
        } catch (e) {
          finir(false);
          refus = raison(e, 'Votre geste n’a pas été enregistré. Réessayez dans un instant.');
        }
      }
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
    [slug, couvrir, actualiser, annoncer, annuler],
  );

  const creer = useCallback(
    async (nom: string, fond: string | null) => (await creerLibelle(slug, { nom, fond })).id,
    [slug],
  );
  // Un refus se dit dans la fenêtre du filtre, qui garde la saisie.
  const filtrer = useCallback(
    async (filtre: NouveauFiltreMail) => {
      const { lot, faits } = await creerFiltre(slug, filtre);
      void actualiser();
      const classees = pluriel(
        faits,
        'conversation déjà reçue classée',
        'conversations déjà reçues classées',
      );
      annoncer({
        texte: faits > 0 ? `Filtre créé, et ${classees}.` : 'Filtre créé.',
        annuler: () => annuler([lot]),
      });
    },
    [slug, actualiser, annoncer, annuler],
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
