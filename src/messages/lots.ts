import { randomUUID } from 'node:crypto';
import type { Avant } from './gestes.js';

const GARDER = 10 * 60_000;
const LOTS_MAX = 100;

// `filtre` : créé par le même geste, il part avec lui.
export type Lot = { avant: Avant; filtre?: string | undefined };
export type Lots<T = Lot> = {
  garder: (instanceId: string, lot: T) => string;
  // Un lot ne s'annule qu'une fois, et dans son espace.
  prendre: (instanceId: string, id: string) => T | null;
  // Le même, sans le consommer.
  voir: (instanceId: string, id: string) => T | null;
  lister: (instanceId: string) => { id: string; lot: T }[];
};

// De quoi annuler, le temps que l'écran le propose. Perdu au redémarrage : le geste, lui, reste.
export function creerLots<T extends object = Lot>(garder = GARDER): Lots<T> {
  const lots = new Map<string, { lot: T; instanceId: string; jusqua: number }>();
  const voir = (instanceId: string, id: string) => {
    const garde = lots.get(id);
    return garde?.instanceId === instanceId ? garde.lot : null;
  };
  return {
    garder(instanceId, lot) {
      const maintenant = Date.now();
      for (const [cle, l] of lots)
        if (l.jusqua < maintenant || lots.size >= LOTS_MAX) lots.delete(cle);
      const id = randomUUID();
      lots.set(id, { lot, instanceId, jusqua: maintenant + garder });
      return id;
    },
    prendre(instanceId, id) {
      const lot = voir(instanceId, id);
      if (lot) lots.delete(id);
      return lot;
    },
    voir,
    lister: (instanceId) =>
      [...lots].flatMap(([id, l]) =>
        l.instanceId === instanceId && l.jusqua > Date.now() ? [{ id, lot: l.lot }] : [],
      ),
  };
}
