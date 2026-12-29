import { mkdir, open, readdir, readFile, rename, rm, statfs } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { and, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import type { Database } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { listInstances } from '../instances/service.js';
import { cleImap, piecesDeLOriginal } from './original.js';
import { technique } from '../db/technique.js';
import { boiteDe } from './passage.js';
import { mailMessages } from './schema.js';
import { SourceIndisponible, type SourceMail } from './types.js';

// Chaque mail est aussi gardé entier, pièces comprises, sur le serveur de l'OS : la base n'en a que le
// texte. Un fichier par mail, dans <dossier>/<boîte>/<deux lettres>/<mail>.eml.gz.
export type Originaux = {
  dossier: string;
  parPassage?: Record<SourceMail['fournisseur'], number>;
  placeLibre?: (dossier: string) => Promise<number>;
};

// Chez Google, la copie et l'OS se partagent un nombre d'appels par minute.
const PAR_PASSAGE = { gmail: 20, infomaniak: 100 };
const MINUTE = 60_000;
const JOUR = 24 * 60 * MINUTE;
// La base est sur le même disque : plein, l'OS s'arrêterait.
const PLACE_MINIMUM = 5 * 1024 ** 3;
const PAR_LOT = 5000;

const compresser = promisify(gzip);
const decompresser = promisify(gunzip);
const chemin = (dossier: string, boiteId: string, id: string) =>
  path.join(dossier, boiteId, id.slice(0, 2), `${id}.eml.gz`);
const placeLibre = async (dossier: string) => {
  const s = await statfs(dossier);
  return s.bavail * s.bsize;
};

// Écrit à côté puis renommé : un arrêt en plein milieu ne laisse jamais un mail à moitié.
async function ecrire(vers: string, brut: Buffer): Promise<void> {
  await mkdir(path.dirname(vers), { recursive: true, mode: 0o700 });
  const essai = `${vers}.tmp`;
  const f = await open(essai, 'w', 0o600);
  try {
    await f.writeFile(await compresser(brut));
    await f.sync();
  } finally {
    await f.close();
  }
  await rename(essai, vers);
}

// Les mails dont l'original manque encore. Un brouillon change toujours, et un mail resté chez Gmail ne
// peut plus être demandé.
export const aGarder = and(
  isNull(mailMessages.originalAt),
  eq(mailMessages.seulIci, false),
  sql`not ('brouillons' = any(${mailMessages.emplacements}))`,
)!;

// Mails que le fournisseur n'a pas rendus : redemandés le lendemain, sans retenir les autres.
const refus = new Map<string, number>();

// Garde quelques originaux de plus, les plus récents d'abord. Rend combien.
export async function garderOriginaux(
  db: Database,
  instance: Instance,
  source: SourceMail,
  o: Originaux,
  maintenant = new Date(),
): Promise<number> {
  const sauf = [...refus].flatMap(([id, reprise]) => (reprise > maintenant.getTime() ? [id] : []));
  const demande = await withInstance(db, instance.id, async (tx) => {
    const boite = await boiteDe(tx);
    if (!boite || boite.fournisseur !== source.fournisseur || boite.basculeAt) return null;
    const mails = await tx
      .select({ id: mailMessages.id, cle: mailMessages.cle })
      .from(mailMessages)
      .where(
        and(
          eq(mailMessages.instanceId, currentInstance),
          eq(mailMessages.boiteId, boite.id),
          aGarder,
          ...(sauf.length > 0 ? [notInArray(mailMessages.id, sauf)] : []),
        ),
      )
      .orderBy(desc(mailMessages.recuLe), desc(mailMessages.id))
      .limit((o.parPassage ?? PAR_PASSAGE)[source.fournisseur]);
    return { boiteId: boite.id, mails };
  });
  if (!demande || demande.mails.length === 0 || !source.lireOriginaux) return 0;
  await mkdir(o.dossier, { recursive: true, mode: 0o700 });
  if ((await (o.placeLibre ?? placeLibre)(o.dossier)) < PLACE_MINIMUM)
    throw new SourceIndisponible(
      'Le disque du serveur est presque plein : les originaux des mails ne sont plus gardés.',
      false,
    );
  const { boiteId, mails } = demande;
  const attendus = new Map(mails.map((m) => [m.cle, m.id]));
  let faits = 0;
  await source.lireOriginaux([...attendus.keys()], async (cle, brut) => {
    const id = attendus.get(cle);
    if (!id || brut.length === 0) return;
    const vers = chemin(o.dossier, boiteId, id);
    await ecrire(vers, brut);
    const gardes = await withInstance(db, instance.id, (tx) =>
      tx
        .update(mailMessages)
        .set({ originalAt: maintenant })
        .where(and(eq(mailMessages.instanceId, currentInstance), eq(mailMessages.id, id)))
        .returning({ id: mailMessages.id }),
    );
    attendus.delete(cle);
    // Effacé de la copie pendant ce temps.
    if (gardes.length === 0) await rm(vers, { force: true });
    else faits += 1;
  });
  for (const id of attendus.values()) refus.set(id, maintenant.getTime() + JOUR);
  return faits;
}

async function lireOriginal(o: Originaux, boiteId: string, id: string): Promise<Buffer | null> {
  try {
    return await decompresser(await readFile(chemin(o.dossier, boiteId, id)));
  } catch {
    // Absent ou abîmé : le fournisseur l'a encore.
    return null;
  }
}

// Les pièces viennent de l'original quand l'OS l'a, et du fournisseur sinon.
export function avecOriginaux(
  db: Database,
  instance: Instance,
  o: Originaux,
  source: SourceMail,
): SourceMail {
  return {
    ...source,
    async pieces(cleMessage, cles) {
      const garde = await withInstance(db, instance.id, async (tx) => {
        const boite = await boiteDe(tx);
        if (!boite) return null;
        const [m] = await tx
          .select({ id: mailMessages.id, originalAt: mailMessages.originalAt })
          .from(mailMessages)
          .where(
            and(
              eq(mailMessages.instanceId, currentInstance),
              eq(mailMessages.boiteId, boite.id),
              eq(mailMessages.cle, cleMessage),
            ),
          );
        return m?.originalAt ? { boite, id: m.id } : null;
      });
      const brut = garde && (await lireOriginal(o, garde.boite.id, garde.id));
      const trouvees = new Map<string, Buffer>();
      if (brut) {
        const imap = garde.boite.fournisseur === 'gmail' ? cleImap : (cle: string) => cle;
        const pieces = piecesDeLOriginal(brut, cles.map(imap));
        for (const cle of cles) {
          const contenu = pieces.get(imap(cle));
          if (contenu) trouvees.set(cle, contenu);
        }
      }
      const manquent = cles.filter((c) => !trouvees.has(c));
      if (manquent.length > 0)
        for (const [cle, contenu] of await source.pieces(cleMessage, manquent))
          trouvees.set(cle, contenu);
      return trouvees;
    },
  };
}
export const effacerOriginaux = (o: Originaux, boiteId: string): Promise<void> =>
  rm(path.join(o.dossier, boiteId), { recursive: true, force: true });

// Retire l'original des mails qui ne sont plus dans la copie. Une boîte que la base ne connaît pas
// n'est jamais touchée : après une panne, ces fichiers sont peut-être tout ce qui reste.
export async function menageOriginaux(
  db: Database,
  instance: Instance,
  o: Originaux,
): Promise<void> {
  const boite = await withInstance(db, instance.id, boiteDe);
  if (!boite) return;
  const racine = path.join(o.dossier, boite.id);
  const fichiers = await readdir(racine, { recursive: true }).catch(() => []);
  const originaux = fichiers.flatMap((f) => {
    const id = /([\da-f-]{36})\.eml\.gz(\.tmp)?$/.exec(f)?.[1];
    return id ? [{ f, id }] : [];
  });
  for (let i = 0; i < originaux.length; i += PAR_LOT) {
    const lot = originaux.slice(i, i + PAR_LOT);
    const la = await withInstance(db, instance.id, (tx) =>
      tx
        .select({ id: mailMessages.id })
        .from(mailMessages)
        .where(
          and(
            eq(mailMessages.instanceId, currentInstance),
            inArray(
              mailMessages.id,
              lot.map((l) => l.id),
            ),
          ),
        ),
    );
    const connus = new Set(la.map((m) => m.id));
    for (const { f, id } of lot)
      if (!connus.has(id)) await rm(path.join(racine, f), { force: true });
  }
}

export function startOriginaux(
  db: Database,
  o: Originaux & {
    ouvrir: (instance: Instance) => Promise<SourceMail>;
    onError: (probleme: string, slug: string) => void;
    everyMs?: number;
  },
): () => void {
  let enCours = false;
  let menageLe = 0;
  // En panne, le même problème ne remplit pas le journal chaque minute.
  let reprise = 0;
  const tourner = async () => {
    const menage = Date.now() - menageLe >= JOUR;
    for (const instance of await listInstances(db)) {
      if (instance.type !== 'propre') continue;
      try {
        if (menage) await menageOriginaux(db, instance, o);
        if (!(await withInstance(db, instance.id, boiteDe))) continue;
        await garderOriginaux(db, instance, await o.ouvrir(instance), o);
      } catch (erreur) {
        reprise = Date.now() + 15 * MINUTE;
        const connue = erreur instanceof SourceIndisponible;
        if (!connue || !erreur.aReconnecter)
          o.onError(connue ? erreur.message : technique(erreur), instance.slug);
      }
    }
    if (menage) menageLe = Date.now();
  };
  const timer = setInterval(() => {
    if (enCours || Date.now() < reprise) return;
    enCours = true;
    tourner()
      .catch((e: unknown) => o.onError(technique(e), ''))
      .finally(() => {
        enCours = false;
      });
  }, o.everyMs ?? MINUTE);
  return () => clearInterval(timer);
}
