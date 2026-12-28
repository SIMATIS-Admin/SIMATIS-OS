// Ce qui attend une décision ailleurs que dans les tâches : les entrées de l'Inbox du périmètre et
// les mails à répondre de la boîte du pilote. Mêmes règles que leurs écrans, donc mêmes nombres.
import type { OrigineSujet, TypeSujet } from '../inbox/schema.js';

export type NatureEntree = 'visio' | 'linkedin' | 'test' | TypeSujet;
export type AttenteCockpit = {
  inbox: {
    n: number;
    natures: Partial<Record<NatureEntree, number>>;
    // Entrées dont Claude propose déjà le rangement.
    proposees: number;
  };
  mails: { n: number; noms: string[] };
};
export type EntreeOuverte = { type: TypeSujet; origine: OrigineSujet; proposee: boolean };

// L'origine en dit parfois plus que le type : un message LinkedIn est rangé comme un mail à répondre.
function natureEntree({ type, origine }: EntreeOuverte): NatureEntree {
  if (origine === 'linkedin') return 'linkedin';
  if (origine === 'test-vma') return 'test';
  return type === 'compte_rendu' && origine === 'os' ? 'visio' : type;
}

export function compterEntrees(entrees: EntreeOuverte[]): AttenteCockpit['inbox'] {
  const natures: AttenteCockpit['inbox']['natures'] = {};
  for (const e of entrees) {
    const nature = natureEntree(e);
    natures[nature] = (natures[nature] ?? 0) + 1;
  }
  return { n: entrees.length, natures, proposees: entrees.filter((e) => e.proposee).length };
}
