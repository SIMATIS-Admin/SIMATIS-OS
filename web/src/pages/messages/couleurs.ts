import type { LibelleMail } from '../../messages.js';

// Assez foncées pour se lire telles quelles : `teinteLibelle` ne les change presque pas.
export const COULEURS: { nom: string; fond: string | null }[] = [
  { nom: 'Bleu', fond: '#2f6fb5' },
  { nom: 'Turquoise', fond: '#0f7b8a' },
  { nom: 'Vert', fond: '#2e7d4f' },
  { nom: 'Olive', fond: '#6b7a1e' },
  { nom: 'Ocre', fond: '#96690a' },
  { nom: 'Orange', fond: '#b8500f' },
  { nom: 'Rouge', fond: '#c0392b' },
  { nom: 'Rose', fond: '#b83280' },
  { nom: 'Violet', fond: '#7a4fbf' },
  { nom: 'Indigo', fond: '#4a56c6' },
  { nom: 'Brun', fond: '#7d5a45' },
  { nom: 'Gris', fond: null },
];

// La moins portée : deux libellés neufs ne se confondent pas.
export function couleurLibre(libelles: LibelleMail[]): string | null {
  const portee = (fond: string | null) => libelles.filter((l) => l.fond === fond).length;
  return COULEURS.filter((c) => c.fond !== null).reduce((a, b) =>
    portee(b.fond) < portee(a.fond) ? b : a,
  ).fond;
}
