import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import type { GenreRetouche, Retouche } from './contenu.js';
import { marketingPublications } from './schema.js';
import { MarketingRefuse, publication } from './service.js';

const PAR_PASSAGE = 3;

const poser = (tx: Tx, id: string, retouche: Retouche | null) =>
  tx
    .update(marketingPublications)
    .set({ retouche, updatedAt: new Date() })
    .where(eq(marketingPublications.id, id));

// Une demande en cours n'est pas doublée.
export const demanderRetouche = (db: Executor, i: Instance, id: string, genre: GenreRetouche) =>
  withInstance(db, i.id, async (tx) => {
    const p = await publication(tx, id);
    if (p.publieeLe) throw new MarketingRefuse('Cette publication est déjà publiée');
    if (p.retouche?.statut === 'demandee') return { ok: true };
    await poser(tx, id, {
      statut: 'demandee',
      genre,
      demandeLe: new Date().toISOString(),
      base: p.texte,
    });
    return { ok: true };
  });

export const appliquerRetouche = (db: Executor, i: Instance, id: string) =>
  withInstance(db, i.id, async (tx) => {
    const p = await publication(tx, id);
    const propose = p.retouche?.statut === 'prete' ? p.retouche.propose : undefined;
    if (!propose || p.publieeLe) throw new MarketingRefuse('Aucune proposition à utiliser');
    await tx
      .update(marketingPublications)
      .set({
        texte: propose,
        modifiee: true,
        retouche: null,
        // Le texte vient de Claude : il est à relire.
        valideeLe: null,
        updatedAt: new Date(),
      })
      .where(eq(marketingPublications.id, id));
    return { ok: true };
  });

export const ecarterRetouche = (db: Executor, i: Instance, id: string) =>
  withInstance(db, i.id, async (tx) => {
    await publication(tx, id);
    await poser(tx, id, null);
    return { ok: true };
  });

export const retouchesAFaire = (tx: Tx) =>
  tx
    .select({
      id: marketingPublications.id,
      theme: marketingPublications.theme,
      texte: marketingPublications.texte,
      matiere: marketingPublications.matiere,
      retouche: marketingPublications.retouche,
    })
    .from(marketingPublications)
    .where(
      and(
        eq(marketingPublications.instanceId, currentInstance),
        isNull(marketingPublications.publieeLe),
        sql`${marketingPublications.retouche}->>'statut' = 'demandee'`,
      ),
    )
    .limit(PAR_PASSAGE);

// Rend la réponse de Claude. Sans demande en cours (écartée, publiée entre-temps), elle est ignorée.
export async function poserRetouche(
  tx: Tx,
  id: string,
  resultat: { propose: string } | { erreur: string },
): Promise<boolean> {
  const [p] = await tx
    .select({
      retouche: marketingPublications.retouche,
      publieeLe: marketingPublications.publieeLe,
    })
    .from(marketingPublications)
    .where(
      and(eq(marketingPublications.instanceId, currentInstance), eq(marketingPublications.id, id)),
    );
  if (p?.retouche?.statut !== 'demandee' || p.publieeLe) return false;
  await poser(tx, id, {
    ...p.retouche,
    ...('propose' in resultat
      ? { statut: 'prete', propose: resultat.propose }
      : { statut: 'echec', erreur: resultat.erreur }),
  });
  return true;
}
