import { and, eq, isNull } from 'drizzle-orm';
import type { Executor } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { separerNom } from './nom-contact.js';
import { contacts } from './schema.js';

// Reprise des contacts qui n'ont ni prénom ni nom de famille : on sépare ceux dont l'ordre est sûr
// (« Jeanne DUPONT »), on liste les autres sans rien deviner. Ne touche jamais un contact déjà
// séparé : on peut la relancer.
export async function separerContacts(db: Executor, instance: Instance, appliquer: boolean) {
  return withInstance(db, instance.id, async (tx) => {
    const sansSeparation = await tx
      .select({ id: contacts.id, nom: contacts.nom })
      .from(contacts)
      .where(
        and(
          eq(contacts.instanceId, currentInstance),
          isNull(contacts.prenom),
          isNull(contacts.nomFamille),
        ),
      );
    const douteux: string[] = [];
    let separes = 0;
    for (const c of sansSeparation) {
      const s = separerNom(c.nom);
      if (!s) {
        douteux.push(c.nom);
        continue;
      }
      separes += 1;
      if (appliquer)
        await tx
          .update(contacts)
          .set({ prenom: s.prenom, nomFamille: s.nomFamille })
          .where(and(eq(contacts.instanceId, currentInstance), eq(contacts.id, c.id)));
    }
    return { separes, douteux };
  });
}
