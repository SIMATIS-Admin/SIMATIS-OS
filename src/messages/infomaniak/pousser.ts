import { and, asc, eq, inArray, isNotNull, lte, notInArray, or, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { ImapFlow } from 'imapflow';
import type { Tx } from '../../db.js';
import { currentInstance } from '../../db/columns.js';
import {
  mailDossiers,
  mailExemplaires,
  mailLibelles,
  mailMessageLibelles,
  mailMessages,
  type Boite,
  type Dossier,
} from '../schema.js';
import { SourceIndisponible, type UsageDossier } from '../types.js';
import { lireDossier, type Dans } from './miroir.js';
import { placer } from './placer.js';

const PAR_FOIS = 500;
// Le nom donné à un dossier qui manque.
const NOMS: Partial<Record<UsageDossier, string>> = {
  corbeille: 'Trash',
  spam: 'Spam',
  archives: 'Archives',
  envoyes: 'Sent',
  brouillons: 'Drafts',
};

// Destination d'un mail quand son libellé n'a pas encore de dossier.
const LIBELLE = 'libelle:';

type Exemplaire = typeof mailExemplaires.$inferSelect;
type Drapeau = { exemplaire: Exemplaire; nom: '\\Seen' | '\\Flagged'; pose: boolean };
type Deplacement = { exemplaire: Exemplaire; vers: string };
export type Travail = {
  dossiers: Map<string, Dossier>;
  // Ce que l'OS a lu avant de commencer : un geste fait depuis lors repart au tour suivant.
  mails: { id: string; cle: string; aPousserAt: Date; attend: boolean }[];
  drapeaux: Drapeau[];
  deplacements: Deplacement[];
};

// Les mails classés dans l'OS avant cette date et pas encore dans la boîte.
export const mailsAReporter = (boite: Boite, avant: Date, sauf: string[] = []) =>
  and(
    eq(mailMessages.instanceId, currentInstance),
    eq(mailMessages.boiteId, boite.id),
    isNotNull(mailMessages.aPousserAt),
    lte(mailMessages.aPousserAt, avant),
    ...(sauf.length > 0 ? [notInArray(mailMessages.id, sauf)] : []),
  );

// Compare ce que l'OS veut à ce qu'il sait des dossiers, sans rien demander au serveur.
export async function preparer(
  tx: Tx,
  boite: Boite,
  avant: Date,
  sauf: string[] = [],
): Promise<Travail> {
  const mails = await tx
    .select({
      id: mailMessages.id,
      cle: mailMessages.cle,
      lu: mailMessages.lu,
      suivi: mailMessages.suivi,
      emplacements: mailMessages.emplacements,
      aPousserAt: mailMessages.aPousserAt,
      aDeplacer: mailMessages.aDeplacer,
    })
    .from(mailMessages)
    .where(mailsAReporter(boite, avant, sauf))
    .orderBy(asc(mailMessages.aPousserAt))
    .limit(PAR_FOIS);
  const travail: Travail = { dossiers: new Map(), mails: [], drapeaux: [], deplacements: [] };
  if (mails.length === 0) return travail;
  for (const d of await tx
    .select()
    .from(mailDossiers)
    .where(and(eq(mailDossiers.instanceId, currentInstance), eq(mailDossiers.boiteId, boite.id))))
    travail.dossiers.set(d.id, d);
  const parChemin = new Map([...travail.dossiers.values()].map((d) => [d.chemin, d]));
  const libelles = Map.groupBy(
    await tx
      .select({
        messageId: mailMessageLibelles.messageId,
        id: mailLibelles.id,
        cle: mailLibelles.cle,
      })
      .from(mailMessageLibelles)
      .innerJoin(mailLibelles, eq(mailLibelles.id, mailMessageLibelles.libelleId))
      .where(
        and(
          eq(mailMessageLibelles.instanceId, currentInstance),
          inArray(
            mailMessageLibelles.messageId,
            mails.map((m) => m.id),
          ),
        ),
      )
      .orderBy(asc(mailLibelles.nom)),
    (l) => l.messageId,
  );
  const exemplaires = Map.groupBy(
    await tx
      .select()
      .from(mailExemplaires)
      .where(
        and(
          eq(mailExemplaires.instanceId, currentInstance),
          eq(mailExemplaires.boiteId, boite.id),
          inArray(
            mailExemplaires.cle,
            mails.map((m) => m.cle),
          ),
        ),
      ),
    (e) => e.cle,
  );
  for (const m of mails) {
    const tous = exemplaires.get(m.cle) ?? [];
    const la = tous.filter((e) => !e.disparu);
    // En train de changer de dossier ou de numéro : le prochain relevé dira où il est.
    const attend = tous.length > 0 && (la.length === 0 || la.some((e) => e.uid === null));
    travail.mails.push({ id: m.id, cle: m.cle, aPousserAt: m.aPousserAt!, attend });
    if (attend) continue;
    for (const exemplaire of la) {
      if (exemplaire.lu !== m.lu) travail.drapeaux.push({ exemplaire, nom: '\\Seen', pose: m.lu });
      if (exemplaire.suivi !== m.suivi)
        travail.drapeaux.push({ exemplaire, nom: '\\Flagged', pose: m.suivi });
    }
    if (!m.aDeplacer) continue;
    const parId = new Map(la.map((e) => [e.id, e]));
    // Sans dossier, ou parti du serveur : il sera créé si un mail doit y aller.
    const dossiers = (libelles.get(m.id) ?? []).map((l) => {
      const d = parChemin.get(l.cle);
      return d?.usage === 'libelle' && !d.disparu ? d.id : `${LIBELLE}${l.id}`;
    });
    for (const { id, vers } of placer(
      { emplacements: m.emplacements, dossiers },
      la.map((e) => ({ id: e.id, dossier: e.dossierId })),
      (d) => travail.dossiers.get(d)!.usage,
    ))
      travail.deplacements.push({ exemplaire: parId.get(id)!, vers });
  }
  return travail;
}

// Reporte dans la boîte ce que l'OS a classé : marquer, déplacer. Jamais effacer. Ce que l'OS sait des
// dossiers avance avec chaque déplacement, pour ne pas prendre son propre geste pour celui d'un autre.
// Rend les mails qui n'ont pas pu suivre.
export async function pousser(
  ouvrir: <T>(fn: (client: ImapFlow) => Promise<T>) => Promise<T>,
  { boite, dans, avant, sauf }: { boite: Boite; dans: Dans; avant: Date; sauf?: string[] },
): Promise<string[]> {
  const aRenommer = await dans((tx) => libellesRenommes(tx, boite, avant));
  if (aRenommer.length > 0) await ouvrir((client) => renommer(client, boite, dans, aRenommer));
  const travail = await dans((tx) => preparer(tx, boite, avant, sauf));
  if (travail.mails.length === 0) return [];
  const rates = new Set(travail.mails.filter((m) => m.attend).map((m) => m.cle));
  if (travail.drapeaux.length + travail.deplacements.length > 0)
    await ouvrir(async (client) => {
      await marquer(client, travail, dans, rates);
      await deplacer(client, travail, boite, dans, rates);
    });
  await dans(async (tx) => {
    for (const m of travail.mails)
      if (!rates.has(m.cle))
        await tx
          .update(mailMessages)
          .set({ aPousserAt: null, aDeplacer: false })
          .where(
            and(
              eq(mailMessages.instanceId, currentInstance),
              eq(mailMessages.id, m.id),
              eq(mailMessages.aPousserAt, m.aPousserAt),
            ),
          );
  });
  return travail.mails.filter((m) => rates.has(m.cle)).map((m) => m.id);
}

const separateurDe = (client: ImapFlow) => client.namespace?.delimiter || '/';

// Le chemin d'un libellé sur ce serveur, qui sépare peut-être ses dossiers autrement que l'OS.
// Le second n'est là que si le serveur refuse le point du premier.
export function cheminsPour(nom: string, separateur: string, prefixe = ''): string[] {
  const chemin = nom
    .split('/')
    .map((p) => p.replaceAll(separateur, '-'))
    .join(separateur);
  const sansPoint = separateur === '.' ? chemin : chemin.replaceAll('.', '_');
  return [...new Set([chemin, sansPoint])].map((c) => prefixe + c);
}
const cheminsDe = (client: ImapFlow, nom: string) =>
  cheminsPour(nom, separateurDe(client), client.namespace?.prefix);

// Les parents d'abord : le serveur déplace avec eux les dossiers qu'ils contiennent.
const libellesRenommes = (tx: Tx, boite: Boite, avant: Date) =>
  tx
    .select({ id: mailLibelles.id, nom: mailLibelles.nom })
    .from(mailLibelles)
    .where(libellesAReporter(boite, avant))
    .orderBy(sql`length(${mailLibelles.nom})`);

export const libellesAReporter = (boite: Boite, avant: Date) =>
  and(
    eq(mailLibelles.instanceId, currentInstance),
    eq(mailLibelles.boiteId, boite.id),
    isNotNull(mailLibelles.aPousserAt),
    lte(mailLibelles.aPousserAt, avant),
  );

async function renommer(
  client: ImapFlow,
  boite: Boite,
  dans: Dans,
  libelles: { id: string; nom: string }[],
): Promise<void> {
  for (const { id, nom } of libelles) {
    const [dossier] = await dans((tx) =>
      tx
        .select({ chemin: mailDossiers.chemin })
        .from(mailLibelles)
        .innerJoin(
          mailDossiers,
          and(eq(mailDossiers.boiteId, boite.id), eq(mailDossiers.chemin, mailLibelles.cle)),
        )
        .where(eq(mailLibelles.id, id)),
    );
    for (const vers of dossier ? cheminsDe(client, nom) : []) {
      if (dossier!.chemin === vers) break;
      const fait = await client.mailboxRename(dossier!.chemin, vers).catch((erreur: unknown) => {
        // Refusé, sans doute parce qu'un dossier porte déjà ce nom : l'OS garde le sien.
        if (!client.usable) throw erreur;
        return null;
      });
      if (!fait) continue;
      await dans((tx) => suivreRenommage(tx, client, boite, dossier!.chemin, vers));
      await client.mailboxSubscribe(vers).catch(() => undefined);
      break;
    }
    // Renommé encore entre-temps : ce sera au tour suivant.
    await dans((tx) =>
      tx
        .update(mailLibelles)
        .set({ aPousserAt: null })
        .where(and(eq(mailLibelles.id, id), eq(mailLibelles.nom, nom))),
    );
  }
}

async function suivreRenommage(
  tx: Tx,
  client: ImapFlow,
  boite: Boite,
  de: string,
  vers: string,
): Promise<void> {
  const separateur = separateurDe(client);
  const dessous = (colonne: AnyPgColumn, chemin: string) =>
    or(eq(colonne, chemin), sql`starts_with(${colonne}, ${chemin + separateur})`);
  const deLaBoite = and(
    eq(mailDossiers.instanceId, currentInstance),
    eq(mailDossiers.boiteId, boite.id),
  );
  // Le souvenir d'un dossier qui a porté ce nom, et qui n'existe plus puisque le nom était libre.
  await tx.delete(mailDossiers).where(and(deLaBoite, dessous(mailDossiers.chemin, vers)));
  for (const d of await tx
    .select({ id: mailDossiers.id, chemin: mailDossiers.chemin })
    .from(mailDossiers)
    .where(and(deLaBoite, dessous(mailDossiers.chemin, de)))) {
    const chemin = vers + d.chemin.slice(de.length);
    const { nom } = lireDossier({ path: chemin, delimiter: separateur });
    await tx.update(mailDossiers).set({ chemin, nom }).where(eq(mailDossiers.id, d.id));
    await tx
      .update(mailLibelles)
      .set({ cle: chemin })
      .where(and(eq(mailLibelles.boiteId, boite.id), eq(mailLibelles.cle, d.chemin)));
  }
}

// Ouvre un dossier et vérifie que ses numéros sont encore ceux que l'OS connaît : renuméroté, ils
// désigneraient d'autres mails. Le prochain relevé le relit alors en entier.
async function dansDossier(
  client: ImapFlow,
  dossier: Dossier,
  dans: Dans,
  exemplaires: Exemplaire[],
  rates: Set<string>,
  faire: () => Promise<void>,
): Promise<void> {
  const verrou = await client.getMailboxLock(dossier.chemin).catch((erreur: unknown) => {
    if (!client.usable) throw erreur;
    return null;
  });
  try {
    const ici = client.mailbox;
    if (verrou && ici && String(ici.uidValidity) === dossier.uidValidite) return await faire();
    for (const e of exemplaires) rates.add(e.cle);
    await revoir(dans, dossier.id);
  } finally {
    verrou?.release();
  }
}

const revoir = (dans: Dans, dossierId: string) =>
  dans((tx) => tx.update(mailDossiers).set({ etat: null }).where(eq(mailDossiers.id, dossierId)));

const uidsDe = (liste: { exemplaire: Exemplaire }[]) => liste.map((x) => x.exemplaire.uid!);

async function marquer(
  client: ImapFlow,
  { dossiers, drapeaux }: Travail,
  dans: Dans,
  rates: Set<string>,
): Promise<void> {
  for (const [dossierId, liste] of Map.groupBy(drapeaux, (d) => d.exemplaire.dossierId))
    await dansDossier(
      client,
      dossiers.get(dossierId)!,
      dans,
      liste.map((d) => d.exemplaire),
      rates,
      async () => {
        for (const memes of Map.groupBy(liste, (d) => `${d.nom} ${d.pose}`).values()) {
          const { nom, pose } = memes[0]!;
          const fait = pose
            ? await client.messageFlagsAdd(uidsDe(memes), [nom], { uid: true })
            : await client.messageFlagsRemove(uidsDe(memes), [nom], { uid: true });
          if (!fait) {
            for (const d of memes) rates.add(d.exemplaire.cle);
            continue;
          }
          await dans((tx) =>
            tx
              .update(mailExemplaires)
              .set(nom === '\\Seen' ? { lu: pose } : { suivi: pose })
              .where(
                inArray(
                  mailExemplaires.id,
                  memes.map((d) => d.exemplaire.id),
                ),
              ),
          );
        }
      },
    );
}

async function deplacer(
  client: ImapFlow,
  { dossiers, deplacements }: Travail,
  boite: Boite,
  dans: Dans,
  rates: Set<string>,
): Promise<void> {
  // Le dossier d'Infomaniak avant ceux que l'import de Gmail a recréés.
  const rang = (d: Dossier) => Number(/^\[/.test(d.chemin)) * 1000 + d.chemin.length;
  const cibles = new Map<string, Dossier>();
  const cible = async (vers: string): Promise<Dossier> => {
    const connue =
      cibles.get(vers) ??
      dossiers.get(vers) ??
      [...dossiers.values()]
        .filter((d) => d.usage === vers && !d.disparu)
        .sort((a, b) => rang(a) - rang(b))[0] ??
      (vers.startsWith(LIBELLE)
        ? await creerPourLibelle(client, boite, dans, vers.slice(LIBELLE.length))
        : await creer(client, boite, dans, vers as UsageDossier)) ??
      (await cible('archives'));
    cibles.set(vers, connue);
    return connue;
  };
  const groupes = Map.groupBy(deplacements, (d) => d.exemplaire.dossierId);
  for (const [dossierId, liste] of groupes) {
    const parCible = await Promise.all(
      [...Map.groupBy(liste, (d) => d.vers)].map(async ([vers, memes]) => ({
        vers: await cible(vers),
        memes,
      })),
    );
    await dansDossier(
      client,
      dossiers.get(dossierId)!,
      dans,
      liste.map((d) => d.exemplaire),
      rates,
      async () => {
        for (const { vers, memes } of parCible) {
          const fait = await client.messageMove(uidsDe(memes), vers.chemin, { uid: true });
          const numeros = (fait || undefined)?.uidMap;
          const partis = memes.flatMap(({ exemplaire }) => {
            const uid = numeros?.get(exemplaire.uid!);
            // Plus dans ce dossier : rangé entre-temps depuis le téléphone, le relevé dira où.
            if (uid === undefined) rates.add(exemplaire.cle);
            return uid === undefined ? [] : [{ exemplaire, uid }];
          });
          if (partis.length < memes.length) await revoir(dans, dossierId);
          if (partis.length === 0) continue;
          await dans(async (tx) => {
            await tx.delete(mailExemplaires).where(
              inArray(
                mailExemplaires.id,
                partis.map((p) => p.exemplaire.id),
              ),
            );
            await tx
              .insert(mailExemplaires)
              .values(
                partis.map(({ exemplaire: e, uid }) => ({
                  instanceId: currentInstance,
                  boiteId: boite.id,
                  dossierId: vers.id,
                  uid,
                  cle: e.cle,
                  lu: e.lu,
                  suivi: e.suivi,
                  recuLe: e.recuLe,
                  version: e.version,
                })),
              )
              .onConflictDoNothing();
          });
        }
      },
    );
  }
}

async function creer(
  client: ImapFlow,
  boite: Boite,
  dans: Dans,
  usage: UsageDossier,
): Promise<Dossier> {
  const nom = NOMS[usage];
  if (!nom) throw new SourceIndisponible('Un dossier manque chez Infomaniak.', false);
  const { path: chemin } = await client.mailboxCreate(nom);
  return dans((tx) => noter(tx, client, boite, chemin, usage));
}

// null : le libellé n'existe plus, ou le serveur refuse son nom.
async function creerPourLibelle(
  client: ImapFlow,
  boite: Boite,
  dans: Dans,
  id: string,
): Promise<Dossier | null> {
  const [libelle] = await dans((tx) =>
    tx
      .select({ nom: mailLibelles.nom })
      .from(mailLibelles)
      .where(and(eq(mailLibelles.instanceId, currentInstance), eq(mailLibelles.id, id))),
  );
  if (!libelle) return null;
  let cree: Awaited<ReturnType<ImapFlow['mailboxCreate']>> | null = null;
  for (const chemin of cheminsDe(client, libelle.nom))
    cree ??= await client.mailboxCreate(chemin).catch((erreur: unknown) => {
      if (!client.usable) throw erreur;
      return null;
    });
  if (!cree) return null;
  return dans(async (tx) => {
    await tx.update(mailLibelles).set({ cle: cree.path }).where(eq(mailLibelles.id, id));
    return noter(tx, client, boite, cree.path, 'libelle');
  });
}

async function noter(
  tx: Tx,
  client: ImapFlow,
  boite: Boite,
  chemin: string,
  usage: UsageDossier,
): Promise<Dossier> {
  const { nom } = lireDossier({ path: chemin, delimiter: separateurDe(client) });
  const [cree] = await tx
    .insert(mailDossiers)
    .values({ instanceId: currentInstance, boiteId: boite.id, chemin, nom, usage })
    .onConflictDoUpdate({
      target: [mailDossiers.boiteId, mailDossiers.chemin],
      set: { usage, oublie: false, disparu: false },
    })
    .returning();
  return cree!;
}
