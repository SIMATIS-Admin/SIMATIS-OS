import { and, eq } from 'drizzle-orm';
import { MESSAGERIES } from '../connecteurs/messagerie.js';
import { connexions } from '../connexions/schema.js';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { perimetre } from '../instances/service.js';
import { messagerieDeLecture } from '../messages/messagerie.js';
import { loadInstanceSecrets } from '../secrets.js';
import { sujets } from './schema.js';

export const CONTENU_MAX = 20_000;

export type LireFil = (threadId: string) => Promise<string | null>;

// Le fil de messagerie d'une entrée « mail à répondre » déposée par la routine (clé « gmail:… »).
export const filDuSujet = (s: {
  type: string;
  origine: string;
  sourceId: string | null;
}): string | null =>
  s.type === 'mail_a_repondre' && s.origine === 'messagerie'
    ? (/^gmail:(.+)$/.exec(s.sourceId ?? '')?.[1] ?? null)
    : null;

// La boîte de l'espace courant, ou rien : pas de connexion, boîte qui ne lit pas un fil seul.
export async function lecteurDeFil(
  tx: Tx,
  instance: Instance,
  secretsDir: string,
): Promise<LireFil | null> {
  const [c] = await tx
    .select()
    .from(connexions)
    .where(and(eq(connexions.instanceId, currentInstance), eq(connexions.kind, 'messagerie')));
  if (!c || c.etat === 'non_configuree' || !MESSAGERIES.includes(c.fournisseur)) return null;
  const boite = await messagerieDeLecture({
    lire: (fn) => fn(tx),
    fournisseur: c.fournisseur,
    instance,
    secrets: await loadInstanceSecrets(secretsDir, instance.slug),
  });
  return boite.texteFil ? (id) => boite.texteFil!(id) : null;
}

// Garde dans l'entrée le message entier. Ne bloque jamais : une boîte muette laisse l'entrée
// telle quelle. `updatedAt` ne bouge pas, pour que le tri ne relise pas l'entrée.
export async function garderContenu(
  tx: Tx,
  sujetId: string,
  lecteur: () => Promise<LireFil | null>,
): Promise<boolean> {
  const [s] = await tx
    .select()
    .from(sujets)
    .where(and(eq(sujets.instanceId, currentInstance), eq(sujets.id, sujetId)));
  if (!s || s.contenu) return false;
  const fil = filDuSujet(s);
  if (!fil) return false;
  let texte: string | null;
  try {
    texte = (await (await lecteur())?.(fil)) ?? null;
  } catch {
    return false;
  }
  if (!texte) return false;
  await tx
    .update(sujets)
    .set({ contenu: texte.slice(0, CONTENU_MAX) })
    .where(and(eq(sujets.instanceId, currentInstance), eq(sujets.id, sujetId)));
  return true;
}

// Depuis Mon activité, l'entrée peut vivre dans l'espace d'un mandat : on la cherche dans le
// périmètre et on lit la boîte de son espace.
export async function completerContenu(
  db: Executor,
  instance: Instance,
  sujetId: string,
  secretsDir: string,
  lecteur: typeof lecteurDeFil = lecteurDeFil,
): Promise<boolean> {
  for (const espace of await perimetre(db, instance)) {
    const fait = await withInstance(db, espace.id, async (tx) => {
      const [s] = await tx
        .select({ id: sujets.id })
        .from(sujets)
        .where(and(eq(sujets.instanceId, currentInstance), eq(sujets.id, sujetId)));
      return s ? garderContenu(tx, sujetId, () => lecteur(tx, espace, secretsDir)) : null;
    });
    if (fait !== null) return fait;
  }
  return false;
}
