import type { Database } from '../db.js';
import type { Instance } from '../instances/schema.js';
import { listInstances } from '../instances/service.js';
import { aUneBoite } from './boite.js';

// Un travail régulier, un espace à la fois pour lui-même mais tous ensemble : une boîte qui tarde ou
// tombe en panne ne retient pas celles des autres. Rend de quoi l'arrêter ; l'arrêt attend la fin de
// ce qui est commencé.
export function parEspace(
  db: Database,
  faire: (instance: Instance) => Promise<unknown>,
  o: { everyMs: number; onError: (erreur: unknown, slug: string) => void },
): () => Promise<void> {
  const enCours = new Map<string, Promise<void>>();
  let arrete = false;
  const tourner = async () => {
    const espaces = (await listInstances(db)).filter(aUneBoite);
    if (arrete) return;
    for (const instance of espaces) {
      const { id, slug } = instance;
      if (enCours.has(id)) continue;
      const tour = faire(instance)
        .then(
          () => undefined,
          (e: unknown) => o.onError(e, slug),
        )
        .finally(() => void enCours.delete(id));
      enCours.set(id, tour);
    }
  };
  const timer = setInterval(() => {
    tourner().catch((e: unknown) => o.onError(e, ''));
  }, o.everyMs);
  return async () => {
    arrete = true;
    clearInterval(timer);
    await Promise.all(enCours.values());
  };
}
