import { and, eq } from 'drizzle-orm';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { marketingPhotos } from './schema.js';
import { MarketingRefuse, publication } from './service.js';

const TAILLE_MAX = 5 * 1024 * 1024;
// Le type annoncé ne suffit pas : les premiers octets doivent être ceux d'un PNG ou d'un JPEG.
const MAGIQUES: Record<string, number[]> = {
  'image/png': [0x89, 0x50, 0x4e, 0x47],
  'image/jpeg': [0xff, 0xd8, 0xff],
};

const de = (id: string) =>
  and(eq(marketingPhotos.instanceId, currentInstance), eq(marketingPhotos.publicationId, id));

export const oublierPhoto = (tx: Tx, id: string) => tx.delete(marketingPhotos).where(de(id));

export const poserPhoto = (
  db: Executor,
  i: Instance,
  id: string,
  { typeMime, imageBase64 }: { typeMime: string; imageBase64: string },
) =>
  withInstance(db, i.id, async (tx) => {
    const p = await publication(tx, id);
    if (p.publieeLe) throw new MarketingRefuse('Cette publication est déjà publiée');
    const octets = Buffer.from(imageBase64, 'base64');
    if (octets.length > TAILLE_MAX)
      throw new MarketingRefuse('Photo trop lourde : 5 Mo au maximum.');
    const magiques = MAGIQUES[typeMime];
    if (!magiques || magiques.some((o, n) => octets[n] !== o))
      throw new MarketingRefuse('Seules les photos PNG ou JPEG sont acceptées.');
    const valeurs = { typeMime, image: octets.toString('base64'), updatedAt: new Date() };
    await tx
      .insert(marketingPhotos)
      .values({ instanceId: currentInstance, publicationId: id, ...valeurs })
      .onConflictDoUpdate({
        target: [marketingPhotos.instanceId, marketingPhotos.publicationId],
        set: valeurs,
      });
    return { ok: true };
  });

export const lirePhoto = (db: Executor, i: Instance, id: string) =>
  withInstance(db, i.id, async (tx) => {
    const [photo] = await tx.select().from(marketingPhotos).where(de(id));
    return photo ? { typeMime: photo.typeMime, octets: Buffer.from(photo.image, 'base64') } : null;
  });
