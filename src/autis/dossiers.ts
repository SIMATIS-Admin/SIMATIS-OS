import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ecrireAtomique, ErreurAutis } from './store.js';

export type DossierAutis = { id: string; nom: string; parentId: string | null };
export type DossiersAutis = { revision: number; dossiers: DossierAutis[]; nomAccueil?: string };
export const VERROU_DOSSIERS = '00000000-0000-4000-8000-000000000001';
export async function lireDossiers(dossier: string): Promise<DossiersAutis> {
  try {
    return JSON.parse(await readFile(path.join(dossier, 'dossiers.json'), 'utf8')) as DossiersAutis;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { revision: 0, dossiers: [] };
    throw e;
  }
}
export function verifierArbre(dossiers: DossierAutis[], nomAccueil = 'À trier') {
  const ids = new Set(dossiers.map((d) => d.id));
  if (ids.size !== dossiers.length) throw new ErreurAutis('Ces dossiers existent déjà.');
  const noms = new Set<string>([`:${nomAccueil.normalize('NFC').toLocaleLowerCase('fr')}`]);
  for (const dossier of dossiers) {
    const cle = `${dossier.parentId ?? ''}:${dossier.nom.normalize('NFC').toLocaleLowerCase('fr')}`;
    if (noms.has(cle)) throw new ErreurAutis('Un dossier porte déjà ce nom à cet endroit.');
    noms.add(cle);
    const vus = new Set([dossier.id]);
    let parent = dossier.parentId;
    while (parent) {
      if (!ids.has(parent)) throw new ErreurAutis('Le dossier parent n’existe plus.', 409);
      if (vus.has(parent))
        throw new ErreurAutis('Un dossier ne peut pas contenir son propre parent.');
      vus.add(parent);
      parent = dossiers.find((d) => d.id === parent)!.parentId;
    }
  }
}
export async function ecrireDossiers(dossier: string, etat: DossiersAutis) {
  await ecrireAtomique(path.join(dossier, 'dossiers.json'), JSON.stringify(etat));
}
