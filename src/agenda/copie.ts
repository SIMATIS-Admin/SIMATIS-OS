import { createHash } from 'node:crypto';
import {
  and,
  desc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias, type PgColumn } from 'drizzle-orm/pg-core';
import { zoned } from '../connecteurs/google/creneaux.js';
import { rendezVous } from '../crm/schema.js';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { mailBoites } from '../messages/schema.js';
import { decaler, jourDe } from '../pilotage/realisees.js';
import {
  anciens,
  heritage,
  passageVers,
  peutFinir,
  prendreLaSuite,
  reprendre,
  terminer,
  type Reprise,
} from './bascule.js';
import { surveiller } from './ecritures.js';
import { PARIS } from './fuseau.js';
import { lireIcs } from './ical.js';
import { PanneAgenda, raisonDe } from './panne.js';
import { agendaEvenements, agendaObjets, agendas, type Agenda } from './schema.js';
import type { AgendaLu, EvenementLu, LectureAgenda, Periode, SourceAgenda } from './types.js';

export const FENETRE = { avantJours: 400, apresJours: 550 };
// Au-delà, un agenda qui revient vide est suspect.
const BEAUCOUP = 20;
const UN_AN = 365 * 24 * 60;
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

// Ce que la base ne sait pas écrire : le caractère nul, et une moitié d'émoji.
function lisible<T>(v: T): T {
  if (typeof v === 'string') return v.replaceAll('\0', '').toWellFormed() as T;
  if (Array.isArray(v)) return v.map(lisible) as T;
  if (v && Object.getPrototypeOf(v) === Object.prototype)
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, lisible(x)])) as T;
  return v;
}

export type Gens = Pick<EvenementLu, 'organisateur' | 'invites' | 'maReponse'>;
const sansPersonne = (e: Gens) => !e.organisateur && e.invites.length === 0 && e.maReponse === null;

// Une série n'a qu'une fiche de rendez-vous : une seule de ses dates porte l'identifiant de l'OS.
// Rend cette date pour chaque événement, ou null si elle a été supprimée.
async function dateReliee(tx: Tx, lus: EvenementLu[]): Promise<Map<string, string | null>> {
  const relies = Map.groupBy(
    lus.filter((e) => e.idOs),
    (e) => e.uid,
  );
  const choisies = new Map<string, string | null>();
  for (const [uid, dates] of relies) {
    const idOs = dates[0]!.idOs!;
    if (dates.length === 1 && dates[0]!.occurrence === '') {
      choisies.set(uid, '');
      continue;
    }
    const connues = await tx
      .select({
        occurrence: agendaEvenements.occurrence,
        eventId: agendaEvenements.eventId,
        debut: agendaEvenements.debut,
      })
      .from(agendaEvenements)
      .where(and(eq(agendaEvenements.instanceId, currentInstance), eq(agendaEvenements.uid, uid)))
      .orderBy(agendaEvenements.debut);
    const la = new Set(dates.map((e) => e.occurrence));
    const porteuses = connues.filter((e) => e.eventId === idOs);
    const encore = porteuses.find((e) => la.has(e.occurrence));
    if (encore) choisies.set(uid, encore.occurrence);
    else if (porteuses.length > 0 && connues.some((e) => la.has(e.occurrence)))
      choisies.set(uid, null);
    else {
      // Toute la série a bougé, ou elle vient de naître : la date la plus proche de la fiche.
      const [fiche] = await tx
        .select({ debut: rendezVous.debut })
        .from(rendezVous)
        .where(and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.eventId, idOs)));
      const repere = (porteuses[0]?.debut ?? fiche?.debut)?.getTime() ?? 0;
      const ecart = (e: EvenementLu) => Math.abs(e.debut.getTime() - repere);
      choisies.set(uid, dates.toSorted((a, b) => ecart(a) - ecart(b))[0]!.occurrence);
    }
  }
  return choisies;
}

async function ecrire(
  tx: Tx,
  agenda: Agenda,
  lus: EvenementLu[],
  { reprise, gens, dates }: Pick<Contexte, 'reprise' | 'gens' | 'dates'>,
): Promise<void> {
  // Une conversion annulée a laissé ses dates ici, avec les identifiants de ce moment-là.
  if (dates)
    await tx
      .delete(agendaEvenements)
      .where(
        and(
          eq(agendaEvenements.agendaId, agenda.id),
          eq(agendaEvenements.uid, dates.uid),
          isNotNull(agendaEvenements.supprimeLe),
        ),
      );
  // Un fournisseur peut donner deux fois la même date : la dernière gagne.
  const uniques = [...new Map(lus.map((e) => [cleDe(e), e])).values()];
  const reliees = await dateReliee(tx, uniques);
  for (const lot of lots(uniques)) {
    // Un événement déjà vu dans un autre agenda, ou chez l'ancien fournisseur, garde son identifiant.
    const connus = await tx
      .select({
        uid: agendaEvenements.uid,
        occurrence: agendaEvenements.occurrence,
        eventId: agendaEvenements.eventId,
        agendaId: agendaEvenements.agendaId,
        organisateur: agendaEvenements.organisateur,
        invites: agendaEvenements.invites,
        maReponse: agendaEvenements.maReponse,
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
    const dejaVus = Map.groupBy(connus, cleDe);
    const lignes = lot.map((e): Ligne => {
      const siens =
        dates?.uid === e.uid
          ? [dates.avant(e.occurrence)].filter((c) => c !== undefined)
          : (dejaVus.get(cleDe(e)) ?? [reprise(e)].filter((c) => c !== undefined));
      const reliee = e.idOs !== null && reliees.get(e.uid) === e.occurrence;
      const eventId =
        (reliee ? e.idOs : null) ??
        // Une autre date de la série : l'identifiant de l'OS n'est pas le sien.
        siens.find((c) => e.idOs === null || c.eventId !== e.idOs)?.eventId ??
        (agenda.fournisseur === 'google' ? e.cle : identifiant(e.uid, e.occurrence));
      // Un événement importé n'a plus ses invités : l'OS garde ceux qu'il connaissait, sauf si Marc
      // vient de les changer.
      const ici = siens.find((c) => 'agendaId' in c && c.agendaId === agenda.id);
      const avec = !sansPersonne(e)
        ? undefined
        : gens?.uid === e.uid
          ? (gens.garder ?? undefined)
          : (ici ?? siens.find((c) => !sansPersonne(c)));
      return {
        ...e,
        ...(avec
          ? { organisateur: avec.organisateur, invites: avec.invites, maReponse: avec.maReponse }
          : {}),
        rappelMin: e.rappelMin === null ? null : Math.min(e.rappelMin, UN_AN),
        instanceId: agenda.instanceId,
        agendaId: agenda.id,
        supprimeLe: null,
        eventId,
        idOs: eventId.startsWith('os:') ? eventId : null,
      };
    });
    await inserer(tx, lignes);
  }
}

type Ligne = typeof agendaEvenements.$inferInsert;
// Un événement que la base refuse ne doit pas arrêter tout l'agenda : le lot est repris un par un.
async function inserer(tx: Tx, lignes: Ligne[]): Promise<void> {
  const essayer = (l: Ligne[]) =>
    tx.transaction((essai) =>
      essai
        .insert(agendaEvenements)
        .values(l)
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
        }),
    );
  try {
    await essayer(lignes);
  } catch (panne) {
    let refuses = 0;
    for (const l of lignes) await essayer([l]).catch(() => (refuses += 1));
    // Aucun ne passe : ce n'est pas la faute d'un événement.
    if (refuses === lignes.length && refuses > 1) throw panne;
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

async function retirerEvenements(tx: Tx, agenda: Agenda, cles: string[], maintenant: Date) {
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
  await retirerEvenements(tx, agenda, cles, maintenant);
}

// `reprise` : pendant un changement de fournisseur, le même événement chez l'ancien.
export type Contexte = {
  moi: string[];
  maintenant: Date;
  reprise: Reprise;
  // Un geste qui a changé les invités dit lesquels garder si l'agenda n'en rend aucun ; null : aucun.
  gens?: { uid: string; garder: Gens | null } | undefined;
  // Une conversion peut décaler la série : elle seule sait quelle date chacune était.
  dates?: { uid: string; avant: (occurrence: string) => LigneEvenement | undefined } | undefined;
};
type LigneEvenement = typeof agendaEvenements.$inferSelect;

async function deplier(
  tx: Tx,
  agenda: Agenda,
  objets: { cle: string; version: string; ics: string }[],
  { moi, maintenant, ...contexte }: Contexte,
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
    await ecrire(tx, agenda, evenements, contexte);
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
  lue: LectureAgenda,
  contexte: Contexte,
): Promise<void> {
  const { maintenant } = contexte;
  const lecture = lisible(lue);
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
    await ecrire(tx, agenda, lecture.evenements, contexte);
    if (lecture.partiel) return retirerEvenements(tx, agenda, lecture.retires ?? [], maintenant);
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
    if (lecture.partiel) {
      await retirerObjets(tx, agenda, lecture.retires, maintenant);
      return deplier(tx, agenda, objets, contexte);
    }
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
  { suivis, avant, maintenant }: { suivis: string[]; avant: Agenda[]; maintenant: Date },
): Promise<{ liste: Agenda[]; disparus: string[] }> {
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
        ...heritage({ aMoi, ...a }, avant),
      })),
    )
    .onConflictDoUpdate({
      target: [agendas.instanceId, agendas.fournisseur, agendas.cle],
      set: {
        ...Object.fromEntries(
          ['sorte', 'nom', 'couleur', 'droits', 'principal', 'genre'].map((c) => [c, nouvelle(c)]),
        ),
        // De retour après avoir disparu : ce que l'OS en savait date.
        releveLe: sql`case when ${agendas.supprimeLe} is null then ${agendas.releveLe} end`,
        supprimeLe: null,
        updatedAt: sql`now()`,
      },
    });
  const duFournisseur = and(
    eq(agendas.instanceId, currentInstance),
    eq(agendas.fournisseur, fournisseur),
  );
  const disparus = await tx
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
    )
    .returning({ id: agendas.id });
  return {
    liste: await tx
      .select()
      .from(agendas)
      .where(and(duFournisseur, isNull(agendas.supprimeLe))),
    disparus: disparus.map((a) => a.id),
  };
}

// Un rendez-vous créé dans l'OS puis changé sur le téléphone : sa fiche suit.
export async function suivreRdvOs(tx: Tx, maintenant: Date): Promise<void> {
  const [r, e] = [rendezVous, agendaEvenements];
  // L'agenda qui n'indique pas de lieu n'efface pas celui que l'OS connaît.
  const lieu = sql`coalesce(${e.lieu}, ${r.lieu})`;
  // Le même rendez-vous dans l'agenda d'un collègue peut dater : celui de Marc fait foi.
  const [copie, sien] = [alias(agendaEvenements, 'copie'), alias(agendas, 'sien')];
  const sansCopie = (parmi: SQL | undefined) =>
    notExists(
      tx
        .select({ un: sql`1` })
        .from(copie)
        .innerJoin(sien, eq(sien.id, copie.agendaId))
        .where(
          and(
            eq(copie.instanceId, currentInstance),
            isNull(sien.supprimeLe),
            eq(copie.idOs, r.eventId),
            isNull(copie.supprimeLe),
            parmi,
          ),
        ),
    );
  const aMoi = ne(agendas.sorte, 'relie');
  await tx
    .update(r)
    .set({
      titre: sql`${e.titre}`,
      debut: sql`${e.debut}`,
      fin: sql`${e.fin}`,
      lieu,
      updatedAt: maintenant,
    })
    .from(e)
    .innerJoin(agendas, eq(agendas.id, e.agendaId))
    .where(
      and(
        eq(r.instanceId, currentInstance),
        eq(e.instanceId, currentInstance),
        eq(e.idOs, r.eventId),
        isNull(e.supprimeLe),
        isNull(agendas.supprimeLe),
        ne(e.titre, ''),
        or(aMoi, sansCopie(ne(sien.sorte, 'relie'))),
        sql`(${r.titre}, ${r.debut}, ${r.fin}, ${r.lieu}) is distinct from (${e.titre}, ${e.debut}, ${e.fin}, ${lieu})`,
      ),
    );
  // Supprimé sur le téléphone : il n'aura pas lieu, sauf si son compte rendu dit le contraire. Une
  // seule fois, au passage qui le constate : Marc peut le reprendre.
  await tx
    .update(r)
    .set({ statut: 'ignore', tri: 'manuel', updatedAt: maintenant })
    .from(e)
    .innerJoin(agendas, eq(agendas.id, e.agendaId))
    .where(
      and(
        eq(r.instanceId, currentInstance),
        eq(e.instanceId, currentInstance),
        eq(e.idOs, r.eventId),
        eq(e.supprimeLe, maintenant),
        isNull(agendas.supprimeLe),
        isNull(r.compteRendu),
        sansCopie(or(ne(sien.sorte, 'relie'), eq(agendas.sorte, 'relie'))),
      ),
    );
}

async function oublier(tx: Tx, instance: Instance, liste: Agenda[], aLire: Agenda[]) {
  const ids = liste.filter((a) => !aLire.includes(a)).map((a) => a.id);
  if (ids.length === 0) return;
  for (const table of [agendaEvenements, agendaObjets])
    await tx
      .delete(table)
      .where(and(eq(table.instanceId, instance.id), inArray(table.agendaId, ids)));
  await tx
    .update(agendas)
    .set({ repere: null, deplieLe: null })
    .where(and(eq(agendas.instanceId, instance.id), inArray(agendas.id, ids)));
}

// De quand date ce qui compte : l'agenda principal, ou à défaut tous ceux que Marc a cochés.
async function fraicheur(
  tx: Tx,
  maintenant: Date,
): Promise<{ releveLe: Date | null; erreur: string | null }> {
  const suivis = await tx
    .select()
    .from(agendas)
    .where(
      and(
        eq(agendas.instanceId, currentInstance),
        isNull(agendas.supprimeLe),
        eq(agendas.suivi, true),
        // Les agendas de l'OS et ceux par lien ne dépendent pas de ce compte.
        inArray(agendas.fournisseur, ['google', 'infomaniak']),
      ),
    )
    .orderBy(desc(agendas.principal), agendas.nom);
  const principaux = suivis.filter((a) => a.principal);
  const dates = (principaux.length > 0 ? principaux : suivis).map((a) => a.releveLe);
  const panne = suivis.find((a) => a.erreur);
  return {
    releveLe: dates.includes(null)
      ? null
      : new Date(Math.min(maintenant.getTime(), ...dates.map((d) => d!.getTime()))),
    erreur: panne
      ? `L’agenda « ${panne.nomChoisi ?? panne.nom} » n’a pas été relu : ${panne.erreur}`
      : null,
  };
}

// Un relevé de tous les agendas du fournisseur. `suivis` ne sert qu'à la première rencontre d'un
// agenda ; `confirme` : Marc veut passer à ce fournisseur même s'il y manque des rendez-vous.
export async function passageAgenda(
  db: Executor,
  instance: Instance,
  source: SourceAgenda,
  {
    maintenant = new Date(),
    suivis = ['primary'],
    confirme = false,
  }: { maintenant?: Date; suivis?: string[]; confirme?: boolean } = {},
): Promise<{ adresses: string[]; releveLe: Date | null; erreur: string | null }> {
  const [adresses, lus] = [await source.adresses(), await source.agendas()];
  if (lus.length === 0) throw new PanneAgenda('Aucun agenda dans ce compte.');
  const { fournisseur } = source;
  const avant = await withInstance(db, instance.id, (tx) => anciens(tx, fournisseur));
  const { liste, disparus, reprise, connus, boites } = await withInstance(
    db,
    instance.id,
    async (tx) => ({
      ...(await rangerListe(tx, instance, fournisseur, lus, { suivis, avant, maintenant })),
      reprise: await reprendre(tx, avant),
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
    }),
  );
  // Sa boîte mail d'abord : le compte d'un agenda peut porter une adresse technique.
  const moi = [...boites.flatMap((b) => [b.adresse, ...b.alias]), ...adresses];
  const contexte = { moi, maintenant, reprise };
  const parAgenda = Map.groupBy(connus, (c) => c.agendaId);
  // L'espace d'un mandat ne garde que les agendas choisis pour lui : les autres ne le concernent pas.
  const aLire = instance.type === 'propre' ? liste : liste.filter((a) => a.suivi);
  await withInstance(db, instance.id, (tx) => oublier(tx, instance, liste, aLire));
  const pannes: unknown[] = [];
  const premiers: string[] = [];
  for (const agenda of aLire) {
    const unGesteEstPasse = surveiller(agenda.id);
    try {
      const lecture = await source.lire(
        agenda.cle,
        {
          repere: agenda.repere,
          connus: new Map((parAgenda.get(agenda.id) ?? []).map((c) => [c.cle, c.version])),
        },
        periodeDe(maintenant),
      );
      // Lu trop tôt pour connaître ce geste : le prochain relevé fera foi.
      if (unGesteEstPasse()) continue;
      await withInstance(db, instance.id, (tx) => ranger(tx, agenda, lecture, contexte));
      if (!agenda.releveLe) premiers.push(agenda.id);
    } catch (erreur) {
      pannes.push(erreur);
      await withInstance(db, instance.id, (tx) =>
        tx
          .update(agendas)
          .set({ erreur: raisonDe(erreur) })
          .where(eq(agendas.id, agenda.id)),
      );
    }
  }
  if (pannes.length > 0 && pannes.length === aLire.length) throw pannes[0];
  const etat = await withInstance(db, instance.id, async (tx) => {
    await prendreLaSuite(tx, fournisseur, { premiers, disparus }, maintenant);
    const passage = await passageVers(tx, fournisseur, maintenant);
    const fini = !passage || peutFinir(passage, confirme);
    if (passage && fini) await terminer(tx, fournisseur, avant, maintenant);
    await suivreRdvOs(tx, maintenant);
    const { releveLe, erreur } = await fraicheur(tx, maintenant);
    return {
      releveLe,
      erreur: fini
        ? erreur
        : 'Le changement d’agenda n’est pas fini : voyez Paramètres > Connexions.',
    };
  });
  return { adresses: [...new Set(moi.map((a) => a.toLowerCase()))], ...etat };
}
