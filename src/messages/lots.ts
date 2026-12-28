import { randomUUID } from 'node:crypto';
import type { Avant } from './gestes.js';

const GARDER = 10 * 60_000;
const LOTS_MAX = 100;

// `filtre` : créé par le même geste, il part avec lui.
export type Lot = { avant: Avant; filtre?: string | undefined };
export type Lots = {
  garder: (instanceId: string, lot: Lot) => string;
  // Un lot ne s'annule qu'une fois, et dans son espace.
  prendre: (instanceId: string, id: string) => Lot | null;
};

// De quoi annuler, le temps que l'écran le propose. Perdu au redémarrage : le geste, lui, reste.
export function creerLots(): Lots {
  const lots = new Map<string, Lot & { instanceId: string; jusqua: number }>();
  return {
    garder(instanceId, lot) {
      const maintenant = Date.now();
      for (const [cle, l] of lots)
        if (l.jusqua < maintenant || lots.size >= LOTS_MAX) lots.delete(cle);
      const id = randomUUID();
      lots.set(id, { ...lot, instanceId, jusqua: maintenant + GARDER });
      return id;
    },
    prendre(instanceId, id) {
      const lot = lots.get(id);
      if (!lot || lot.instanceId !== instanceId) return null;
      lots.delete(id);
      return lot;
    },
  };
}
