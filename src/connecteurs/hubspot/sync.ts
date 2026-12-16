import { and, eq, inArray, or } from 'drizzle-orm';
import { connexions } from '../../connexions/schema.js';
import { remplacerLiensHubspot, reparerPrincipaux } from '../../crm/liens.js';
import { supprimerLocalement, verifierSansBloquant } from '../../crm/suppression.js';
import { sujets } from '../../inbox/schema.js';
import { logEvent } from '../../journal/service.js';
import type { SyncCtx, SyncReport } from '../../connexions/types.js';
import {
  activites,
  contacts,
  entreprises,
  opportunites,
  rdvLiens,
  taches,
} from '../../crm/schema.js';
import type { Tx } from '../../db.js';
import { currentInstance } from '../../db/columns.js';
import { HubspotError, type HsObject, type HubspotClient } from './client.js';
import { domaineExclu } from './domaines.js';
import {
  ENGAGEMENTS,
  mapCompany,
  mapContact,
  mapDeal,
  mapEngagement,
  mapStages,
  mapTask,
  PROPRIETES,
  proprietes,
  proprietesDatesEtapes,
} from './mapping.js';
import { parseReglages } from './reglages.js';

const SOURCE = 'hubspot';
const LIBELLES = { notes: 'Notes', calls: 'Appels', emails: 'Emails', meetings: 'Réunions' };
const DROITS: Partial<Record<keyof typeof LIBELLES, string>> = { emails: 'sales-email-read' };
// Overlap with the previous pass: a record modified during it is read again rather than missed.
const MARGE_MS = 5 * 60_000;

type MirrorTable =
  typeof entreprises | typeof contacts | typeof opportunites | typeof taches | typeof activites;

// Local id of each record already mirrored from HubSpot, by HubSpot id.
async function localIds(tx: Tx, table: MirrorTable, sourceIds: string[]) {
  const map = new Map<string, string>();
  if (sourceIds.length === 0) return map;
  const rows = await tx
    .select({ id: table.id, sourceId: table.sourceId })
    .from(table)
    .where(
      and(
        eq(table.instanceId, currentInstance),
        eq(table.source, SOURCE),
        inArray(table.sourceId, sourceIds),
      ),
    );
  for (const r of rows) if (r.sourceId) map.set(r.sourceId, r.id);
  return map;
}

// Updates the copy, or creates it; never deletes (HubSpot is the reference, the OS a copy).
async function upsert(
  tx: Tx,
  table: MirrorTable,
  existing: Map<string, string>,
  sourceId: string,
  values: Record<string, unknown>,
  report: SyncReport,
) {
  const id = existing.get(sourceId);
  if (id) {
    await tx
      .update(table)
      .set({ ...values, updatedAt: new Date() })
      .where(and(eq(table.instanceId, currentInstance), eq(table.id, id)));
    report.maj += 1;
  } else {
    const [row] = await tx
      .insert(table)
      .values({ instanceId: currentInstance, source: SOURCE, sourceId, ...values } as never)
      .returning({ id: table.id });
    if (row) existing.set(sourceId, row.id);
    report.crees += 1;
  }
}

const premiers = (m: Map<string, string[]>): Map<string, string> =>
  new Map([...m].flatMap(([k, v]) => (v[0] ? [[k, v[0]] as [string, string]] : [])));

// Links of each copied record as local ids, the first one being the primary.
function liensDe(
  lus: { sourceId: string; cibles: (string | null)[] }[],
  existing: Map<string, string>,
  local: (sourceId: string | null) => string | null,
) {
  const out = new Map<string, { cibles: string[]; principal: string | null }>();
  for (const { sourceId, cibles } of lus) {
    const owner = existing.get(sourceId);
    if (!owner) continue;
    const ids = [...new Set(cibles.map(local).filter((c): c is string => c !== null))];
    out.set(owner, { cibles: ids, principal: ids[0] ?? null });
  }
  return out;
}

export async function syncHubspot(ctx: SyncCtx, client: HubspotClient): Promise<SyncReport> {
  const reglages = parseReglages(ctx.reglages);
  const exclus = reglages.champsExclus;
  const domaines = reglages.domainesExclus;
  const since = ctx.derniereSynchro ? new Date(ctx.derniereSynchro.getTime() - MARGE_MS) : null;
  const read = (type: keyof typeof PROPRIETES, extra: string[] = []) => {
    const props = [...proprietes(type, exclus), ...extra];
    return since ? client.modifiedSince(type, since, props) : client.listAll(type, props);
  };
  const report: SyncReport = { lus: 0, crees: 0, maj: 0, erreurs: [] };
  const suit = (o: (typeof reglages.objets)[number]) => reglages.objets.includes(o);

  const companyIds = new Map<string, string>();
  if (suit('entreprises')) {
    const lues = await read('companies');
    const companies = lues.filter((c) => !domaineExclu(c.properties.domain, domaines));
    await retirerSources(
      ctx.tx,
      entreprises,
      lues.filter((c) => !companies.includes(c)),
    );
    report.lus += companies.length;
    const existing = await localIds(
      ctx.tx,
      entreprises,
      companies.map((c) => c.id),
    );
    for (const c of companies) {
      await upsert(ctx.tx, entreprises, existing, c.id, mapCompany(c), report);
    }
    for (const [k, v] of existing) companyIds.set(k, v);
  }

  const resolve = async (
    table: MirrorTable,
    cache: Map<string, string>,
    ids: (string | null)[],
  ) => {
    const missing = [...new Set(ids.filter((i): i is string => !!i && !cache.has(i)))];
    for (const [k, v] of await localIds(ctx.tx, table, missing)) cache.set(k, v);
    return (sourceId: string | null) => (sourceId ? (cache.get(sourceId) ?? null) : null);
  };

  const contactIds = new Map<string, string>();
  if (suit('contacts')) {
    const lus = await read('contacts');
    const list = lus.filter((c) => !domaineExclu(c.properties.email, domaines));
    await retirerSources(
      ctx.tx,
      contacts,
      lus.filter((c) => !list.includes(c)),
    );
    report.lus += list.length;
    const existing = await localIds(
      ctx.tx,
      contacts,
      list.map((c) => c.id),
    );
    const company = await resolve(
      entreprises,
      companyIds,
      list.map((c) => c.properties.associatedcompanyid ?? null),
    );
    for (const c of list) {
      const { entrepriseSourceId, ...values } = mapContact(c);
      await upsert(
        ctx.tx,
        contacts,
        existing,
        c.id,
        { ...values, entrepriseId: company(entrepriseSourceId) },
        report,
      );
    }
    for (const [k, v] of existing) contactIds.set(k, v);
    const toCompanies = await client.allAssociations(
      'contacts',
      'companies',
      list.map((c) => c.id),
    );
    const companyLiens = await resolve(entreprises, companyIds, [...toCompanies.values()].flat());
    await remplacerLiensHubspot(
      ctx.tx,
      'contact',
      'entreprise',
      liensDe(
        list.map((c) => ({
          sourceId: c.id,
          // The associated company comes first: HubSpot's own notion of the primary one.
          cibles: [c.properties.associatedcompanyid ?? null, ...(toCompanies.get(c.id) ?? [])],
        })),
        existing,
        companyLiens,
      ),
    );
  }

  const dealIds = new Map<string, string>();
  if (suit('transactions')) {
    const etapes = mapStages(await client.dealPipelines());
    await ctx.tx
      .update(connexions)
      .set({ reglages: { ...ctx.reglages, etapes } })
      .where(and(eq(connexions.instanceId, currentInstance), eq(connexions.id, ctx.connexionId)));
    const deals = await read('deals', proprietesDatesEtapes(etapes));
    report.lus += deals.length;
    const ids = deals.map((d) => d.id);
    const toCompanies = await client.allAssociations('deals', 'companies', ids);
    const toContacts = await client.allAssociations('deals', 'contacts', ids);
    const toCompany = premiers(toCompanies);
    const toContact = premiers(toContacts);
    const existing = await localIds(ctx.tx, opportunites, ids);
    const company = await resolve(entreprises, companyIds, [...toCompanies.values()].flat());
    const contact = await resolve(contacts, contactIds, [...toContacts.values()].flat());
    for (const d of deals) {
      await upsert(
        ctx.tx,
        opportunites,
        existing,
        d.id,
        {
          ...mapDeal(d, etapes),
          entrepriseId: company(toCompany.get(d.id) ?? null),
          contactId: contact(toContact.get(d.id) ?? null),
        },
        report,
      );
    }
    for (const [k, v] of existing) dealIds.set(k, v);
    const liensDeals = (assoc: Map<string, string[]>, cible: (s: string | null) => string | null) =>
      liensDe(
        deals.map((d) => ({ sourceId: d.id, cibles: assoc.get(d.id) ?? [] })),
        existing,
        cible,
      );
    await remplacerLiensHubspot(ctx.tx, 'affaire', 'contact', liensDeals(toContacts, contact));
    await remplacerLiensHubspot(ctx.tx, 'affaire', 'entreprise', liensDeals(toCompanies, company));
  }

  if (suit('taches')) {
    const tasks: HsObject[] = await read('tasks');
    report.lus += tasks.length;
    const ids = tasks.map((t) => t.id);
    const toContact = await client.firstAssociations('tasks', 'contacts', ids);
    const toDeal = await client.firstAssociations('tasks', 'deals', ids);
    const existing = await localIds(ctx.tx, taches, ids);
    const contact = await resolve(contacts, contactIds, [...toContact.values()]);
    const deal = await resolve(opportunites, dealIds, [...toDeal.values()]);
    // A type or links chosen in the OS win over those read from the title or HubSpot.
    const choix =
      existing.size === 0
        ? []
        : await ctx.tx
            .select({
              sourceId: taches.sourceId,
              typeChoisi: taches.typeChoisi,
              lienChoisi: taches.lienChoisi,
              echeanceChoisie: taches.echeanceChoisie,
            })
            .from(taches)
            .where(
              and(
                eq(taches.instanceId, currentInstance),
                inArray(taches.id, [...existing.values()]),
                or(
                  eq(taches.typeChoisi, true),
                  eq(taches.lienChoisi, true),
                  eq(taches.echeanceChoisie, true),
                ),
              ),
            );
    const choisis = new Set(choix.filter((c) => c.typeChoisi).map((c) => c.sourceId));
    const liesDansOs = new Set(choix.filter((c) => c.lienChoisi).map((c) => c.sourceId));
    const datesDansOs = new Set(choix.filter((c) => c.echeanceChoisie).map((c) => c.sourceId));
    for (const t of tasks) {
      const { type, canal, ...tout } = mapTask(t);
      // Une date décalée dans l'OS (ventilation) l'emporte sur celle de HubSpot.
      const { echeance, ...sansDate } = tout;
      const valeurs = datesDansOs.has(t.id) ? sansDate : { ...sansDate, echeance };
      await upsert(
        ctx.tx,
        taches,
        existing,
        t.id,
        {
          ...valeurs,
          ...(choisis.has(t.id) ? {} : { type, canal }),
          ...(liesDansOs.has(t.id)
            ? {}
            : {
                contactId: contact(toContact.get(t.id) ?? null),
                opportuniteId: deal(toDeal.get(t.id) ?? null),
              }),
        },
        report,
      );
    }
  }
  // History of the records (Pipedrive timeline), read with the contacts.
  if (suit('contacts')) {
    for (const objet of Object.keys(ENGAGEMENTS) as (keyof typeof ENGAGEMENTS)[]) {
      let items: HsObject[];
      try {
        items = await read(objet);
      } catch (error) {
        // A missing scope (emails need sales-email-read) skips that history type only.
        if (error instanceof HubspotError && error.status === 403) {
          report.erreurs.push(
            `${LIBELLES[objet]} non lus : la clé HubSpot n’a pas le droit nécessaire${DROITS[objet] ? ` (${DROITS[objet]})` : ''}.`,
          );
          continue;
        }
        throw error;
      }
      report.lus += items.length;
      const ids = items.map((i) => i.id);
      const toContact = await client.firstAssociations(objet, 'contacts', ids);
      const toCompany = await client.firstAssociations(objet, 'companies', ids);
      const toDeal = await client.firstAssociations(objet, 'deals', ids);
      const existing = await localIds(ctx.tx, activites, ids);
      const contact = await resolve(contacts, contactIds, [...toContact.values()]);
      const company = await resolve(entreprises, companyIds, [...toCompany.values()]);
      const deal = await resolve(opportunites, dealIds, [...toDeal.values()]);
      for (const i of items) {
        await upsert(
          ctx.tx,
          activites,
          existing,
          i.id,
          {
            ...mapEngagement(objet, i),
            contactId: contact(toContact.get(i.id) ?? null),
            entrepriseId: company(toCompany.get(i.id) ?? null),
            opportuniteId: deal(toDeal.get(i.id) ?? null),
          },
          report,
        );
      }
    }
  }
  await retirerAbsentes(ctx.tx, client, reglages.objets, report);
  return report;
}

// What a pass cannot see: a record merged into another or deleted in HubSpot is not "modified", it
// is gone. Its copy would stay for ever, empty, beside the one that kept the data.
const ABSENTES = [
  { objet: 'entreprises', type: 'companies', table: entreprises, kind: 'entreprise' },
  { objet: 'contacts', type: 'contacts', table: contacts, kind: 'contact' },
  { objet: 'transactions', type: 'deals', table: opportunites, kind: 'affaire' },
] as const;

async function retirerAbsentes(
  tx: Tx,
  client: HubspotClient,
  objets: readonly string[],
  report: SyncReport,
) {
  let retirees = 0;
  for (const { objet, type, table, kind } of ABSENTES) {
    if (!objets.includes(objet)) continue;
    const copies = await tx
      .select({ id: table.id, sourceId: table.sourceId })
      .from(table)
      .where(and(eq(table.instanceId, currentInstance), eq(table.source, SOURCE)));
    const ids = copies.flatMap((c) => (c.sourceId ? [c.sourceId] : []));
    const connus = await client.presents(type, ids);
    const absentes = copies.filter((c) => c.sourceId && !connus.has(c.sourceId));
    if (absentes.length === 0) continue;
    // A token or API problem answers "nothing" for everything: that is not a cleanup.
    if (absentes.length >= 2 && absentes.length * 2 > ids.length) {
      report.erreurs.push(
        `Nettoyage ignoré (${objet}) : ${absentes.length} fiches sur ${ids.length} semblent absentes de HubSpot.`,
      );
      continue;
    }
    for (const c of absentes) {
      try {
        await verifierSansBloquant(tx, { kind, id: c.id });
      } catch {
        report.erreurs.push(`Une fiche absente de HubSpot est gardée : elle a des éléments liés.`);
        continue;
      }
      await supprimerLocalement(tx, { kind, id: c.id });
      retirees += 1;
    }
  }
  if (retirees > 0)
    await logEvent(tx, {
      acteur: 'synchro',
      action: `${retirees} fiches absentes de HubSpot retirées de la copie`,
      niveau: 'L2',
    });
}

// Removes copies (HubSpot is untouched). Deals, tasks and activities linked to them are kept,
// without the link.
async function retirer(tx: Tx, contactIds: string[], entrepriseIds: string[]) {
  if (contactIds.length > 0) {
    for (const table of [opportunites, taches, activites, rdvLiens]) {
      await tx
        .update(table)
        .set({ contactId: null })
        .where(and(eq(table.instanceId, currentInstance), inArray(table.contactId, contactIds)));
    }
    await tx
      .delete(contacts)
      .where(and(eq(contacts.instanceId, currentInstance), inArray(contacts.id, contactIds)));
  }
  if (entrepriseIds.length > 0) {
    for (const table of [opportunites, contacts, activites, taches, rdvLiens]) {
      await tx
        .update(table)
        .set({ entrepriseId: null })
        .where(
          and(eq(table.instanceId, currentInstance), inArray(table.entrepriseId, entrepriseIds)),
        );
    }
    await tx
      .delete(entreprises)
      .where(
        and(eq(entreprises.instanceId, currentInstance), inArray(entreprises.id, entrepriseIds)),
      );
  }
  // Their links went with them: owners left without a primary link get another one.
  await reparerPrincipaux(tx);
}

// Records read from HubSpot but excluded: a copy made before (email changed since) goes away.
async function retirerSources(
  tx: Tx,
  table: typeof contacts | typeof entreprises,
  exclues: HsObject[],
) {
  const ids = [
    ...(
      await localIds(
        tx,
        table,
        exclues.map((o) => o.id),
      )
    ).values(),
  ];
  await (table === contacts ? retirer(tx, ids, []) : retirer(tx, [], ids));
}

// Removes the mirrored contacts and companies of excluded domains. Returns the number removed.
export async function retirerDomainesExclus(tx: Tx, domaines: string[]): Promise<number> {
  if (domaines.length === 0) return 0;
  const mine = (table: typeof contacts | typeof entreprises) =>
    and(eq(table.instanceId, currentInstance), eq(table.source, SOURCE));
  const contactIds = (
    await tx.select({ id: contacts.id, email: contacts.email }).from(contacts).where(mine(contacts))
  )
    .filter((c) => domaineExclu(c.email, domaines))
    .map((c) => c.id);
  const entrepriseIds = (
    await tx
      .select({ id: entreprises.id, domaine: entreprises.domaine })
      .from(entreprises)
      .where(mine(entreprises))
  )
    .filter((e) => domaineExclu(e.domaine, domaines))
    .map((e) => e.id);
  await retirer(tx, contactIds, entrepriseIds);
  return contactIds.length + entrepriseIds.length;
}

// Removes the mirrored tasks of an instance that no longer follows them (HubSpot is untouched).
// Inbox entries linked to them stay, without the link. Returns the number removed.
export async function retirerTaches(tx: Tx): Promise<number> {
  const copies = and(eq(taches.instanceId, currentInstance), eq(taches.source, SOURCE));
  await tx
    .update(sujets)
    .set({ tacheId: null })
    .where(
      and(
        eq(sujets.instanceId, currentInstance),
        inArray(sujets.tacheId, tx.select({ id: taches.id }).from(taches).where(copies)),
      ),
    );
  return (await tx.delete(taches).where(copies).returning({ id: taches.id })).length;
}
