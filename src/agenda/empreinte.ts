import { createHash } from 'node:crypto';
import type { LigneEvenement } from './schema.js';
import type { Personne } from './types.js';

export type Visible = Pick<
  LigneEvenement,
  'titre' | 'debut' | 'fin' | 'journee' | 'lieu' | 'description' | 'lienVisio' | 'rappelMin'
> & { invites: Personne[] };
// Ce que Marc a sous les yeux. Une réponse d'invité, elle, ne gêne pas un geste.
export const empreinte = (e: Visible): string =>
  createHash('sha256')
    .update(
      JSON.stringify([
        e.titre,
        e.debut,
        e.fin,
        e.journee,
        e.lieu ?? null,
        e.description ?? null,
        e.lienVisio ?? null,
        e.rappelMin ?? null,
        e.invites.map((i) => i.adresse).sort(),
      ]),
    )
    .digest('base64url')
    .slice(0, 16);
