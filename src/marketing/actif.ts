import type { Instance } from '../instances/schema.js';

export const marketingActif = (instance: Instance) =>
  instance.type === 'propre' && (instance.config.modules ?? []).includes('marketing');
