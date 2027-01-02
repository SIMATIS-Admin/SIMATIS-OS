import type { Database } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { perimetre } from '../instances/service.js';
import {
  ecrireSuite,
  PAR_PAGE,
  pageMails,
  type DemandePage,
  type LigneMail,
  type PageMails,
} from './lecture.js';

// `boite` : l'espace dont la boîte a reçu la conversation.
export type LigneReunie = LigneMail & { boite: string };
export type PageReunie = {
  [K in keyof PageMails]: PageMails[K] extends LigneMail[] ? LigneReunie[] : PageMails[K];
};

// Le même ordre que la base, sinon une page en répéterait ou en sauterait.
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const parId = (a: LigneMail, b: LigneMail) => compare(b.id, a.id);
const recentes = (a: LigneMail, b: LigneMail) => compare(b.dernierLe, a.dernierLe) || parId(a, b);
const retour = (a: LigneMail, b: LigneMail) =>
  compare(a.attente ?? '', b.attente ?? '') || parId(a, b);
const revenues = (a: LigneMail, b: LigneMail) =>
  compare(b.attente ?? '', a.attente ?? '') || parId(a, b);

// Une page des boîtes de tout le périmètre, ou d'une seule. Chaque boîte est lue dans sa propre
// transaction, à partir du même repère ; on garde les plus récentes. null : boîte hors du périmètre.
export async function pageReunie(
  db: Database,
  instance: Instance,
  { boite, ...demande }: DemandePage & { boite?: string | undefined },
  maintenant = new Date(),
): Promise<PageReunie | null> {
  const espaces = (await perimetre(db, instance)).filter((i) => !boite || i.slug === boite);
  if (espaces.length === 0) return null;
  const pages = await Promise.all(
    espaces.map(async (i) => ({
      slug: i.slug,
      page: await withInstance(db, i.id, (tx) => pageMails(tx, demande, maintenant)),
    })),
  );
  const reunir = (partie: 'revenues' | 'aRepondre' | 'lignes'): LigneReunie[] =>
    pages.flatMap(({ slug, page }) => page[partie].map((l) => ({ ...l, boite: slug })));
  const enAttente = demande.vue === 'attente' && !demande.q?.trim();
  const lignes = reunir('lignes').sort(enAttente ? retour : recentes);
  const montrees = enAttente ? lignes : lignes.slice(0, PAR_PAGE);
  const encore = lignes.length > montrees.length || pages.some(({ page }) => page.suite);
  return {
    revenues: reunir('revenues').sort(revenues),
    aRepondre: reunir('aRepondre').sort(recentes),
    lignes: montrees,
    suite: encore ? ecrireSuite(montrees.at(-1)!) : null,
  };
}
