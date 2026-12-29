import { createHash } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { FetchMessageObject, ImapFlow, ListResponse } from 'imapflow';
import type { Tx } from '../../db.js';
import { currentInstance } from '../../db/columns.js';
import { mailDossiers, mailExemplaires, type Boite, type Dossier } from '../schema.js';
import { SourceIndisponible, type UsageDossier } from '../types.js';

// Une boîte IMAP ne sait dire ni « voici ce qui a changé », ni « ce mail est le même que là-bas ». L'OS
// garde donc la liste de ce que contient chaque dossier, et la compare à chaque passage.

const MINUTE = 60_000;
// Le serveur annonce les arrivées, les départs et le nombre de non lus, pas une étoile posée : les
// dossiers qui n'ont rien annoncé sont quand même revus de temps en temps.
const REVOIR = 15 * MINUTE;

export type Dans = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

const SPECIAUX: Record<string, UsageDossier> = {
  '\\Sent': 'envoyes',
  '\\Drafts': 'brouillons',
  '\\Junk': 'spam',
  '\\Trash': 'corbeille',
  '\\Archive': 'archives',
  '\\All': 'aucun',
  '\\Flagged': 'aucun',
  '\\Important': 'aucun',
};
// Les dossiers que l'import de Gmail recrée à côté de ceux d'Infomaniak.
const DE_GMAIL: [RegExp, UsageDossier][] = [
  [/corbeille|trash|bin/i, 'corbeille'],
  [/spam/i, 'spam'],
  [/envoy|sent/i, 'envoyes'],
  [/brouillon|draft/i, 'brouillons'],
];

// Les dossiers qu'Infomaniak tient lui-même : où il trie les publicités et les réseaux sociaux dès leur
// arrivée, et ceux de sa propre messagerie.
const D_INFOMANIAK: [RegExp, UsageDossier][] = [
  [/^(promotions|socialnetworks)$/i, 'boite'],
  [/^\.ik\/ScheduledDrafts$/i, 'brouillons'],
  [/^\.ik(\/|$)/i, 'aucun'],
];

export function lireDossier(d: Pick<ListResponse, 'path' | 'delimiter' | 'specialUse'>): {
  nom: string;
  usage: UsageDossier;
} {
  const parties = d.path.split(d.delimiter || '/');
  const nom = (/^inbox$/i.test(parties[0] ?? '') && parties.length > 1 ? parties.slice(1) : parties)
    .join('/')
    .trim();
  if (/^inbox$/i.test(d.path)) return { nom, usage: 'boite' };
  const tenu = D_INFOMANIAK.find(([chemin]) => chemin.test(d.path));
  if (tenu) return { nom, usage: tenu[1] };
  if (/^\[(gmail|google mail)\]/i.test(d.path))
    return {
      nom,
      usage: DE_GMAIL.find(([mot]) => mot.test(parties.at(-1) ?? ''))?.[1] ?? 'aucun',
    };
  const special = d.specialUse && SPECIAUX[d.specialUse];
  if (special) return { nom, usage: special };
  return { nom, usage: /^archives?$/i.test(nom) ? 'archives' : 'libelle' };
}

// Le même mail dans deux dossiers doit porter la même clé. La date complète l'identifiant : des
// logiciels de facturation donnent le même à tous leurs mails.
export function cleDe(m: FetchMessageObject): string {
  const e = m.envelope;
  const date = e?.date ? new Date(e.date) : null;
  const jour = date && !Number.isNaN(date.getTime()) ? date.toISOString() : '';
  const lui = e?.messageId
    ? [e.messageId.trim(), jour]
    : [jour, e?.from?.[0]?.address?.toLowerCase() ?? '', e?.subject ?? '', String(m.size ?? '')];
  return createHash('sha256').update(lui.join('\u0000')).digest('base64url').slice(0, 32);
}

const deLaBoite = (boite: Boite) =>
  and(eq(mailExemplaires.instanceId, currentInstance), eq(mailExemplaires.boiteId, boite.id));

// Un refus se lit comme une panne, jamais comme un dossier vide : l'OS croirait tout supprimé.
async function numeros(
  client: ImapFlow,
  critere: { seen?: boolean; flagged?: boolean },
): Promise<number[]> {
  const uids = await client.search({ deleted: false, ...critere }, { uid: true });
  if (!uids) throw new SourceIndisponible('Infomaniak ne répond pas.', false);
  return uids;
}

export type Releve = {
  boite: Boite;
  dans: Dans;
  maintenant: Date;
  // Mails découverts par passage : au-delà, le relevé s'arrête et reprend au suivant.
  maximum: number;
  paquet: number;
};

async function releverDossier(
  client: ImapFlow,
  dossier: Dossier,
  { etat, uidValidite }: { etat: string; uidValidite: string },
  version: number,
  compte: { reste: number },
  { boite, dans, maintenant, paquet }: Releve,
): Promise<'fini' | 'a_suivre' | 'refuse'> {
  const duDossier = and(
    eq(mailExemplaires.dossierId, dossier.id),
    eq(mailExemplaires.disparu, false),
  );
  const verrou = await client
    .getMailboxLock(dossier.chemin, { readOnly: true })
    .catch((erreur: unknown) => {
      if (!client.usable) throw erreur;
      return null;
    });
  if (!verrou) return 'refuse';
  try {
    const presents = await numeros(client, {});
    const nonLus = await numeros(client, { seen: false });
    const suivis = await numeros(client, { flagged: true });
    const connus = await dans(async (tx) => {
      if (dossier.uidValidite !== uidValidite) {
        // Renuméroté : les anciens numéros ne disent plus rien, mais les mails y sont sans doute.
        await tx
          .update(mailExemplaires)
          .set({ uid: null })
          .where(eq(mailExemplaires.dossierId, dossier.id));
        await tx.update(mailDossiers).set({ uidValidite }).where(eq(mailDossiers.id, dossier.id));
      }
      await tx
        .update(mailExemplaires)
        .set({ disparu: true, version })
        .where(and(duDossier, sql`uid is not null and uid <> all(${entiers(presents)})`));
      const nonLu = sql`(uid = any(${entiers(nonLus)}))`;
      const suivi = sql`(uid = any(${entiers(suivis)}))`;
      await tx
        .update(mailExemplaires)
        .set({ lu: sql`not ${nonLu}`, suivi, version })
        .where(and(duDossier, sql`uid is not null and (lu = ${nonLu} or suivi <> ${suivi})`));
      const lignes = await tx
        .select({ uid: mailExemplaires.uid })
        .from(mailExemplaires)
        .where(and(duDossier, sql`uid is not null`));
      return new Set(lignes.map((l) => l.uid));
    });

    // Les plus récents d'abord : ce sont eux que Marc attend.
    const nouveaux = presents.filter((uid) => !connus.has(uid)).sort((a, b) => b - a);
    while (nouveaux.length > 0) {
      if (compte.reste <= 0) return 'a_suivre';
      const lot = nouveaux.splice(0, Math.min(paquet, compte.reste));
      compte.reste -= lot.length;
      const lus = await client.fetchAll(
        lot,
        { uid: true, envelope: true, internalDate: true, size: true, flags: true },
        { uid: true },
      );
      const lignes = lus.map((m) => ({
        instanceId: currentInstance,
        boiteId: boite.id,
        dossierId: dossier.id,
        uid: m.uid,
        cle: cleDe(m),
        messageId: m.envelope?.messageId?.replaceAll('\u0000', '').slice(0, 1000) || null,
        ecritLe: valide(m.envelope?.date),
        lu: m.flags?.has('\\Seen') ?? false,
        suivi: m.flags?.has('\\Flagged') ?? false,
        recuLe: dateDe(m) ?? maintenant,
        version,
      }));
      if (lignes.length === 0) continue;
      await dans(async (tx) => {
        await tx.delete(mailExemplaires).where(
          and(
            duDossier,
            sql`uid is null`,
            inArray(
              mailExemplaires.cle,
              lignes.map((l) => l.cle),
            ),
          ),
        );
        // Un numéro sorti puis revenu : sa ligne attendait encore que la copie en tienne compte.
        await tx
          .insert(mailExemplaires)
          .values(lignes)
          .onConflictDoUpdate({
            target: [mailExemplaires.dossierId, mailExemplaires.uid],
            set: {
              cle: sql`excluded.cle`,
              lu: sql`excluded.lu`,
              suivi: sql`excluded.suivi`,
              version,
              disparu: false,
            },
          });
      });
    }
    await dans(async (tx) => {
      await tx
        .update(mailExemplaires)
        .set({ disparu: true, version })
        .where(and(duDossier, sql`uid is null`));
      await tx
        .update(mailDossiers)
        .set({ etat, releveAt: maintenant, updatedAt: maintenant })
        .where(eq(mailDossiers.id, dossier.id));
    });
    return 'fini';
  } finally {
    verrou.release();
  }
}

// Un seul paramètre, quel que soit le nombre de mails.
const entiers = (liste: number[]) => sql`${`{${liste.join(',')}}`}::int[]`;

const valide = (d: Date | string | undefined): Date | null => {
  const date = d ? new Date(d) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};
export const dateDe = (m: FetchMessageObject): Date | null =>
  valide(m.internalDate) ?? valide(m.envelope?.date);

// Compare chaque dossier à ce que l'OS en sait. `complet` : il n'en reste pas à relever. Un dossier que le
// serveur refuse ne retient pas les autres ; à l'appelant de voir s'il peut s'en passer.
export async function relever(
  client: ImapFlow,
  releve: Releve,
): Promise<{ complet: boolean; refuses: string[] }> {
  const { boite, dans, maintenant } = releve;
  const compte = { reste: releve.maximum };
  const liste = (
    await client.list({
      statusQuery: { messages: true, uidNext: true, uidValidity: true, unseen: true },
    })
  ).filter((d) => !d.flags.has('\\Noselect') && !d.flags.has('\\NonExistent'));
  if (!liste.some((d) => /^inbox$/i.test(d.path)))
    throw new SourceIndisponible('Infomaniak ne répond pas.', false);

  const { dossiers, version } = await dans(async (tx) => {
    // Ce dont la copie a déjà tenu compte.
    await tx.execute(sql`
      delete from mail_exemplaires e
      where e.boite_id = ${boite.id} and e.disparu and e.version <= ${Number(boite.repere ?? 0)}
        and (exists (select 1 from mail_exemplaires v
               where v.boite_id = e.boite_id and v.cle = e.cle and not v.disparu)
          or not exists (select 1 from mail_messages m
               where m.boite_id = e.boite_id and m.cle = e.cle))`);
    const [haut] = await tx
      .select({ n: sql<number>`coalesce(max(version), 0)::int` })
      .from(mailExemplaires)
      .where(deLaBoite(boite));
    const suivante = Math.max(haut?.n ?? 0, Number(boite.repere ?? 0)) + 1;
    for (const d of liste)
      await tx
        .insert(mailDossiers)
        .values({
          instanceId: currentInstance,
          boiteId: boite.id,
          chemin: d.path,
          ...lireDossier(d),
        })
        .onConflictDoUpdate({
          target: [mailDossiers.boiteId, mailDossiers.chemin],
          set: {
            ...lireDossier(d),
            usage: sql`case when ${mailDossiers.oublie} then 'aucun' else excluded.usage end`,
            disparu: false,
          },
        });
    const connus = await tx
      .select()
      .from(mailDossiers)
      .where(and(eq(mailDossiers.instanceId, currentInstance), eq(mailDossiers.boiteId, boite.id)));
    // Un dossier supprimé ou renommé ailleurs : ses mails en sont sortis.
    const chemins = new Set(liste.map((d) => d.path));
    const partis = connus.filter((d) => !chemins.has(d.chemin)).map((d) => d.id);
    if (partis.length > 0) {
      await tx
        .update(mailExemplaires)
        .set({ disparu: true, version: suivante })
        .where(and(inArray(mailExemplaires.dossierId, partis), eq(mailExemplaires.disparu, false)));
      await tx
        .update(mailDossiers)
        .set({ etat: null, uidValidite: null, disparu: true })
        .where(inArray(mailDossiers.id, partis));
    }
    return { dossiers: new Map(connus.map((d) => [d.chemin, d])), version: suivante };
  });

  const ordre = (d: ListResponse) =>
    ['boite', 'envoyes'].indexOf(dossiers.get(d.path)?.usage ?? '') + 1 || 3;
  let complet = true;
  const refuses: string[] = [];
  for (const d of [...liste].sort((a, b) => ordre(a) - ordre(b))) {
    const dossier = dossiers.get(d.path);
    const s = d.status;
    if (!dossier) continue;
    if (s?.uidValidity === undefined) {
      refuses.push(d.path);
      continue;
    }
    const etat = [s.messages, s.uidNext, s.unseen].join('/');
    const uidValidite = String(s.uidValidity);
    const pareil = dossier.etat === etat && dossier.uidValidite === uidValidite;
    const recent = maintenant.getTime() - (dossier.releveAt?.getTime() ?? 0) < REVOIR;
    if (pareil && recent && dossier.usage !== 'boite') continue;
    const suite = await releverDossier(
      client,
      dossier,
      { etat, uidValidite },
      version,
      compte,
      releve,
    );
    if (suite === 'a_suivre') complet = false;
    if (suite === 'refuse') refuses.push(d.path);
  }
  return { complet, refuses };
}
