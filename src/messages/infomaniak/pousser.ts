import { and, asc, eq, inArray, isNotNull, lte } from 'drizzle-orm';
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

// Compare ce que l'OS veut à ce qu'il sait des dossiers, sans rien demander au serveur.
export async function preparer(tx: Tx, boite: Boite, avant: Date): Promise<Travail> {
  const mails = await tx
    .select({
      id: mailMessages.id,
      cle: mailMessages.cle,
      lu: mailMessages.lu,
      suivi: mailMessages.suivi,
      emplacements: mailMessages.emplacements,
      aPousserAt: mailMessages.aPousserAt,
    })
    .from(mailMessages)
    .where(
      and(
        eq(mailMessages.instanceId, currentInstance),
        eq(mailMessages.boiteId, boite.id),
        isNotNull(mailMessages.aPousserAt),
        lte(mailMessages.aPousserAt, avant),
      ),
    )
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
      .select({ messageId: mailMessageLibelles.messageId, cle: mailLibelles.cle })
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
    const parId = new Map(la.map((e) => [e.id, e]));
    const dossiers = (libelles.get(m.id) ?? []).flatMap((l) => {
      const d = parChemin.get(l.cle);
      return d?.usage === 'libelle' ? [d.id] : [];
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
export async function pousser(
  ouvrir: <T>(fn: (client: ImapFlow) => Promise<T>) => Promise<T>,
  { boite, dans, avant }: { boite: Boite; dans: Dans; avant: Date },
): Promise<void> {
  const travail = await dans((tx) => preparer(tx, boite, avant));
  if (travail.mails.length === 0) return;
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
          .set({ aPousserAt: null })
          .where(
            and(
              eq(mailMessages.instanceId, currentInstance),
              eq(mailMessages.id, m.id),
              eq(mailMessages.aPousserAt, m.aPousserAt),
            ),
          );
  });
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
      [...dossiers.values()].filter((d) => d.usage === vers).sort((a, b) => rang(a) - rang(b))[0] ??
      (await creer(client, boite, dans, vers as UsageDossier));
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
  const [cree] = await dans((tx) =>
    tx
      .insert(mailDossiers)
      .values({
        instanceId: currentInstance,
        boiteId: boite.id,
        chemin,
        nom: lireDossier({ path: chemin, delimiter: '/' }).nom,
        usage,
      })
      .onConflictDoUpdate({
        target: [mailDossiers.boiteId, mailDossiers.chemin],
        set: { usage },
      })
      .returning(),
  );
  return cree!;
}
