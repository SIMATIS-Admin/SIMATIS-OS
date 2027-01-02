import { useMemo } from 'react';
import { ApiError } from '../../api.js';
import {
  creerSection,
  modifierLibelle,
  modifierSection,
  ordonnerSections,
  supprimerSection,
  type ColonneMails,
  type LibelleMail,
  type SectionMail,
} from '../../messages.js';
import type { Fait } from './Annonce.js';
import { nomEntier } from './Colonne.js';
import { pluriel } from './textes.js';
import type { Boite } from './useBoite.js';

const raison = (e: unknown) =>
  e instanceof ApiError ? e.message : 'Rien n’a été enregistré. Réessayez dans un instant.';

// Les guillemets ne se séparent pas de leur nom en bout de ligne.
const cite = (nom: string) => `«\u00a0${nom}\u00a0»`;

export type Sections = ReturnType<typeof useSections>;

// Les groupes de la colonne d'une boîte (`slug`) : l'effet se voit tout de suite, un refus rend ce qu'il y avait.
export function useSections(
  slug: string,
  {
    colonne,
    changer,
    actualiser,
  }: Pick<Boite, 'changer' | 'actualiser'> & {
    colonne: ColonneMails | null;
  },
  annoncer: (f: Fait) => void,
) {
  return useMemo(() => {
    const regler = async (
      effet: (c: ColonneMails) => ColonneMails,
      envoyer: () => Promise<unknown>,
    ): Promise<boolean> => {
      changer(effet, slug);
      try {
        await envoyer();
        return true;
      } catch (e) {
        annoncer({ texte: '', refus: raison(e) });
        void actualiser();
        return false;
      }
    };
    const mettre = (l: LibelleMail, sectionId: string) =>
      regler(
        (c) => ({
          ...c,
          libelles: c.libelles.map((x) => (x.id === l.id ? { ...x, sectionId } : x)),
        }),
        () => modifierLibelle(slug, l.id, { sectionId }),
      );
    return {
      liste: colonne?.sections ?? [],
      plier: (s: SectionMail, pliee: boolean) =>
        regler(
          (c) => ({ ...c, sections: c.sections.map((x) => (x.id === s.id ? { ...x, pliee } : x)) }),
          () => modifierSection(slug, s.id, { pliee }),
        ),
      ordonner: (ids: string[]) =>
        regler(
          (c) => ({
            ...c,
            sections: [...c.sections].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)),
          }),
          () => ordonnerSections(slug, ids),
        ),
      deplacer: async (l: LibelleMail, vers: SectionMail) => {
        const avant = l.sectionId;
        if (avant === vers.id || !(await mettre(l, vers.id))) return;
        annoncer({
          texte: `${cite(nomEntier(l.nom))} rangé dans ${cite(vers.nom)}.`,
          annuler: async () => ((await mettre(l, avant)) ? { texte: 'C’est annulé.' } : undefined),
        });
      },
      supprimer: async (s: SectionMail, contient: number, autres: string) => {
        const fait = await regler(
          (c) => ({ ...c, sections: c.sections.filter((x) => x.id !== s.id) }),
          () => supprimerSection(slug, s.id),
        );
        if (!fait) return;
        await actualiser();
        const suite =
          contient > 0
            ? ` ${contient > 1 ? `Ses ${pluriel(contient, 'libellé', 'libellés')} sont` : 'Son libellé est'} dans ${cite(autres)}.`
            : '';
        annoncer({ texte: `Section ${cite(s.nom)} supprimée.${suite}` });
      },
      // Un refus de ces deux-là se dit sous le nom, qui garde la saisie.
      creer: async (nom: string, apres: string) => {
        const { id } = await creerSection(slug, { nom, apres });
        await actualiser();
        return id;
      },
      renommer: async (s: SectionMail, nom: string) => {
        await modifierSection(slug, s.id, { nom });
        await actualiser();
      },
    };
  }, [slug, colonne, changer, actualiser, annoncer]);
}
