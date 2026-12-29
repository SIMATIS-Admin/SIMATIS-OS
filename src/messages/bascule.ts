import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { Database, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { rangerLibelles, SANS_DOSSIER } from './copie.js';
import { etatDe } from './infomaniak/etat.js';
import { AutreBoite, FIN } from './passage.js';
import {
  mailBoites,
  mailDossiers,
  mailExemplaires,
  mailLibelles,
  mailMessageLibelles,
  mailMessages,
  type Boite,
} from './schema.js';

// Passer de Gmail à Infomaniak sans rien perdre. Les mails y ont été importés à part ; ici, chaque mail
// déjà copié est retrouvé là-bas et change de clé. Sa conversation, ses libellés et ce que le pilote y
// a fait ne bougent pas.

// Deux mails d'un même logiciel peuvent porter le même identifiant : au-delà, ce sont deux mails.
const ECART_MAX = 48 * 60 * 60_000;
// Après la bascule, ce qui arrive est le plus souvent un nouveau mail : le confondre avec un ancien le
// ferait disparaître, alors qu'un doublon se voit.
const ECART_TARDIF = 10 * 60_000;

type Mail = { id: string; messageId: string | null; recuLe: Date };
// Un mail chez Infomaniak, avec les dates de tous ses exemplaires.
type Candidat = { cle: string; messageId: string | null; dates: Date[] };

const seconde = (d: Date) => Math.floor(d.getTime() / 1000);
const nu = (messageId: string | null) => messageId?.trim().replace(/^<|>$/g, '') || null;

// Rend la clé de chaque mail retrouvé. Un candidat ne sert qu'une fois.
export function apparier(
  mails: Mail[],
  candidats: Candidat[],
  ecartMax = ECART_MAX,
): Map<string, string> {
  const trouves = new Map<string, string>();
  const parId = Map.groupBy(
    candidats.filter((c) => nu(c.messageId)),
    (c) => nu(c.messageId)!,
  );
  for (const [messageId, liste] of Map.groupBy(
    mails.filter((m) => nu(m.messageId)),
    (m) => nu(m.messageId)!,
  )) {
    const paires = liste
      .flatMap((mail) =>
        (parId.get(messageId) ?? []).map(({ cle, dates }) => ({
          id: mail.id,
          cle,
          ecart: Math.min(...dates.map((d) => Math.abs(d.getTime() - mail.recuLe.getTime()))),
        })),
      )
      .filter((p) => p.ecart <= ecartMax)
      .sort((a, b) => a.ecart - b.ecart);
    const pris = new Set<string>();
    for (const { id, cle } of paires) {
      if (trouves.has(id) || pris.has(cle)) continue;
      trouves.set(id, cle);
      pris.add(cle);
    }
  }
  // Sans identifiant, seule la date les relie : il faut n'avoir aucun doute.
  const parSeconde = Map.groupBy(
    candidats
      .filter((c) => !nu(c.messageId))
      .flatMap((c) => [...new Set(c.dates.map(seconde))].map((s) => ({ s, cle: c.cle }))),
    (c) => c.s,
  );
  const reclames = [
    ...Map.groupBy(
      mails.filter((m) => !nu(m.messageId)),
      (m) => seconde(m.recuLe),
    ),
  ].flatMap(([s, liste]) => {
    const la = parSeconde.get(s) ?? [];
    return liste.length === 1 && la.length === 1 ? [{ id: liste[0]!.id, cle: la[0]!.cle }] : [];
  });
  // Arrivé à la seconde d'un mail et écrit à celle d'un autre : on ne sait pas lequel c'est.
  for (const [cle, liste] of Map.groupBy(reclames, (r) => r.cle))
    if (liste.length === 1) trouves.set(liste[0]!.id, cle);
  return trouves;
}

// Gmail compte les parties d'un mail à partir de zéro, IMAP à partir de un : « 0.1 » devient « 1.2 », et
// un mail d'une seule partie, « » devient « 1 ».
const numeroImap = (colonne: string) =>
  sql.raw(`case when ${colonne} = '' then '1' else (
    select string_agg((n::int + 1)::text, '.' order by rang)
    from unnest(string_to_array(${colonne}, '.')) with ordinality u(n, rang)) end`);

// La copie change de fournisseur sur place. Ses mails se retrouvent au premier relevé complet.
export async function commencerBascule(
  db: Database,
  instance: Instance,
  adresse: string,
  maintenant = new Date(),
): Promise<void> {
  await withInstance(db, instance.id, async (tx) => {
    const [boite] = await tx
      .select()
      .from(mailBoites)
      .where(eq(mailBoites.instanceId, currentInstance))
      .for('update');
    if (boite?.fournisseur !== 'gmail') return;
    if (boite.adresse !== adresse.toLowerCase())
      throw new AutreBoite(
        `L’OS copie la boîte ${boite.adresse}, et la messagerie branchée est celle de ${adresse}. Branchez la même adresse dans Paramètres > Connexions.`,
      );
    await tx
      .update(mailBoites)
      .set({
        fournisseur: 'infomaniak',
        basculeAt: maintenant,
        basculeBilan: null,
        // Rien n'est encore connu là-bas, et les clés en attente étaient celles de Gmail.
        repere: '0',
        curseur: FIN,
        aLire: [],
        misDeCote: [],
        libellesAt: null,
        echecs: 0,
        prochainEssaiAt: null,
        erreur: null,
        aReconnecter: false,
        updatedAt: maintenant,
      })
      .where(eq(mailBoites.id, boite.id));
    await tx
      .update(mailMessages)
      .set({ source: 'gmail', sourceId: mailMessages.cle })
      .where(eq(mailMessages.boiteId, boite.id));
    // Chaque libellé adoptera le dossier du même nom.
    await tx
      .update(mailLibelles)
      .set({ cle: sql`${SANS_DOSSIER} || ${mailLibelles.id}` })
      .where(eq(mailLibelles.boiteId, boite.id));
    await tx.execute(sql`
      update mail_pieces p set cle = ${numeroImap('p.cle')}
      from mail_messages m where m.id = p.message_id and m.boite_id = ${boite.id}`);
    await tx.execute(sql`
      update mail_redaction_pieces p set cle_piece = ${numeroImap('p.cle_piece')}
      from mail_redactions r
      where r.id = p.redaction_id and r.boite_id = ${boite.id} and p.cle_message is not null`);
  });
}

const memes = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

// Ce qu'Infomaniak contient, par mail.
async function exemplairesDe(tx: Tx, boite: Boite, filtre?: SQL) {
  const exemplaires = await tx
    .select({
      uid: sql<number>`coalesce(${mailExemplaires.uid}, 0)::int`,
      chemin: mailDossiers.chemin,
      usage: mailDossiers.usage,
      cle: mailExemplaires.cle,
      messageId: mailExemplaires.messageId,
      ecritLe: mailExemplaires.ecritLe,
      recuLe: mailExemplaires.recuLe,
      lu: mailExemplaires.lu,
      suivi: mailExemplaires.suivi,
      version: mailExemplaires.version,
      disparu: mailExemplaires.disparu,
    })
    .from(mailExemplaires)
    .innerJoin(mailDossiers, eq(mailDossiers.id, mailExemplaires.dossierId))
    .where(
      and(
        eq(mailExemplaires.instanceId, currentInstance),
        eq(mailExemplaires.boiteId, boite.id),
        eq(mailExemplaires.disparu, false),
        filtre,
      ),
    );
  return Map.groupBy(exemplaires, (e) => e.cle);
}

// Donne à chaque mail de la copie retrouvé là-bas sa nouvelle clé. Rend les mails retrouvés.
async function relier(
  tx: Tx,
  boite: Boite,
  parCle: Awaited<ReturnType<typeof exemplairesDe>>,
  maintenant: Date,
  { filtre, ecartMax }: { filtre?: SQL; ecartMax?: number } = {},
) {
  const mails = await tx
    .select({
      id: mailMessages.id,
      cle: mailMessages.cle,
      messageId: mailMessages.messageId,
      recuLe: mailMessages.recuLe,
      lu: mailMessages.lu,
      suivi: mailMessages.suivi,
      emplacements: mailMessages.emplacements,
    })
    .from(mailMessages)
    .where(
      and(eq(mailMessages.instanceId, currentInstance), eq(mailMessages.boiteId, boite.id), filtre),
    );
  const portes = Map.groupBy(
    await tx
      .select({ messageId: mailMessageLibelles.messageId, cle: mailLibelles.cle })
      .from(mailMessageLibelles)
      .innerJoin(mailLibelles, eq(mailLibelles.id, mailMessageLibelles.libelleId))
      .where(
        and(
          eq(mailMessageLibelles.instanceId, currentInstance),
          eq(mailLibelles.boiteId, boite.id),
        ),
      ),
    (l) => l.messageId,
  );
  const trouves = apparier(
    mails,
    [...parCle].map(([cle, tous]) => ({
      cle,
      messageId: tous[0]!.messageId,
      dates: tous.flatMap((e) => (e.ecritLe ? [e.recuLe, e.ecritLe] : [e.recuLe])),
    })),
    ecartMax,
  );
  // L'OS a raison : ce qui est rangé autrement là-bas y sera remis.
  const retrouves = mails.flatMap((m) => {
    const cle = trouves.get(m.id);
    if (!cle) return [];
    const la = etatDe(cle, parCle.get(cle)!);
    const deplace =
      !memes(la.emplacements, m.emplacements) ||
      !memes(
        la.libelles,
        (portes.get(m.id) ?? []).map((l) => l.cle),
      );
    return [
      {
        id: m.id,
        avant: m.cle,
        cle,
        deplace,
        differe: deplace || la.lu !== m.lu || la.suivi !== m.suivi,
      },
    ];
  });
  const colonne = <K extends keyof (typeof retrouves)[number]>(k: K, type: string) =>
    liste(
      retrouves.map((r) => r[k]),
      type,
    );
  await tx.execute(sql`
    update mail_messages m
    set cle = v.cle, vu_at = ${maintenant}, seul_ici = false, a_deplacer = v.deplace,
      a_pousser_at = case when v.differe then ${maintenant}::timestamptz end
    from unnest(${colonne('id', 'uuid')}, ${colonne('cle', 'text')},
      ${colonne('differe', 'boolean')}, ${colonne('deplace', 'boolean')}) v(id, cle, differe, deplace)
    where m.id = v.id`);
  await tx.execute(sql`
    update mail_redaction_pieces p set cle_message = v.cle
    from mail_redactions r,
      unnest(${colonne('avant', 'text')}, ${colonne('cle', 'text')}) v(avant, cle)
    where r.id = p.redaction_id and r.boite_id = ${boite.id} and p.cle_message = v.avant`);
  const connus = new Set(trouves.values());
  return { retrouves, absents: mails.filter((m) => !trouves.has(m.id)).map((m) => m.id), connus };
}
const liste = (valeurs: (string | boolean)[], type: string) =>
  sql`${sql.param(valeurs)}::${sql.raw(type)}[]`;

// Quand tous les dossiers sont connus. Une seule fois : la bascule est finie au retour.
export async function retrouver(tx: Tx, boite: Boite, maintenant: Date): Promise<void> {
  const [encore] = await tx
    .select({ basculeAt: mailBoites.basculeAt })
    .from(mailBoites)
    .where(eq(mailBoites.id, boite.id))
    .for('update');
  if (!encore?.basculeAt) return;

  const dossiers = await tx
    .select({ cle: mailDossiers.chemin, nom: mailDossiers.nom })
    .from(mailDossiers)
    .where(
      and(
        eq(mailDossiers.instanceId, currentInstance),
        eq(mailDossiers.boiteId, boite.id),
        eq(mailDossiers.usage, 'libelle'),
      ),
    );
  await rangerLibelles(
    tx,
    boite,
    dossiers.map((d) => ({ ...d, fond: null, encre: null })),
  );

  const parCle = await exemplairesDe(tx, boite);
  const { retrouves, absents, connus } = await relier(tx, boite, parCle, maintenant);
  await tx.execute(
    sql`update mail_messages set seul_ici = true where id = any(${liste(absents, 'uuid')})`,
  );
  const inconnus = [...parCle]
    .filter(([cle]) => !connus.has(cle))
    .map(([cle, tous]) => ({ cle, le: Math.max(...tous.map((e) => e.recuLe.getTime())) }))
    .sort((a, b) => b.le - a.le);
  await tx
    .update(mailBoites)
    .set({
      basculeAt: null,
      basculeBilan: {
        retrouves: retrouves.length,
        gardes: absents.length,
        ranges: retrouves.filter((r) => r.differe).length,
        le: maintenant.toISOString(),
      },
      repere: String(Math.max(0, ...[...parCle.values()].flat().map((e) => e.version))),
      aLire: inconnus.map((i) => i.cle),
      updatedAt: maintenant,
    })
    .where(eq(mailBoites.id, boite.id));
}

// Un mail gardé seulement ici peut arriver plus tard chez Infomaniak : import relancé, réception en
// double. C'est le même mail, pas un nouveau. À chaque relevé complet, avant de lire les arrivées.
export async function relierTardifs(tx: Tx, boite: Boite, maintenant: Date): Promise<void> {
  const [ici] = await tx
    .select({ bilan: mailBoites.basculeBilan })
    .from(mailBoites)
    .where(eq(mailBoites.id, boite.id))
    .for('update');
  const [seul] = await tx
    .select({ id: mailMessages.id })
    .from(mailMessages)
    .where(
      and(
        eq(mailMessages.instanceId, currentInstance),
        eq(mailMessages.boiteId, boite.id),
        eq(mailMessages.seulIci, true),
      ),
    )
    .limit(1);
  if (!ici || !seul) return;
  const parCle = await exemplairesDe(
    tx,
    boite,
    sql`not exists (select 1 from mail_messages m
      where m.boite_id = ${boite.id} and m.cle = ${mailExemplaires.cle})`,
  );
  if (parCle.size === 0) return;
  const { retrouves } = await relier(tx, boite, parCle, maintenant, {
    filtre: eq(mailMessages.seulIci, true),
    ecartMax: ECART_TARDIF,
  });
  if (retrouves.length === 0 || !ici.bilan) return;
  await tx
    .update(mailBoites)
    .set({
      basculeBilan: {
        ...ici.bilan,
        retrouves: ici.bilan.retrouves + retrouves.length,
        gardes: Math.max(0, ici.bilan.gardes - retrouves.length),
      },
    })
    .where(eq(mailBoites.id, boite.id));
}
