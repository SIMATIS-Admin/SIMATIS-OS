import { createHash } from 'node:crypto';
import { and, eq, getTableColumns, gt, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { zoned } from '../connecteurs/google/creneaux.js';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { mailBoites } from '../messages/schema.js';
import { decaler, jourDe } from '../pilotage/realisees.js';
import { PARIS } from './fuseau.js';
import { lireIcs } from './ical.js';
import { agendaEvenements, agendaObjets, agendas, type Agenda } from './schema.js';
import type { AgendaLu, EvenementLu, LectureAgenda, Periode, SourceAgenda } from './types.js';

export const FENETRE = { avantJours: 400, apresJours: 550 };
// Au-delà, un agenda qui revient vide est suspect.
const BEAUCOUP = 20;
const PAR_LOT = 400;

export const periodeDe = (maintenant: Date): Periode => {
  const jour = jourDe(maintenant);
  return {
    du: zoned(decaler(jour, -FENETRE.avantJours), '00:00', PARIS),
    au: zoned(decaler(jour, FENETRE.apresJours), '00:00', PARIS),
  };
};

export const identifiant = (uid: string, occurrence: string): string =>
  `ev:${createHash('sha256').update(`${uid}\n${occurrence}`).digest('base64url').slice(0, 22)}`;

const cleDe = (e: { uid: string; occurrence: string }) => `${e.uid}\n${e.occurrence}`;
const lots = <T>(liste: T[]): T[][] =>
  Array.from({ length: Math.ceil(liste.length / PAR_LOT) }, (_, n) =>
    liste.slice(n * PAR_LOT, (n + 1) * PAR_LOT),
  );
// Un seul paramètre, quel que soit le nombre de valeurs.
const parmi = (colonne: PgColumn, valeurs: string[]) =>
  sql`${colonne} = any(${sql.param(valeurs)}::text[])`;

// Ce qui se compare d'un relevé à l'autre ; le reste dit seulement de quelle ligne il s'agit.
const REPERES = ['id', 'instanceId', 'source', 'sourceId', 'createdAt', 'updatedAt', 'agendaId'];
const colonnes = Object.entries(getTableColumns(agendaEvenements)).filter(
  ([nom]) => ![...REPERES, 'eventId', 'uid', 'occurrence'].includes(nom),
);
const nouvelle = (nom: string) => sql`excluded.${sql.identifier(nom)}`;

async function ecrire(tx: Tx, agenda: Agenda, lus: EvenementLu[]): Promise<void> {
  // Un fournisseur peut donner deux fois la même date : la dernière gagne.
  const uniques = [...new Map(lus.map((e) => [cleDe(e), e])).values()];
  for (const lot of lots(uniques)) {
    // Un événement déjà vu dans un autre agenda, ou chez l'ancien fournisseur, garde son identifiant.
    const connus = await tx
      .select({
        uid: agendaEvenements.uid,
        occurrence: agendaEvenements.occurrence,
        eventId: agendaEvenements.eventId,
      })
      .from(agendaEvenements)
      .where(
        and(
          eq(agendaEvenements.instanceId, currentInstance),
          parmi(
            agendaEvenements.uid,
            lot.map((e) => e.uid),
          ),
        ),
      )
      .orderBy(agendaEvenements.createdAt);
    const eventIds = new Map(connus.toReversed().map((c) => [cleDe(c), c.eventId]));
    await tx
      .insert(agendaEvenements)
      .values(
        lot.map((e) => ({
          ...e,
          instanceId: agenda.instanceId,
          agendaId: agenda.id,
          supprimeLe: null,
          eventId:
            e.idOs ??
            eventIds.get(cleDe(e)) ??
            (agenda.fournisseur === 'google' ? e.cle : identifiant(e.uid, e.occurrence)),
        })),
      )
      .onConflictDoUpdate({
        target: [agendaEvenements.agendaId, agendaEvenements.uid, agendaEvenements.occurrence],
        set: {
          ...Object.fromEntries(colonnes.map(([cle, c]) => [cle, nouvelle(c.name)])),
          updatedAt: sql`now()`,
        },
        setWhere: sql`(${sql.join(
          colonnes.map(([, c]) => sql`${c}`),
          sql`, `,
        )}) is distinct from (${sql.join(
          colonnes.map(([, c]) => nouvelle(c.name)),
          sql`, `,
        )})`,
      });
  }
}

// Retire ce qui n'a pas été relu. Hors de la période, l'absence ne veut rien dire.
async function retirerAbsents(
  tx: Tx,
  agenda: Agenda,
  lus: EvenementLu[],
  { du, au }: Periode,
  maintenant: Date,
  cles?: string[],
): Promise<void> {
  const vus = new Set(lus.map(cleDe));
  const enPlace = await tx
    .select({
      id: agendaEvenements.id,
      uid: agendaEvenements.uid,
      occurrence: agendaEvenements.occurrence,
      debut: agendaEvenements.debut,
    })
    .from(agendaEvenements)
    .where(
      and(
        eq(agendaEvenements.agendaId, agenda.id),
        isNull(agendaEvenements.supprimeLe),
        cles && parmi(agendaEvenements.cle, cles),
      ),
    );
  const absents = enPlace.filter((e) => e.debut >= du && e.debut < au && !vus.has(cleDe(e)));
  for (const lot of lots(absents))
    await tx
      .update(agendaEvenements)
      .set({ supprimeLe: maintenant })
      .where(
        inArray(
          agendaEvenements.id,
          lot.map((e) => e.id),
        ),
      );
}

async function retirerObjets(
  tx: Tx,
  agenda: Agenda,
  cles: string[],
  maintenant: Date,
): Promise<void> {
  if (cles.length === 0) return;
  await tx
    .delete(agendaObjets)
    .where(
      and(
        eq(agendaObjets.agendaId, agenda.id),
        sql`${agendaObjets.cle} = any(${sql.param(cles)}::text[])`,
      ),
    );
  await tx
    .update(agendaEvenements)
    .set({ supprimeLe: maintenant })
    .where(
      and(
        eq(agendaEvenements.agendaId, agenda.id),
        isNull(agendaEvenements.supprimeLe),
        parmi(agendaEvenements.cle, cles),
      ),
    );
}

type Contexte = { moi: string[]; maintenant: Date };

async function deplier(
  tx: Tx,
  agenda: Agenda,
  objets: { cle: string; version: string; ics: string }[],
  { moi, maintenant }: Contexte,
): Promise<void> {
  const periode = periodeDe(maintenant);
  for (const lot of lots(objets)) {
    // Un fichier illisible n'efface pas ce que l'OS en savait.
    const lus = lot.flatMap((o) => {
      try {
        return [{ cle: o.cle, evenements: lireIcs(o.ics, { ...periode, moi, ...o }) }];
      } catch {
        return [];
      }
    });
    const evenements = lus.flatMap((l) => l.evenements);
    await ecrire(tx, agenda, evenements);
    await retirerAbsents(
      tx,
      agenda,
      evenements,
      periode,
      maintenant,
      lus.map((l) => l.cle),
    );
  }
}

async function resteAVenir(tx: Tx, agenda: Agenda, maintenant: Date): Promise<number> {
  return tx.$count(
    agendaEvenements,
    and(
      eq(agendaEvenements.agendaId, agenda.id),
      isNull(agendaEvenements.supprimeLe),
      gt(agendaEvenements.fin, maintenant),
    ),
  );
}

const revientVide = (l: LectureAgenda, maintenant: Date): boolean =>
  'evenements' in l
    ? !l.partiel && !l.evenements.some((e) => e.fin > maintenant)
    : l.presents?.length === 0;

// Range une lecture. Un essai : si elle échoue, l'agenda reste tel qu'il était.
export async function ranger(
  tx: Tx,
  agenda: Agenda,
  lecture: LectureAgenda,
  contexte: Contexte,
): Promise<void> {
  const { maintenant } = contexte;
  const suite: Partial<Agenda> = { releveLe: maintenant, erreur: null, videLe: null };
  if (
    !agenda.videLe &&
    revientVide(lecture, maintenant) &&
    (await resteAVenir(tx, agenda, maintenant)) > BEAUCOUP
  ) {
    await tx
      .update(agendas)
      .set({
        videLe: maintenant,
        erreur: `L’agenda « ${agenda.nomChoisi ?? agenda.nom} » est revenu vide : l’OS garde sa copie et vérifie au prochain relevé.`,
      })
      .where(eq(agendas.id, agenda.id));
    return;
  }
  if ('evenements' in lecture) {
    await ecrire(tx, agenda, lecture.evenements);
    if (lecture.partiel) return;
    await retirerAbsents(tx, agenda, lecture.evenements, periodeDe(maintenant), maintenant);
  } else {
    const { objets, presents } = lecture;
    for (const lot of lots(objets))
      await tx
        .insert(agendaObjets)
        .values(lot.map((o) => ({ ...o, instanceId: agenda.instanceId, agendaId: agenda.id })))
        .onConflictDoUpdate({
          target: [agendaObjets.agendaId, agendaObjets.cle],
          set: { version: nouvelle('version'), ics: nouvelle('ics'), updatedAt: sql`now()` },
        });
    const connus = await tx
      .select({ cle: agendaObjets.cle })
      .from(agendaObjets)
      .where(eq(agendaObjets.agendaId, agenda.id));
    const la = presents && new Set(presents);
    await retirerObjets(
      tx,
      agenda,
      [...lecture.retires, ...(la ? connus.map((c) => c.cle).filter((c) => !la.has(c)) : [])],
      maintenant,
    );
    // Chaque jour, tout est déplié à nouveau : la période a avancé.
    const aujourdhui = jourDe(maintenant);
    const aDeplier =
      agenda.deplieLe === aujourdhui
        ? objets
        : await tx
            .select({ cle: agendaObjets.cle, version: agendaObjets.version, ics: agendaObjets.ics })
            .from(agendaObjets)
            .where(eq(agendaObjets.agendaId, agenda.id));
    await deplier(tx, agenda, aDeplier, contexte);
    suite.repere = lecture.repere;
    suite.deplieLe = aujourdhui;
  }
  await tx.update(agendas).set(suite).where(eq(agendas.id, agenda.id));
}

const estSuivi = (a: AgendaLu, suivis: string[]) =>
  suivis.includes(a.cle) || (a.principal && suivis.includes('primary'));

async function rangerListe(
  tx: Tx,
  instance: Instance,
  fournisseur: SourceAgenda['fournisseur'],
  lus: AgendaLu[],
  { suivis, maintenant }: { suivis: string[]; maintenant: Date },
): Promise<Agenda[]> {
  const uniques = [...new Map(lus.map((a) => [a.cle, a])).values()];
  await tx
    .insert(agendas)
    .values(
      uniques.map(({ aMoi, ...a }) => ({
        ...a,
        instanceId: instance.id,
        fournisseur,
        sorte: aMoi ? ('moi' as const) : ('relie' as const),
        suivi: estSuivi({ aMoi, ...a }, suivis),
      })),
    )
    .onConflictDoUpdate({
      target: [agendas.instanceId, agendas.fournisseur, agendas.cle],
      set: {
        ...Object.fromEntries(
          ['sorte', 'nom', 'couleur', 'droits', 'principal', 'genre'].map((c) => [c, nouvelle(c)]),
        ),
        supprimeLe: null,
        updatedAt: sql`now()`,
      },
    });
  const duFournisseur = and(
    eq(agendas.instanceId, currentInstance),
    eq(agendas.fournisseur, fournisseur),
  );
  await tx
    .update(agendas)
    .set({ supprimeLe: maintenant })
    .where(
      and(
        duFournisseur,
        isNull(agendas.supprimeLe),
        notInArray(
          agendas.cle,
          uniques.map((a) => a.cle),
        ),
      ),
    );
  return tx
    .select()
    .from(agendas)
    .where(and(duFournisseur, isNull(agendas.supprimeLe)));
}

// Un relevé de tous les agendas du fournisseur. `suivis` ne sert qu'à la première rencontre d'un agenda.
export async function passageAgenda(
  db: Executor,
  instance: Instance,
  source: SourceAgenda,
  { maintenant = new Date(), suivis = ['primary'] }: { maintenant?: Date; suivis?: string[] } = {},
): Promise<void> {
  const [adresses, lus] = [await source.adresses(), await source.agendas()];
  if (lus.length === 0) throw new Error('Aucun agenda dans ce compte.');
  const { liste, connus, boites } = await withInstance(db, instance.id, async (tx) => ({
    liste: await rangerListe(tx, instance, source.fournisseur, lus, { suivis, maintenant }),
    connus: await tx
      .select({
        agendaId: agendaObjets.agendaId,
        cle: agendaObjets.cle,
        version: agendaObjets.version,
      })
      .from(agendaObjets)
      .where(eq(agendaObjets.instanceId, currentInstance)),
    // Marc est aussi invité par l'adresse et les alias de sa boîte mail.
    boites: await tx
      .select({ adresse: mailBoites.adresse, alias: mailBoites.alias })
      .from(mailBoites)
      .where(eq(mailBoites.instanceId, currentInstance)),
  }));
  const moi = [...adresses, ...boites.flatMap((b) => [b.adresse, ...b.alias])];
  const contexte = { moi, maintenant };
  const parAgenda = Map.groupBy(connus, (c) => c.agendaId);
  const pannes: unknown[] = [];
  for (const agenda of liste) {
    try {
      const lecture = await source.lire(
        agenda.cle,
        {
          repere: agenda.repere,
          connus: new Map((parAgenda.get(agenda.id) ?? []).map((c) => [c.cle, c.version])),
        },
        periodeDe(maintenant),
      );
      await withInstance(db, instance.id, (tx) => ranger(tx, agenda, lecture, contexte));
    } catch (erreur) {
      pannes.push(erreur);
      await withInstance(db, instance.id, (tx) =>
        tx
          .update(agendas)
          .set({ erreur: erreur instanceof Error ? erreur.message : 'Lecture impossible' })
          .where(eq(agendas.id, agenda.id)),
      );
    }
  }
  if (pannes.length === liste.length) throw pannes[0];
}
