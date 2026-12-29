import { and, desc, eq, inArray, isNotNull, ne, or, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { parseReglages } from '../connecteurs/hubspot/reglages.js';
import { connexions } from '../connexions/schema.js';
import { writeVia, type ConnexionDeps } from '../connexions/service.js';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { logEvent } from '../journal/service.js';
import { ateliersStrategie } from '../atelier/schema.js';
import { atelierActif } from '../atelier/service.js';
import { vmaTests } from '../vma/schema.js';
import { diagnosticProjets } from '../diagnostic/schema.js';
import { estNonRelu } from './compte-rendu.js';
import { emailsDuContact, normaliserEmail } from './emails.js';
import { assurerLiensPrincipaux, lireLiens, type LienFiche } from './liens.js';
import { prospectionOccurrences } from '../prospection/schema.js';
import { pipelineSource } from './pipeline.js';
import { rendezVousDe, type RdvLie } from './rdv-liens.js';
import {
  activites,
  contactEmails,
  contacts,
  entreprises,
  opportunites,
  rendezVous,
  taches,
} from './schema.js';
import { copieEnLectureSeule, MESSAGE_LECTURE_SEULE } from './source.js';
import { CrmIndisponible } from './service.js';
import { listTachesOuvertes, type TacheVue } from './taches.js';

// Pipedrive-like detail page of a deal, a contact or a company: summary, links, next activities
// and a history merged from notes, calls, emails, meetings, done activities and stage changes.
export type Kind = 'affaire' | 'contact' | 'entreprise';
export const KINDS: Kind[] = ['affaire', 'contact', 'entreprise'];

export type Evenement = {
  id: string;
  type: 'note' | 'appel' | 'email' | 'reunion' | 'compte_rendu' | 'activite' | 'etape';
  titre: string | null;
  texte: string | null;
  at: string;
  origine: 'hubspot' | 'os';
  // Le rendez-vous dont Claude a rangé le compte rendu, tant que personne ne l'a relu.
  aRelire?: string;
  // Mailbox a mail was read in, when the instance has two.
  compte?: string;
  mail?: {
    fil: string;
    objet: string;
    de: string | null;
    a: string | null;
    cc?: string | null;
    sens: 'envoye' | 'recu';
    reponse: boolean;
    lien?: string;
    html?: string;
    corps?: string;
    charge?: boolean;
  };
};
type Lien = { id: string; nom: string };
export type Fiche = {
  kind: Kind;
  fiche: Record<string, unknown> & { id: string; origine: 'hubspot' | 'os' };
  liens: {
    entreprise?: Lien | null;
    contact?: Lien | null;
    affaires?: {
      id: string;
      titre: string;
      etape: string;
      clos: string | null;
      montant: number | null;
      principal: boolean;
    }[];
    // All links (HubSpot-like many-to-many); `contact` and `entreprise` above are the primary ones.
    contacts?: LienFiche[];
    entreprises?: LienFiche[];
  };
  aVenir: TacheVue[];
  rendezVous: RdvLie[];
  // Diagnostics d'endurance commerciale rattachés à l'organisation ou au contact (espace SIMATIS).
  diagnostics?: DiagnosticLie[];
  testsVma?: { id: string; nom: string; date: Date | null }[];
  // Ateliers stratégiques de l'entreprise (ceux de l'entreprise d'un contact), si le module est activé.
  ateliers?: AtelierLie[];
  historique: Evenement[];
  etapes?: { id: string; label: string; probabilite: number | null; jours: number | null }[];
  ecrit: boolean;
};
export type DiagnosticLie = {
  id: string;
  nom: string;
  etape: number;
  statut: string | null;
  date: string | null;
};
export type AtelierLie = { id: string; titre: string; etape: number; date: string };
export type SimulationFiche = { simulation: true; message: string };
export class FicheInvalide extends Error {}

const SIMULATION: SimulationFiche = {
  simulation: true,
  message: "Simulation : rien n'a été écrit dans HubSpot (écritures réelles désactivées).",
};
const JOUR = 86_400_000;
const origine = (source: string): 'hubspot' | 'os' => (source === 'hubspot' ? 'hubspot' : 'os');

async function crm(tx: Tx) {
  const [c] = await tx
    .select({ fournisseur: connexions.fournisseur, reglages: connexions.reglages })
    .from(connexions)
    .where(and(eq(connexions.instanceId, currentInstance), eq(connexions.kind, 'crm')));
  return c?.fournisseur === 'hubspot' ? parseReglages(c.reglages) : null;
}

const table = { affaire: opportunites, contact: contacts, entreprise: entreprises } as const;

async function ligne(tx: Tx, kind: Kind, id: string) {
  const t = table[kind];
  const [row] = await tx
    .select()
    .from(t)
    .where(and(eq(t.instanceId, currentInstance), eq(t.id, id)));
  return row ?? null;
}

async function lien(tx: Tx, kind: 'contact' | 'entreprise', id: string | null) {
  if (!id) return null;
  const row = await ligne(tx, kind, id);
  return row ? { id: row.id, nom: (row as { nom: string }).nom } : null;
}

// Which history rows and tasks belong to the record (a company gathers its contacts and deals).
async function portee(tx: Tx, kind: Kind, id: string) {
  if (kind === 'affaire') return { contacts: [] as string[], opps: [id], entreprise: null };
  const liens = await lireLiens(tx, kind, id);
  const opps = liens.affaires.map((o) => o.id);
  if (kind === 'contact') return { contacts: [id], opps, entreprise: null };
  return { contacts: liens.contacts.map((c) => c.id), opps, entreprise: id };
}

function lie(
  p: { contacts: string[]; opps: string[]; entreprise: string | null },
  cols: { contactId: AnyPgColumn; opportuniteId: AnyPgColumn },
  entrepriseCol?: AnyPgColumn,
): SQL {
  const conds: SQL[] = [];
  if (p.contacts.length) conds.push(inArray(cols.contactId, p.contacts));
  if (p.opps.length) conds.push(inArray(cols.opportuniteId, p.opps));
  if (p.entreprise && entrepriseCol) conds.push(eq(entrepriseCol, p.entreprise));
  // No contact, deal or company in scope: nothing matches.
  return conds.length ? (or(...conds) as SQL) : sql`false`;
}

async function lire(tx: Tx, kind: Kind, id: string, maintenant: Date): Promise<Fiche | null> {
  const row = await ligne(tx, kind, id);
  if (!row) return null;
  const reglages = await crm(tx);
  const p = await portee(tx, kind, id);

  const notes = await tx
    .select()
    .from(activites)
    .where(
      and(
        eq(activites.instanceId, currentInstance),
        p.contacts.length || p.opps.length || p.entreprise
          ? lie(p, activites, activites.entrepriseId)
          : undefined,
      ),
    )
    .orderBy(desc(activites.at));
  const rdvNotes = notes.flatMap((n) => (n.source === 'rdv' && n.sourceId ? [n.sourceId] : []));
  const aRelire = new Set(
    rdvNotes.length
      ? (
          await tx
            .select({ eventId: rendezVous.eventId })
            .from(rendezVous)
            .where(
              and(
                eq(rendezVous.instanceId, currentInstance),
                inArray(rendezVous.eventId, rdvNotes),
                estNonRelu(),
              ),
            )
        ).map((r) => r.eventId)
      : [],
  );
  const faites = await tx
    .select({ id: taches.id, titre: taches.titre, faitAt: taches.faitAt, source: taches.source })
    .from(taches)
    .where(and(eq(taches.instanceId, currentInstance), isNotNull(taches.faitAt), lie(p, taches)));
  const rdvs = await rendezVousDe(tx, kind, id);
  // Mails de campagne réellement partis (jamais un brouillon) : une ligne par envoi, au contact.
  const envois = p.contacts.length
    ? await tx
        .select({
          id: prospectionOccurrences.id,
          theme: prospectionOccurrences.theme,
          touche: prospectionOccurrences.touche,
          envoyeAt: prospectionOccurrences.envoyeAt,
        })
        .from(prospectionOccurrences)
        .where(
          and(
            eq(prospectionOccurrences.instanceId, currentInstance),
            ne(prospectionOccurrences.etat, 'brouillon'),
            isNotNull(prospectionOccurrences.envoyeAt),
            inArray(prospectionOccurrences.contactId, p.contacts),
          ),
        )
    : [];
  const historique: Evenement[] = [
    ...notes.map((n) => ({
      id: n.id,
      type: n.type as Evenement['type'],
      titre: n.titre,
      texte: n.resume,
      at: n.at.toISOString(),
      origine: origine(n.source),
      ...(n.source === 'rdv' && n.sourceId && aRelire.has(n.sourceId)
        ? { aRelire: n.sourceId }
        : {}),
    })),
    ...envois.map((o) => ({
      id: `prospection-${o.id}`,
      type: 'email' as const,
      titre: `Mail de prospection envoyé · ${o.theme}, touche ${o.touche}`,
      texte: null,
      at: o.envoyeAt?.toISOString() ?? '',
      origine: 'os' as const,
    })),
    ...faites.map((t) => ({
      id: t.id,
      type: 'activite' as const,
      titre: t.titre,
      texte: null,
      at: t.faitAt?.toISOString() ?? '',
      origine: origine(t.source),
    })),
    // A meeting created in the OS is an activity of its contacts once it has taken place; with a
    // compte rendu, that activity already stands for it (never two lines for one meeting).
    ...rdvs.flatMap((r) =>
      r.id.startsWith('os:') && !r.compteRendu && r.debut && r.debut <= maintenant
        ? [
            {
              id: `rdv-${r.id}`,
              type: 'reunion' as const,
              titre: r.titre,
              texte: null,
              at: r.debut.toISOString(),
              origine: 'os' as const,
            },
          ]
        : [],
    ),
  ];

  const fiche = {
    ...row,
    ...(kind === 'affaire'
      ? { origineCommerciale: (row as typeof opportunites.$inferSelect).origine }
      : {}),
    origine: origine(row.source),
  } as Fiche['fiche'];
  const liens: Fiche['liens'] = {};
  let etapes: Fiche['etapes'];
  if (kind === 'affaire') {
    const o = row as typeof opportunites.$inferSelect;
    liens.entreprise = await lien(tx, 'entreprise', o.entrepriseId);
    liens.contact = await lien(tx, 'contact', o.contactId);
    const multiples = await lireLiens(tx, kind, id);
    liens.contacts = multiples.contacts;
    liens.entreprises = multiples.entreprises;
    const src = await pipelineSource(tx);
    const toutes = src.hubspot?.etapes ?? src.etapes.map((e) => ({ ...e, probabilite: null }));
    const dates = o.etapesDates;
    const franchies = toutes.filter((e) => dates[e.id]).map((e) => e.id);
    etapes = src.etapes.map((e) => {
      const debut = dates[e.id];
      const suivante = franchies
        .map((f) => dates[f] ?? '')
        .filter((d) => debut && d > debut)
        .sort()[0];
      const fin = suivante ? Date.parse(suivante) : maintenant.getTime();
      return {
        id: e.id,
        label: e.label,
        probabilite: toutes.find((x) => x.id === e.id)?.probabilite ?? null,
        jours: debut ? Math.floor((fin - Date.parse(debut)) / JOUR) : null,
      };
    });
    for (const e of toutes) {
      const d = dates[e.id];
      if (d)
        historique.push({
          id: `etape-${e.id}`,
          type: 'etape',
          titre: e.label,
          texte: null,
          at: new Date(d).toISOString(),
          origine: origine(o.source),
        });
    }
  } else {
    const multiples = await lireLiens(tx, kind, id);
    if (kind === 'contact') {
      const c = row as typeof contacts.$inferSelect;
      fiche.emails = await emailsDuContact(tx, id);
      liens.entreprise = await lien(tx, 'entreprise', c.entrepriseId);
      liens.entreprises = multiples.entreprises;
    } else {
      liens.contacts = multiples.contacts;
    }
    liens.affaires = multiples.affaires.map(({ nom, ...o }) => ({
      ...o,
      titre: nom,
      etape: o.etape ?? '',
      clos: o.clos ?? null,
      montant: o.montant ?? null,
    }));
  }

  historique.sort((x, y) => y.at.localeCompare(x.at));
  return {
    kind,
    fiche,
    liens,
    aVenir: await listTachesOuvertes(tx, lie(p, taches)),
    rendezVous: rdvs,
    historique,
    ...(etapes ? { etapes } : {}),
    ecrit: copieEnLectureSeule(row.source)
      ? false
      : row.source !== 'hubspot' || reglages?.sens === 'deux_sens',
  };
}

export async function getFiche(
  db: Executor,
  instance: Instance,
  kind: Kind,
  id: string,
  maintenant = new Date(),
): Promise<Fiche | null> {
  return withInstance(db, instance.id, async (tx) => {
    const fiche = await lire(tx, kind, id, maintenant);
    if (!fiche || instance.type !== 'propre') return fiche;
    const lien =
      kind === 'contact'
        ? diagnosticProjets.contactId
        : kind === 'affaire'
          ? diagnosticProjets.opportuniteId
          : diagnosticProjets.entrepriseId;
    const projets = await tx
      .select({
        id: diagnosticProjets.id,
        nom: diagnosticProjets.nom,
        etape: diagnosticProjets.etapeMax,
        statut: diagnosticProjets.statutDiagnostic,
        date: diagnosticProjets.dateDiagnostic,
      })
      .from(diagnosticProjets)
      .where(and(eq(diagnosticProjets.instanceId, currentInstance), eq(lien, id)))
      .orderBy(desc(diagnosticProjets.updatedAt));
    const lienVma =
      kind === 'contact'
        ? vmaTests.contactId
        : kind === 'affaire'
          ? vmaTests.opportuniteId
          : vmaTests.entrepriseId;
    const testsVma = await tx
      .select({ id: vmaTests.id, nom: vmaTests.entrepriseNom, date: vmaTests.recueLe })
      .from(vmaTests)
      .where(and(eq(vmaTests.instanceId, currentInstance), eq(lienVma, id)))
      .orderBy(desc(vmaTests.createdAt));
    if (kind === 'affaire' || !atelierActif(instance))
      return { ...fiche, diagnostics: projets, testsVma };
    const entrepriseId = kind === 'entreprise' ? id : fiche.liens.entreprise?.id;
    const ateliers = entrepriseId
      ? (
          await tx
            .select({
              id: ateliersStrategie.id,
              titre: ateliersStrategie.titre,
              etape: ateliersStrategie.etapeMax,
              date: ateliersStrategie.updatedAt,
            })
            .from(ateliersStrategie)
            .where(
              and(
                eq(ateliersStrategie.instanceId, currentInstance),
                eq(ateliersStrategie.entrepriseId, entrepriseId),
              ),
            )
            .orderBy(desc(ateliersStrategie.updatedAt))
        ).map((a) => ({ ...a, date: a.date.toISOString() }))
      : [];
    return { ...fiche, diagnostics: projets, testsVma, ateliers };
  });
}

export type PatchFiche = {
  titre?: string;
  origineCommerciale?: string | null;
  radarEtapeManuelle?: number | null;
  radarCanalManuel?: 'Téléphone' | 'LinkedIn' | 'E-mail' | 'À préciser' | 'SalesNav' | null;
  montant?: number | null;
  modeFacturation?: 'spot' | 'recurrent';
  dureeEngagementMois?: number;
  taciteReconduction?: boolean;
  probabiliteManuelle?: number | null;
  signatureEstimee?: string | null;
  debutEngagement?: string | null;
  echeance?: string | null;
  nom?: string;
  prenom?: string | null;
  nomFamille?: string | null;
  fonction?: string | null;
  email?: string | null;
  telephone?: string | null;
  ville?: string | null;
  domaine?: string | null;
  taille?: number | null;
  secteur?: string | null;
  contactId?: string | null;
  entrepriseId?: string | null;
};

const CHAMPS: Record<Kind, (keyof PatchFiche)[]> = {
  affaire: [
    'titre',
    'origineCommerciale',
    'radarEtapeManuelle',
    'radarCanalManuel',
    'montant',
    'modeFacturation',
    'dureeEngagementMois',
    'taciteReconduction',
    'probabiliteManuelle',
    'signatureEstimee',
    'debutEngagement',
    'echeance',
    'contactId',
    'entrepriseId',
  ],
  contact: ['nom', 'prenom', 'nomFamille', 'fonction', 'email', 'telephone', 'entrepriseId'],
  entreprise: ['nom', 'ville', 'domaine', 'taille', 'secteur'],
};

// Billing terms and the manual probability exist only in the OS: they are never sent to HubSpot,
// and stay editable when the CRM is read-only.
const CHAMPS_LOCAUX: (keyof PatchFiche)[] = [
  'origineCommerciale',
  'radarEtapeManuelle',
  'radarCanalManuel',
  'probabiliteManuelle',
  'signatureEstimee',
  'debutEngagement',
  'modeFacturation',
  'dureeEngagementMois',
  'taciteReconduction',
];

async function verifierLiens(tx: Tx, patch: PatchFiche) {
  for (const [kind, id, nom] of [
    ['contact', patch.contactId, 'Contact'],
    ['entreprise', patch.entrepriseId, 'Entreprise'],
  ] as const) {
    if (id && !(await ligne(tx, kind, id)))
      throw new FicheInvalide(`${nom} introuvable dans cette instance`);
  }
}

async function ecrireHubspot(
  tx: Tx,
  instance: Instance,
  op: string,
  data: Record<string, unknown>,
  deps: ConnexionDeps,
) {
  try {
    return (await writeVia(tx, instance, 'crm', { op, data }, deps)).simulation;
  } catch (error) {
    throw new CrmIndisponible(
      `Refusé par HubSpot : ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

// A HubSpot record is written to HubSpot first (HubSpot is the reference); its copy changes only
// when the write really happened. An OS record changes right away.
export async function updateFiche(
  db: Executor,
  instance: Instance,
  kind: Kind,
  id: string,
  patch: PatchFiche,
  deps: ConnexionDeps,
): Promise<Fiche | SimulationFiche | null> {
  const champs = Object.fromEntries(
    Object.entries(patch).filter(
      ([k, v]) => CHAMPS[kind].includes(k as keyof PatchFiche) && v !== undefined,
    ),
  ) as PatchFiche;
  if (Object.keys(champs).length === 0) throw new FicheInvalide('Aucun champ modifiable');
  return withInstance(db, instance.id, async (tx) => {
    const row = await ligne(tx, kind, id);
    if (!row) return null;
    await verifierLiens(tx, champs);

    const distants = Object.fromEntries(
      Object.entries(champs).filter(([k]) => !CHAMPS_LOCAUX.includes(k as keyof PatchFiche)),
    ) as PatchFiche;
    if (copieEnLectureSeule(row.source) && Object.keys(distants).length > 0) {
      throw new CrmIndisponible(MESSAGE_LECTURE_SEULE);
    }
    const versHubspot = row.source === 'hubspot' && Object.keys(distants).length > 0;
    if (versHubspot) {
      if ((await crm(tx))?.sens !== 'deux_sens') {
        throw new CrmIndisponible(
          'CRM en lecture seule : modifiez la fiche dans HubSpot, elle remontera à la prochaine synchronisation.',
        );
      }
      if (kind === 'entreprise' && champs.secteur !== undefined) {
        throw new FicheInvalide('Le secteur d’une entreprise HubSpot se modifie dans HubSpot.');
      }
      let simulation = false;
      if (kind === 'affaire') {
        const { contactId, entrepriseId, ...valeurs } = distants;
        if (Object.keys(valeurs).length)
          simulation = await ecrireHubspot(
            tx,
            instance,
            'deal.update',
            { opportuniteId: id, ...valeurs },
            deps,
          );
        if (contactId || entrepriseId)
          simulation =
            (await ecrireHubspot(
              tx,
              instance,
              'deal.associer',
              { opportuniteId: id, contactId, entrepriseId },
              deps,
            )) || simulation;
      } else {
        simulation = await ecrireHubspot(
          tx,
          instance,
          kind === 'contact' ? 'contact.update' : 'company.update',
          { [kind === 'contact' ? 'contactId' : 'entrepriseId']: id, ...champs },
          deps,
        );
      }
      if (simulation) return SIMULATION;
    }

    const t = table[kind];
    // Typing another address in the email field replaces the primary one (a typo must not linger as
    // a second address); the contact_emails trigger then records the new primary.
    if (kind === 'contact' && champs.email !== undefined)
      await tx
        .delete(contactEmails)
        .where(
          and(
            eq(contactEmails.instanceId, currentInstance),
            eq(contactEmails.contactId, id),
            eq(contactEmails.principal, true),
            sql`${contactEmails.email} <> ${normaliserEmail(champs.email ?? '')}`,
          ),
        );
    if (kind === 'affaire') {
      const { origineCommerciale, radarEtapeManuelle, ...autres } = champs;
      const affaire = row as typeof opportunites.$inferSelect;
      const maintenant = new Date();
      const radarEtapesDates =
        radarEtapeManuelle !== undefined && radarEtapeManuelle !== null
          ? {
              ...affaire.radarEtapesDates,
              0: affaire.radarEtapesDates['0'] ?? affaire.createdAt.toISOString(),
              [radarEtapeManuelle]:
                affaire.radarEtapesDates[String(radarEtapeManuelle)] ?? maintenant.toISOString(),
            }
          : undefined;
      await tx
        .update(opportunites)
        .set({
          ...autres,
          ...(radarEtapeManuelle !== undefined ? { radarEtapeManuelle } : {}),
          ...(radarEtapesDates ? { radarEtapesDates } : {}),
          ...(origineCommerciale !== undefined ? { origine: origineCommerciale } : {}),
          updatedAt: maintenant,
        })
        .where(and(eq(opportunites.instanceId, currentInstance), eq(opportunites.id, id)));
    } else {
      await tx
        .update(t)
        .set({ ...champs, updatedAt: new Date() })
        .where(and(eq(t.instanceId, currentInstance), eq(t.id, id)));
    }
    // The link table follows the primary link just set in the single-link column.
    if (kind !== 'entreprise' && ('contactId' in champs || 'entrepriseId' in champs))
      await assurerLiensPrincipaux(tx, kind, id, { retirerSiVide: true });
    await logEvent(tx, {
      acteur: 'pilote',
      action: `Fiche modifiée (${Object.keys(champs).join(', ')})`,
      niveau: 'L2',
    });
    return lire(tx, kind, id, new Date());
  });
}

export async function ajouterNote(
  db: Executor,
  instance: Instance,
  kind: Kind,
  id: string,
  input: { corps: string; hubspot?: boolean },
  deps: ConnexionDeps,
): Promise<Fiche | SimulationFiche | null> {
  const corps = input.corps.trim();
  if (!corps) throw new FicheInvalide('Note vide');
  return withInstance(db, instance.id, async (tx) => {
    const row = await ligne(tx, kind, id);
    if (!row) return null;
    const liens = {
      contactId:
        kind === 'contact'
          ? id
          : kind === 'affaire'
            ? (row as { contactId: string | null }).contactId
            : null,
      entrepriseId:
        kind === 'entreprise'
          ? id
          : ((row as { entrepriseId?: string | null }).entrepriseId ?? null),
      opportuniteId: kind === 'affaire' ? id : null,
    };
    let sourceId: string | null = null;
    if (input.hubspot) {
      if (row.source !== 'hubspot')
        throw new FicheInvalide('Cette fiche n’existe pas dans HubSpot');
      if ((await crm(tx))?.sens !== 'deux_sens')
        throw new CrmIndisponible('CRM en lecture seule : ajoutez la note dans HubSpot.');
      let result;
      try {
        result = await writeVia(
          tx,
          instance,
          'crm',
          { op: 'note.create', data: { corps, ...liens } },
          deps,
        );
      } catch (error) {
        throw new CrmIndisponible(
          `Refusé par HubSpot : ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (result.simulation) return SIMULATION;
      sourceId = typeof result.id === 'string' ? result.id : null;
    }
    await tx.insert(activites).values({
      instanceId: currentInstance,
      type: 'note',
      resume: corps,
      at: new Date(),
      ...liens,
      ...(sourceId ? { source: 'hubspot', sourceId } : {}),
    });
    await logEvent(tx, { acteur: 'pilote', action: 'Note ajoutée', niveau: 'L2' });
    return lire(tx, kind, id, new Date());
  });
}

// A note of the record's history: an OS note changes in place, a HubSpot one is changed there first
// (otherwise the next sync would bring the old text back).
export async function modifierNote(
  db: Executor,
  instance: Instance,
  kind: Kind,
  id: string,
  noteId: string,
  input: { corps: string },
  deps: ConnexionDeps,
): Promise<Fiche | SimulationFiche | null> {
  const corps = input.corps.trim();
  if (!corps) throw new FicheInvalide('Note vide');
  return withInstance(db, instance.id, async (tx) => {
    if (!(await ligne(tx, kind, id))) return null;
    const p = await portee(tx, kind, id);
    const [note] = await tx
      .select()
      .from(activites)
      .where(
        and(
          eq(activites.instanceId, currentInstance),
          eq(activites.id, noteId),
          eq(activites.type, 'note'),
          lie(p, activites, activites.entrepriseId),
        ),
      );
    if (!note) return null;
    if (copieEnLectureSeule(note.source)) throw new CrmIndisponible(MESSAGE_LECTURE_SEULE);
    if (note.source === 'hubspot') {
      if ((await crm(tx))?.sens !== 'deux_sens')
        throw new CrmIndisponible('CRM en lecture seule : modifiez la note dans HubSpot.');
      let result;
      try {
        result = await writeVia(
          tx,
          instance,
          'crm',
          { op: 'note.update', data: { noteId, corps } },
          deps,
        );
      } catch (error) {
        throw new CrmIndisponible(
          `Refusé par HubSpot : ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (result.simulation) return SIMULATION;
    }
    await tx
      .update(activites)
      .set({ resume: corps, updatedAt: new Date() })
      .where(and(eq(activites.instanceId, currentInstance), eq(activites.id, noteId)));
    await logEvent(tx, { acteur: 'pilote', action: 'Note modifiée', niveau: 'L2' });
    return lire(tx, kind, id, new Date());
  });
}
