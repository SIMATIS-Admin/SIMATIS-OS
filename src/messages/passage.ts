import { and, eq, gte, inArray, lt } from 'drizzle-orm';
import type { Database, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { listInstances } from '../instances/service.js';
import { rangerLibelles, rangerMessages, recalculer, retirerMessages } from './copie.js';
import { mailBoites, mailLibelles, mailMessages, type Boite } from './schema.js';
import { SourceIndisponible, type SourceMail } from './types.js';

// Un message complet coûte 60 unités sur les 6 000 que Google accorde par minute : 60 messages par
// passage d'une minute laissent la place au reste de l'OS.
export const LOT = 60;
const MINUTE = 60_000;
const RELIRE_LIBELLES = 60 * MINUTE;
// Relire une boîte déjà copiée donne des pages sans rien de neuf : on en saute plusieurs d'un coup.
const PAGES_PAR_PASSAGE = 10;
const ATTENTES = [1, 2, 4, 8, 16, 30];
// `curseur` : null avant la première page, puis la page suivante, puis ceci.
const FIN = 'fin';

class CopieEffacee extends Error {}
export class EspaceSansBoite extends Error {}

const deLaBoite = (id: string) =>
  and(eq(mailBoites.instanceId, currentInstance), eq(mailBoites.id, id));

export async function boiteDe(tx: Tx): Promise<Boite | null> {
  const [boite] = await tx
    .select()
    .from(mailBoites)
    .where(eq(mailBoites.instanceId, currentInstance))
    .limit(1);
  return boite ?? null;
}

export async function creerBoite(db: Database, instance: Instance, adresse: string): Promise<void> {
  if (instance.type !== 'propre')
    throw new EspaceSansBoite('Les mails ne se copient que dans Mon activité.');
  await withInstance(db, instance.id, (tx) =>
    tx
      .insert(mailBoites)
      .values({ instanceId: instance.id, adresse: adresse.toLowerCase() })
      .onConflictDoNothing(),
  );
}

// Efface la copie, jamais la boîte chez le fournisseur.
export async function effacerBoite(db: Database, instance: Instance): Promise<void> {
  await withInstance(db, instance.id, (tx) =>
    tx.delete(mailBoites).where(eq(mailBoites.instanceId, currentInstance)),
  );
}

// Le message d'une erreur de base cite les valeurs écrites, donc du contenu de mail : on n'en garde
// que le type et le code.
function technique(erreur: unknown): string {
  const e = erreur as { name?: string; code?: unknown; cause?: { code?: unknown } } | null;
  const code = e?.code ?? e?.cause?.code;
  return `${e?.name ?? 'Erreur'}${typeof code === 'string' ? ` ${code}` : ''}`;
}

async function unPassage(
  db: Database,
  instance: Instance,
  boite: Boite,
  source: SourceMail,
  maintenant: Date,
): Promise<void> {
  // Chaque écriture relit la boîte sous verrou : effacée entre-temps, le passage s'arrête là.
  const ecrire = <T>(fn: (tx: Tx, b: Boite) => Promise<T>): Promise<T> =>
    withInstance(db, instance.id, async (tx) => {
      const [b] = await tx.select().from(mailBoites).where(deLaBoite(boite.id)).for('update');
      if (!b) throw new CopieEffacee();
      return fn(tx, b);
    });
  const maj = (tx: Tx, valeurs: Partial<typeof mailBoites.$inferInsert>) =>
    tx
      .update(mailBoites)
      .set({ ...valeurs, updatedAt: maintenant })
      .where(deLaBoite(boite.id));
  const relireLibelles = async () => {
    const [libelles, alias] = [await source.libelles(), await source.alias()];
    await ecrire(async (tx, b) => {
      await rangerLibelles(tx, b, libelles);
      await maj(tx, { alias, libellesAt: maintenant });
    });
  };

  const profil = await source.profil();
  if (profil.adresse !== boite.adresse) {
    await ecrire((tx) =>
      maj(tx, {
        erreur: `Google est connecté à un autre compte. Reconnectez ${boite.adresse} dans Paramètres > Connexions.`,
        aReconnecter: true,
      }),
    );
    return;
  }

  const depuisLibelles = maintenant.getTime() - (boite.libellesAt?.getTime() ?? 0);
  if (depuisLibelles >= RELIRE_LIBELLES) await relireLibelles();

  // Le repère se prend avant la première liste : ce qui bouge pendant la copie est rattrapé ensuite.
  const recommencer = {
    repere: profil.repere,
    copieDebutAt: maintenant,
    copieFinieAt: null,
    curseur: null,
    aLire: [],
  };
  const changements = boite.repere === null ? null : await source.changements(boite.repere);
  await ecrire(async (tx, b) => {
    if (!changements) return maj(tx, { ...recommencer, total: profil.total });
    const { touches, supprimes, repere } = changements;
    const sortis = new Set([...touches, ...supprimes]);
    await recalculer(tx, b, await retirerMessages(tx, b, supprimes));
    return maj(tx, {
      repere,
      total: profil.total,
      aLire: [...touches, ...b.aLire.filter((c) => !sortis.has(c))],
    });
  });

  let etat = await ecrire((_tx, b) => Promise.resolve(b));
  for (
    let page = 0;
    page < PAGES_PAR_PASSAGE &&
    !etat.copieFinieAt &&
    etat.curseur !== FIN &&
    etat.aLire.length < LOT;
    page += 1
  ) {
    const { cles, suivant } = await source.lister(etat.curseur);
    etat = await ecrire(async (tx, b) => {
      const dejaLus = await tx
        .select({ cle: mailMessages.cle })
        .from(mailMessages)
        .where(
          and(
            eq(mailMessages.instanceId, currentInstance),
            eq(mailMessages.boiteId, b.id),
            inArray(mailMessages.cle, cles),
            gte(mailMessages.vuAt, b.copieDebutAt ?? maintenant),
          ),
        );
      const connus = new Set([...b.aLire, ...dejaLus.map((m) => m.cle)]);
      const suite = {
        aLire: [...b.aLire, ...cles.filter((c) => !connus.has(c))],
        curseur: suivant ?? FIN,
      };
      await maj(tx, suite);
      return { ...b, ...suite };
    });
  }

  const lot = etat.aLire.slice(0, LOT);
  if (lot.length > 0) {
    const { lus, absents, illisibles } = await source.lire(lot);
    const portes = new Set(lus.flatMap((m) => m.libelles));
    const connus = await ecrire((tx, b) =>
      tx.select({ cle: mailLibelles.cle }).from(mailLibelles).where(eq(mailLibelles.boiteId, b.id)),
    );
    for (const l of connus) portes.delete(l.cle);
    if (portes.size > 0) await relireLibelles();

    await ecrire(async (tx, b) => {
      const ranger = (messages: typeof lus) =>
        tx.transaction(async (essai) => {
          await recalculer(essai, b, await rangerMessages(essai, b, messages, maintenant));
        });
      const refuses: string[] = [];
      try {
        await ranger(lus);
      } catch {
        // Un seul message impossible à écrire ne doit pas retenir les autres.
        for (const m of lus) await ranger([m]).catch(() => refuses.push(m.cle));
      }
      const deCote = [...illisibles, ...refuses];
      if (deCote.length > 0)
        await tx
          .update(mailMessages)
          .set({ vuAt: maintenant })
          .where(
            and(
              eq(mailMessages.instanceId, currentInstance),
              eq(mailMessages.boiteId, b.id),
              inArray(mailMessages.cle, deCote),
            ),
          );
      await recalculer(tx, b, await retirerMessages(tx, b, absents));
      const faits = new Set(lot);
      await maj(tx, { aLire: b.aLire.filter((c) => !faits.has(c)) });
    });
  }

  await ecrire(async (tx, b) => {
    const finie = b.curseur === FIN && b.aLire.length === 0 && !b.copieFinieAt;
    if (finie && b.copieDebutAt) {
      // Jamais revus pendant une relecture complète : ils n'existent plus chez le fournisseur.
      const disparus = await tx
        .select({ cle: mailMessages.cle })
        .from(mailMessages)
        .where(
          and(
            eq(mailMessages.instanceId, currentInstance),
            eq(mailMessages.boiteId, b.id),
            lt(mailMessages.vuAt, b.copieDebutAt),
          ),
        );
      await recalculer(
        tx,
        b,
        await retirerMessages(
          tx,
          b,
          disparus.map((m) => m.cle),
        ),
      );
    }
    await maj(tx, {
      ...(finie ? { copieFinieAt: maintenant } : {}),
      releveAt: maintenant,
      echecs: 0,
      prochainEssaiAt: null,
      erreur: null,
      aReconnecter: false,
    });
  });
}

const enCours = new Map<string, Promise<string | null>>();

// Un passage : ce qui a changé, puis un lot de la première copie. Rend le problème rencontré, sans
// contenu de mail, ou null. La boîte garde l'erreur à afficher et l'heure du prochain essai.
export async function passer(
  db: Database,
  instance: Instance,
  source: SourceMail,
  maintenant = new Date(),
  { toutDeSuite = false } = {},
): Promise<string | null> {
  const boite = await withInstance(db, instance.id, boiteDe);
  if (!boite) return null;
  const deja = enCours.get(boite.id);
  if (deja) return deja;
  if (!toutDeSuite && boite.prochainEssaiAt && boite.prochainEssaiAt > maintenant) return null;

  const passage = unPassage(db, instance, boite, source, maintenant).then(
    () => null,
    async (erreur: unknown) => {
      if (erreur instanceof CopieEffacee) return null;
      const connue = erreur instanceof SourceIndisponible;
      const attente = ATTENTES[Math.min(boite.echecs, ATTENTES.length - 1)]!;
      await withInstance(db, instance.id, (tx) =>
        tx
          .update(mailBoites)
          .set({
            echecs: boite.echecs + 1,
            prochainEssaiAt: new Date(maintenant.getTime() + attente * MINUTE),
            erreur: connue ? erreur.message : 'La copie a rencontré un problème.',
            aReconnecter: connue && erreur.aReconnecter,
            updatedAt: maintenant,
          })
          .where(deLaBoite(boite.id)),
      );
      return connue ? erreur.message : technique(erreur);
    },
  );
  enCours.set(boite.id, passage);
  try {
    return await passage;
  } finally {
    enCours.delete(boite.id);
  }
}

// `ouvrir` rend une source neuve à chaque passage : les accès de Google changent quand Marc se
// reconnecte.
export async function tournerCopies(
  db: Database,
  ouvrir: (instance: Instance) => Promise<SourceMail>,
  onError: (probleme: string, slug: string) => void,
  maintenant = new Date(),
): Promise<void> {
  for (const instance of await listInstances(db)) {
    if (instance.type !== 'propre') continue;
    if (!(await withInstance(db, instance.id, boiteDe))) continue;
    try {
      const probleme = await passer(db, instance, await ouvrir(instance), maintenant);
      if (probleme) onError(probleme, instance.slug);
    } catch (erreur) {
      // Boîte débranchée : l'écran le dit déjà, inutile de le répéter chaque minute au journal.
      if (!(erreur instanceof SourceIndisponible)) onError(technique(erreur), instance.slug);
    }
  }
}

export function startCopieMails(
  db: Database,
  o: {
    ouvrir: (instance: Instance) => Promise<SourceMail>;
    everyMs?: number;
    onError: (probleme: string, slug: string) => void;
  },
): () => void {
  const timer = setInterval(() => {
    tournerCopies(db, o.ouvrir, o.onError).catch((e: unknown) => o.onError(technique(e), ''));
  }, o.everyMs ?? MINUTE);
  return () => clearInterval(timer);
}
