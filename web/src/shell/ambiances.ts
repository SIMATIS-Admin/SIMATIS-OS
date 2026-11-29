export const AMBIANCE_KEY = 'simatis.ambiance';

export const AMBIANCES = [
  { id: 'classique', nom: 'Classique' },
  { id: 'vice-sunset', nom: 'Vice Sunset' },
  { id: 'mont-blanc-hiver', nom: 'Mont Blanc Hiver' },
  { id: 'mont-blanc-ete', nom: 'Mont Blanc Été' },
] as const;

export type AmbianceId = (typeof AMBIANCES)[number]['id'];

export function ambianceValide(value: unknown): value is AmbianceId {
  return AMBIANCES.some((ambiance) => ambiance.id === value);
}

export function lireAmbiance(): AmbianceId {
  try {
    const value = localStorage.getItem(AMBIANCE_KEY);
    return ambianceValide(value) ? value : 'classique';
  } catch {
    return 'classique';
  }
}
