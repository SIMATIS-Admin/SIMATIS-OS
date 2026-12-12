import type { Database } from '../db.js';
import { publierTous, type SiteDeps } from './partage.js';
import { releverRetours, type BilanRetours } from './partage-retours.js';

export type PartageResultat = BilanRetours & { publies: number; effaces: number; aBlanc: number };

// Toutes les 5 minutes : les retours du client d'abord (une décision de Marc ou un avancement
// change la page), puis la publication des pages à jour.
export function startPartagePlan(
  db: Database,
  deps: SiteDeps & {
    tickMs?: number;
    onResult?: (r: PartageResultat) => void;
    onError?: (error: unknown) => void;
  },
): () => void {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    void (async () => {
      const surErreur = (e: unknown) => deps.onError?.(e);
      const retours = await releverRetours(db, deps, new Date(), surErreur);
      const pub = await publierTous(db, deps, new Date(), surErreur);
      deps.onResult?.({ ...retours, ...pub });
    })()
      .catch((error: unknown) => deps.onError?.(error))
      .finally(() => {
        running = false;
      });
  };
  const timer = setInterval(tick, deps.tickMs ?? 5 * 60_000);
  tick();
  return () => clearInterval(timer);
}
