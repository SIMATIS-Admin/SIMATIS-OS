import { and, asc, eq, sql } from 'drizzle-orm';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { verrouiller } from './gestes.js';
import { NomRefuse } from './libelles.js';
import { mailSections } from './schema.js';

export type Section = Pick<typeof mailSections.$inferSelect, 'id' | 'nom' | 'pliee' | 'role'>;

const NOM_MAX = 60;
const deLInstance = eq(mailSections.instanceId, currentInstance);

export const listerSections = (tx: Tx): Promise<Section[]> =>
  tx
    .select({
      id: mailSections.id,
      nom: mailSections.nom,
      pliee: mailSections.pliee,
      role: mailSections.role,
    })
    .from(mailSections)
    .where(deLInstance)
    .orderBy(asc(mailSections.ordre), asc(mailSections.createdAt));

// Celles d'une boîte neuve. Une boîte déjà là garde les siennes, supprimées comprises.
export async function ouvrirSections(tx: Tx, boiteId: string): Promise<void> {
  const commune = { instanceId: currentInstance, boiteId };
  await tx.insert(mailSections).values([
    { ...commune, nom: 'Clients', ordre: 0, role: 'clients' },
    { ...commune, nom: 'Autres', ordre: 1, role: 'autres' },
    { ...commune, nom: 'Archives', ordre: 2, role: 'archives', pliee: true },
  ]);
}

const ranger = async (tx: Tx, ids: string[]) => {
  for (const [ordre, id] of ids.entries())
    await tx
      .update(mailSections)
      .set({ ordre })
      .where(and(deLInstance, eq(mailSections.id, id)));
};

const nomDeSection = (saisie: string, voisines: Section[]): string => {
  const nom = saisie.replace(/\s+/g, ' ').trim();
  if (!nom) throw new NomRefuse('Donnez un nom à cette section.');
  if (nom.length > NOM_MAX) throw new NomRefuse(`Ce nom dépasse ${NOM_MAX} caractères.`);
  if (voisines.some((s) => s.nom.toLowerCase() === nom.toLowerCase()))
    throw new NomRefuse('Cette section existe déjà.');
  return nom;
};

// `apres` : la section sous laquelle elle se place ; sinon, tout en bas.
export async function creerSection(
  tx: Tx,
  o: { nom: string; apres?: string | undefined },
): Promise<{ id: string }> {
  const boite = await verrouiller(tx);
  if (!boite) throw new NomRefuse('Votre boîte n’est pas encore copiée.');
  const la = await listerSections(tx);
  const nom = nomDeSection(o.nom, la);
  const [cree] = await tx
    .insert(mailSections)
    .values({ instanceId: currentInstance, boiteId: boite.id, nom, ordre: la.length })
    .returning({ id: mailSections.id });
  const ids = la.map((s) => s.id);
  const devant = o.apres === undefined ? -1 : ids.indexOf(o.apres);
  ids.splice(devant < 0 ? ids.length : devant + 1, 0, cree!.id);
  await ranger(tx, ids);
  return cree!;
}

export async function modifierSection(
  tx: Tx,
  id: string,
  o: { nom?: string | undefined; pliee?: boolean | undefined },
): Promise<boolean> {
  await verrouiller(tx);
  const la = await listerSections(tx);
  if (!la.some((s) => s.id === id)) return false;
  const nom =
    o.nom === undefined
      ? undefined
      : nomDeSection(
          o.nom,
          la.filter((s) => s.id !== id),
        );
  await tx
    .update(mailSections)
    .set({
      ...(nom === undefined ? {} : { nom }),
      ...(o.pliee === undefined ? {} : { pliee: o.pliee }),
      updatedAt: sql`now()`,
    })
    .where(and(deLInstance, eq(mailSections.id, id)));
  return true;
}

// Une section créée entre-temps sur un autre écran, absente de `ids`, passe après les autres.
export async function ordonnerSections(tx: Tx, ids: string[]): Promise<void> {
  await verrouiller(tx);
  const la = (await listerSections(tx)).map((s) => s.id);
  await ranger(tx, [
    ...ids.filter((id) => la.includes(id)),
    ...la.filter((id) => !ids.includes(id)),
  ]);
}

// Ses libellés passent sous « Autres », qui ne se supprime pas.
export async function supprimerSection(tx: Tx, id: string): Promise<boolean> {
  await verrouiller(tx);
  const retirees = await tx
    .delete(mailSections)
    .where(
      and(
        deLInstance,
        eq(mailSections.id, id),
        sql`${mailSections.role} is distinct from 'autres'`,
      ),
    )
    .returning({ id: mailSections.id });
  return retirees.length > 0;
}
