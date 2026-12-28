import { eq } from 'drizzle-orm';
import { contacts, entreprises } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';

export type ClientNomme = { contactId?: string; entrepriseId?: string };

// Mots séparés par une espace, sans accent ni casse ; une espace de chaque côté, pour ne trouver que
// des mots entiers.
const mots = (t: string) =>
  ` ${t
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;

// Un nom d'un ou deux caractères se confondrait avec un mot courant.
const COURT = 3;
const nommes = <T extends { nom: string }>(texte: string, l: T[]) =>
  l.filter((x) => {
    const nom = mots(x.nom);
    return nom.trim().length >= COURT && texte.includes(nom);
  });

// La personne, sinon l'entreprise, nommée en toutes lettres dans un texte. Deux du même nom : aucune,
// le pilote choisira.
export async function clientNomme(tx: Tx, texte: string): Promise<ClientNomme> {
  const t = mots(texte);
  const personnes = nommes(
    t,
    await tx
      .select({ id: contacts.id, nom: contacts.nom })
      .from(contacts)
      .where(eq(contacts.instanceId, currentInstance)),
  ).filter((c) => c.nom.trim().includes(' '));
  if (personnes.length === 1) return { contactId: personnes[0]!.id };
  const societes = nommes(
    t,
    await tx
      .select({ id: entreprises.id, nom: entreprises.nom })
      .from(entreprises)
      .where(eq(entreprises.instanceId, currentInstance)),
  );
  return societes.length === 1 ? { entrepriseId: societes[0]!.id } : {};
}
