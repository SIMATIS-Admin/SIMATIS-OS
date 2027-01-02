import { and, eq, gte, inArray, isNull, lt, ne } from 'drizzle-orm';
import { lireInvitationsRecues } from '../agenda/invitations.js';
import type { Database, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import { technique } from '../db/technique.js';
import { rejoindreMails, rendreALInbox } from '../inbox/dans-mails.js';
import type { Instance } from '../instances/schema.js';
import { listInstances } from '../instances/service.js';
import { suivreArrivees } from './arrivees.js';
import { aUneBoite, boiteDe } from './boite.js';
import { poserReponses } from './claude.js';
import {
  rangerEtats,
  rangerLibelles,
  rangerMessages,
  recalculer,
  retirerMessages,
} from './copie.js';
import { filtrerArrivees } from './filtres.js';
import { mailBoites, mailLibelles, mailMessages, mailRedactions, type Boite } from './schema.js';
import { ouvrirSections } from './sections.js';
import { CopieEffacee, SourceIndisponible, type SourceMail } from './types.js';

export { boiteDe };

// Un message complet coûte 60 unités sur les 6 000 que Google accorde par minute : 60 messages par
// passage d'une minute laissent la place au reste de l'OS.
export const LOT = 60;
const MINUTE = 60_000;
// La minuterie n'est pas à la milliseconde près : sans marge, un passage sur deux ne lirait rien.
const FENETRE = 59_000;
const REESSAYER = 60 * MINUTE;
const RELIRE_LIBELLES = 60 * MINUTE;
// Relire une boîte déjà copiée donne des pages sans rien de neuf : on en saute plusieurs d'un coup.
const PAGES_PAR_PASSAGE = 10;
const ETATS_PAR_LOT = 500;
const AUTRE_FOURNISSEUR =
  'Cette copie vient d’un autre fournisseur que la messagerie branchée dans Paramètres > Connexions.';
const ATTENTES = [1, 2, 4, 8, 16, 30];
// `curseur` : null avant la première page, puis la page suivante, puis ceci.
export const FIN = 'fin';

export class EspaceSansBoite extends Error {}
export class AutreBoite extends Error {}
export class PasEncorePartis extends Error {}

const deLaBoite = (id: string) =>
  and(eq(mailBoites.instanceId, currentInstance), eq(mailBoites.id, id));

// Rend vrai si la copie commence, faux si elle existait déjà.
export async function creerBoite(
  db: Database,
  instance: Instance,
  adresse: string,
  fournisseur: Boite['fournisseur'] = 'gmail',
): Promise<boolean> {
  if (!aUneBoite(instance))
    throw new EspaceSansBoite('Une démonstration n’a pas de vraie boîte mail.');
  const voulue = adresse.toLowerCase();
  // Copiée deux fois, chacun de ses mails paraîtrait en double dans Mon activité.
  for (const autre of await listInstances(db)) {
    if (autre.id === instance.id) continue;
    const copie = await withInstance(db, autre.id, boiteDe);
    if (copie?.adresse === voulue)
      throw new AutreBoite(`Cette boîte est déjà copiée dans l’espace ${autre.nom}.`);
  }
  return withInstance(db, instance.id, async (tx) => {
    const [neuve] = await tx
      .insert(mailBoites)
      .values({ instanceId: instance.id, adresse: voulue, fournisseur })
      .onConflictDoNothing()
      .returning({ id: mailBoites.id });
    if (neuve) await ouvrirSections(tx, neuve.id);
    const boite = await boiteDe(tx);
    if (boite && boite.adresse !== voulue)
      throw new AutreBoite(
        `L’OS copie déjà la boîte ${boite.adresse}. Effacez cette copie avant d’en commencer une autre.`,
      );
    return neuve !== undefined;
  });
}

// Efface la copie, jamais la boîte chez le fournisseur. Ce qui a été écrit ici n'existe nulle part
// ailleurs : tant que ce n'est pas parti, la copie reste.
export async function effacerBoite(db: Database, instance: Instance): Promise<void> {
  await withInstance(db, instance.id, async (tx) => {
    const n = await tx.$count(
      mailRedactions,
      and(
        eq(mailRedactions.instanceId, currentInstance),
        ne(mailRedactions.etat, 'envoye'),
        // Écrit par Claude et jamais retouché : rien du pilote ne s'y perd.
        isNull(mailRedactions.claudeAt),
      ),
    );
    if (n > 0)
      throw new PasEncorePartis(
        n === 1
          ? 'Un mail écrit ici n’est pas encore parti. Envoyez-le ou supprimez-le d’abord.'
          : `${n} mails écrits ici ne sont pas encore partis. Envoyez-les ou supprimez-les d’abord.`,
      );
    await rendreALInbox(tx);
    await tx.delete(mailBoites).where(eq(mailBoites.instanceId, currentInstance));
  });
}

async function unPassage(
  db: Database,
  instance: Instance,
  boite: Boite,
  source: SourceMail,
  maintenant: Date,
): Promise<string | null> {
  // Chaque écriture relit la boîte sous verrou : effacée ou passée ailleurs entre-temps, il s'arrête là.
  const ecrire = <T>(fn: (tx: Tx, b: Boite) => Promise<T>): Promise<T> =>
    withInstance(db, instance.id, async (tx) => {
      const [b] = await tx.select().from(mailBoites).where(deLaBoite(boite.id)).for('update');
      if (b?.fournisseur !== boite.fournisseur) throw new CopieEffacee();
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
      await maj(tx, { ...(alias ? { alias } : {}), libellesAt: maintenant });
    });
  };

  if (source.fournisseur !== boite.fournisseur) {
    await ecrire((tx) => maj(tx, { erreur: AUTRE_FOURNISSEUR, aReconnecter: true }));
    return null;
  }
  const parPassage = source.lot ?? LOT;
  const profil = await source.profil();
  if (profil.adresse !== boite.adresse) {
    await ecrire((tx) =>
      maj(tx, {
        erreur: `La messagerie branchée est celle d’un autre compte. Reconnectez ${boite.adresse} dans Paramètres > Connexions.`,
        aReconnecter: true,
      }),
    );
    return null;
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
    misDeCote: [],
  };
  const changements = boite.repere === null ? null : await source.changements(boite.repere);
  // Un mail déjà copié qu'on a lu ou rangé ailleurs : son contenu n'a pas bougé, inutile de le relire.
  const dejaRanges = new Set<string>();
  if (changements && source.etats)
    for (let i = 0; i < changements.touches.length; i += ETATS_PAR_LOT) {
      const cles = changements.touches.slice(i, i + ETATS_PAR_LOT);
      const connus = await ecrire((tx, b) =>
        tx
          .select({ cle: mailMessages.cle })
          .from(mailMessages)
          .where(and(eq(mailMessages.boiteId, b.id), inArray(mailMessages.cle, cles))),
      );
      const etats = await source.etats(connus.map((c) => c.cle));
      await ecrire(async (tx, b) => recalculer(tx, b, await rangerEtats(tx, b, etats, maintenant)));
      for (const e of etats) dejaRanges.add(e.cle);
    }
  await ecrire(async (tx, b) => {
    if (!changements) return maj(tx, { ...recommencer, total: profil.total });
    const { supprimes, repere } = changements;
    const touches = changements.touches.filter((c) => !dejaRanges.has(c));
    const sortis = new Set([...touches, ...supprimes]);
    await recalculer(tx, b, await retirerMessages(tx, b, supprimes));
    const misDeCote = b.misDeCote.filter((c) => !supprimes.includes(c));
    const reessayer = misDeCote.length > 0 && b.reessayerAt && b.reessayerAt <= maintenant;
    const attendus = [...b.aLire, ...(reessayer ? misDeCote : [])].filter((c) => !sortis.has(c));
    return maj(tx, {
      repere,
      total: profil.total,
      aLire: [...new Set([...touches, ...attendus])],
      misDeCote,
      ...(reessayer ? { reessayerAt: new Date(maintenant.getTime() + REESSAYER) } : {}),
    });
  });

  let etat = await ecrire((_tx, b) => Promise.resolve(b));
  // La liste des anciens mails peut être refusée : les nouveaux, déjà en file, se lisent quand même.
  let listeRefusee: { erreur: unknown } | null = null;
  for (
    let page = 0;
    page < PAGES_PAR_PASSAGE &&
    !etat.copieFinieAt &&
    etat.curseur !== FIN &&
    etat.aLire.length < parPassage;
    page += 1
  ) {
    const liste = await source.lister(etat.curseur).catch((erreur: unknown) => ({ erreur }));
    if ('erreur' in liste) {
      listeRefusee = liste;
      break;
    }
    const { cles, suivant } = liste;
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
      const connus = new Set([...b.aLire, ...b.misDeCote, ...dejaLus.map((m) => m.cle)]);
      const suite = {
        aLire: [...b.aLire, ...cles.filter((c) => !connus.has(c))],
        curseur: suivant ?? FIN,
      };
      await maj(tx, suite);
      return { ...b, ...suite };
    });
  }

  const memeMinute = etat.lotAt && maintenant.getTime() - etat.lotAt.getTime() < FENETRE;
  const dejaLu = memeMinute ? etat.lotTaille : 0;
  const lot = etat.aLire.slice(0, Math.max(0, parPassage - dejaLu));
  if (lot.length > 0) {
    await ecrire((tx) =>
      maj(tx, {
        lotAt: memeMinute ? etat.lotAt : maintenant,
        lotTaille: dejaLu + lot.length,
      }),
    );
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
          const cles = messages.map((m) => m.cle);
          const connus = await essai
            .select({ cle: mailMessages.cle })
            .from(mailMessages)
            .where(and(eq(mailMessages.boiteId, b.id), inArray(mailMessages.cle, cles)));
          const touchees = await rangerMessages(essai, b, messages, maintenant);
          const deja = new Set(connus.map((c) => c.cle));
          const arrives = cles.filter((c) => !deja.has(c));
          await filtrerArrivees(essai, b, arrives, maintenant);
          await recalculer(essai, b, touchees);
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
      const reste = (cles: string[]) => cles.filter((c) => !faits.has(c));
      const programme = b.reessayerAt && b.reessayerAt > maintenant;
      await maj(tx, {
        aLire: reste(b.aLire),
        misDeCote: [...reste(b.misDeCote), ...deCote],
        ...(deCote.length > 0 && !programme
          ? { reessayerAt: new Date(maintenant.getTime() + REESSAYER) }
          : {}),
      });
    });
  }

  await ecrire((tx) => poserReponses(tx));
  if (listeRefusee) throw listeRefusee.erreur;

  await ecrire(async (tx, b) => {
    const toutLu = b.curseur === FIN && b.aLire.length === 0 && !b.copieFinieAt && !b.basculeAt;
    // Pas revus pendant une relecture complète : supprimés, ou oubliés par la liste. On les demande
    // un par un, seul un message qui n'existe plus sort de la copie.
    const aVerifier =
      toutLu && b.copieDebutAt
        ? await tx
            .select({ cle: mailMessages.cle })
            .from(mailMessages)
            .where(
              and(
                eq(mailMessages.instanceId, currentInstance),
                eq(mailMessages.boiteId, b.id),
                eq(mailMessages.seulIci, false),
                lt(mailMessages.vuAt, b.copieDebutAt),
              ),
            )
        : [];
    await maj(tx, {
      ...(aVerifier.length > 0
        ? { aLire: aVerifier.map((m) => m.cle) }
        : toutLu
          ? { copieFinieAt: maintenant }
          : {}),
      releveAt: maintenant,
      echecs: 0,
      prochainEssaiAt: null,
      erreur: null,
      aReconnecter: false,
    });
  });
  // La copie est faite : une panne de l'Inbox ou de la prospection se journalise sans la retarder.
  let ennui: string | null = null;
  for (const suite of [(tx: Tx) => rejoindreMails(tx), (tx: Tx) => suivreArrivees(tx, instance)])
    try {
      await ecrire<unknown>(suite);
    } catch (erreur) {
      if (erreur instanceof CopieEffacee) throw erreur;
      ennui = technique(erreur);
    }
  await lireInvitationsRecues(ecrire, source, maintenant);
  return ennui;
}

const enCours = new Map<string, Promise<string | null>>();
const reports = new Map<string, Promise<void>>();

// Un passage compare la boîte à ce que l'OS en sait, un report change les deux : jamais en même temps.
// Rend false si la boîte est occupée.
export async function entreDeuxPassages(
  boiteId: string,
  faire: () => Promise<void>,
): Promise<boolean> {
  if (enCours.has(boiteId) || reports.has(boiteId)) return false;
  const report = faire();
  reports.set(boiteId, report);
  try {
    await report;
  } finally {
    reports.delete(boiteId);
  }
  return true;
}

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

  const report = reports.get(boite.id) ?? Promise.resolve();
  const passage = report
    .catch(() => undefined)
    .then(() => unPassage(db, instance, boite, source, maintenant))
    .then(
      (ennui) => ennui,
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
// reconnecte. Les boîtes avancent ensemble : une qui tarde à répondre ne retient pas les autres.
export async function tournerCopies(
  db: Database,
  ouvrir: (instance: Instance) => Promise<SourceMail>,
  onError: (probleme: string, slug: string) => void,
  maintenant = new Date(),
): Promise<void> {
  const copier = async (instance: Instance) => {
    try {
      if (!(await withInstance(db, instance.id, boiteDe))) return;
      const probleme = await passer(db, instance, await ouvrir(instance), maintenant);
      if (probleme) onError(probleme, instance.slug);
    } catch (erreur) {
      // Boîte débranchée : l'écran le dit déjà, inutile de le répéter chaque minute au journal.
      if (!(erreur instanceof SourceIndisponible)) onError(technique(erreur), instance.slug);
    }
  };
  await Promise.all((await listInstances(db)).filter(aUneBoite).map(copier));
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
