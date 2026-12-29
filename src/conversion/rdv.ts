import { createHash, randomUUID } from 'node:crypto';
import { and, eq, gte, inArray, isNotNull, isNull, like, lt, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { agendaAJour, connexionAgenda, type AccesAgenda } from '../agenda/acces.js';
import { poserRdv } from '../agenda/ecrivain.js';
import { agendasEnPanne, lireEvenement, lireEvenements } from '../agenda/lecture.js';
import { raisonDe } from '../agenda/panne.js';
import { zoned } from '../connecteurs/google/creneaux.js';
import type { Evenement, GoogleOptions } from '../connecteurs/google/google.js';
import type { ConnexionDeps } from '../connexions/service.js';
import {
  activites,
  contacts,
  entreprises,
  opportunites,
  rdvAffaires,
  rdvContacts,
  rdvEntreprises,
  rendezVous,
  type Qualification,
} from '../crm/schema.js';
import type { Executor, Tx } from '../db.js';
import { nonRelu } from '../crm/compte-rendu.js';
import { contactsParEmails } from '../crm/emails.js';
import { ETAPES_NATIVES, pipelineSource } from '../crm/pipeline.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { logEvent } from '../journal/service.js';
import { decaler, DUREE_MAX_RDV_MS, estCreneau, jourDe } from '../pilotage/realisees.js';
import '../pilotage/types-propositions.js';
import { niveauAction } from '../propositions/autonomie.js';
import { propositions } from '../propositions/schema.js';
import {
  canWriteReal,
  decide,
  propose,
  PropositionRefusee,
  type PropositionCtx,
} from '../propositions/service.js';
import { sujetAvecDossierOuvert, suivreCompteRendu } from '../inbox/sujet-rdv.js';
import { ajouterLien, liensDe, verifierCible, type CibleRdv } from './liens-rdv.js';
import { reunionsWispr, sujets } from '../inbox/schema.js';
import { classerEvenement } from './classement-rdv.js';
import { plusProche, PROCHE_MS } from './reunion-rdv.js';
import { creneauxDefinisRdv } from '../inbox/rdv-clos.js';
import { enRedaction } from '../visio/enregistrement.js';

const FUSEAU = 'Europe/Paris';

// Qualification criteria (each scored 1 to 3). The questions to ask belong to the instance's
// private configuration (config.questions), never to this public repository.
const CRITERES: { id: keyof Qualification; nom: string }[] = [
  { id: 'besoin', nom: 'Besoin / enjeu' },
  { id: 'decideur', nom: 'Décideur / influence' },
  { id: 'budget', nom: 'Budget' },
  { id: 'timing', nom: 'Timing' },
  { id: 'engagement', nom: 'Engagement du prospect' },
];

type Questions = Partial<Record<keyof Qualification, string>>;

export class RdvIndisponible extends Error {}

// Past week and next two weeks of the instance's agenda, each meeting linked to the contact,
// company and open deal it concerns (by guest email), with its compte rendu status.
export async function listerRendezVous(
  db: Executor,
  instance: Instance,
  deps: ConnexionDeps & AccesAgenda,
  maintenant = new Date(),
) {
  const jour = jourDe(maintenant, FUSEAU);
  const du = zoned(decaler(jour, -7), '00:00', FUSEAU);
  const au = zoned(decaler(jour, 15), '00:00', FUSEAU);
  const agenda = await agendaAJour(db, instance, deps, { maintenant });
  // Meetings created in the OS need no agenda: they show whatever happens to it.
  const os = await rdvOs(db, instance, du);
  if (agenda.etat === 'non_configure')
    return { etat: agenda.etat, rdv: await relier(db, instance, os) };
  const { liste, ignores } = await withInstance(db, instance.id, async (tx) => ({
    liste: await lireEvenements(tx, { du, au, agendas: 'suivis' }),
    ignores: await agendasEnPanne(tx),
  }));
  const retenus = await withInstance(db, instance.id, (tx) =>
    creneauxDefinisRdv(
      tx,
      liste.filter(estCreneau).map((e) => e.id),
    ),
  );
  return {
    etat: agenda.etat,
    ...(agenda.erreur ? { erreur: agenda.erreur } : {}),
    rdv: await relier(
      db,
      instance,
      // Slots of more than two hours are bookings, not meetings to prepare, unless Marc
      // defined one as a rendez-vous.
      [...liste.filter((e) => !estCreneau(e) || retenus.has(e.id)), ...os].sort(
        (a, b) => a.debut.getTime() - b.debut.getTime(),
      ),
      maintenant,
    ),
    agendasIgnores: ignores,
  };
}

// Meetings created in the OS (event id `os:…`), shaped like agenda events: from the start of the
// window on with no end (one planned in three months shows up as soon as it exists), and the older
// ones that still lack their compte rendu (to catch up). The agenda needs a window, these do not.
async function rdvOs(db: Executor, instance: Instance, du: Date): Promise<Evenement[]> {
  const lignes = await withInstance(db, instance.id, (tx) =>
    tx
      .select()
      .from(rendezVous)
      .where(
        and(
          eq(rendezVous.instanceId, currentInstance),
          like(rendezVous.eventId, 'os:%'),
          or(
            gte(rendezVous.debut, du),
            and(lt(rendezVous.debut, du), isNull(rendezVous.compteRendu)),
          ),
        ),
      ),
  );
  return lignes.flatMap((r) =>
    r.debut
      ? [
          {
            id: r.eventId,
            debut: r.debut,
            fin: r.fin ?? r.debut,
            titre: r.titre,
            lieu: r.lieu,
            participants: r.participants,
            journee: false,
            agenda: 'os',
            couleur: null,
            lien: null,
          },
        ]
      : [],
  );
}

export const rdvOsSchema = z
  .object({
    titre: z.string().trim().min(1).max(300),
    // Absurd years are typos: a meeting is within a few years of today.
    debut: z.iso
      .datetime()
      .refine((d) => d >= '2000-01-01' && d < '2100-01-01', 'Date hors limites'),
    dureeMinutes: z.number().int().min(5).max(1440).default(60),
    lieu: z.string().trim().max(300).nullish(),
  })
  .strict();

// Ce que l'agenda de Marc en a reçu. 'indisponible' : aucun agenda branché. 'simulation' : écritures
// réelles coupées. 'erreur' : l'agenda a refusé. Dans tous les cas, le rendez-vous reste dans l'OS.
export type CopieAgenda = 'ok' | 'simulation' | 'indisponible' | 'erreur';
type DepsRdv = ConnexionDeps & GoogleOptions & Pick<AccesAgenda, 'ouvrir'>;

// Un rendez-vous créé dans l'OS garde un identifiant `os:` : l'événement que l'agenda en reçoit le
// porte, et n'est donc pas compté deux fois. Personne n'est prévenu : seul l'écran Agenda invite.
export async function creerRendezVousOs(
  db: Executor,
  instance: Instance,
  saisie: z.infer<typeof rdvOsSchema>,
  deps?: DepsRdv,
): Promise<{ id: string; copie: CopieAgenda }> {
  const { id, copie } = await withInstance(db, instance.id, (tx) =>
    creerRendezVousDansTx(tx, instance, saisie, deps),
  );
  return { id, copie };
}

// Même création, dans la transaction de l'appelant (une proposition validée l'utilise). `ligneId`
// est l'identifiant de la ligne créée, pour y rattacher un contact.
export async function creerRendezVousDansTx(
  tx: Tx,
  instance: Instance,
  saisie: z.infer<typeof rdvOsSchema>,
  deps?: DepsRdv,
): Promise<{ id: string; ligneId: string; copie: CopieAgenda }> {
  const debut = new Date(saisie.debut);
  const fin = new Date(debut.getTime() + saisie.dureeMinutes * 60_000);
  const eventId = `os:${randomUUID()}`;
  const [ligne] = await tx
    .insert(rendezVous)
    .values({
      instanceId: currentInstance,
      eventId,
      titre: saisie.titre,
      debut,
      fin,
      lieu: saisie.lieu || null,
      participants: [],
      statut: 'rdv',
    })
    .returning({ id: rendezVous.id });
  if (!ligne) throw new Error('Rendez-vous non créé');
  await logEvent(tx, {
    acteur: 'pilote',
    action: 'Rendez-vous créé dans l’OS',
    niveau: 'L1',
    details: { eventId },
  });
  const resultat = (copie: CopieAgenda) => ({ id: eventId, ligneId: ligne.id, copie });
  if (!deps || !(await connexionAgenda(tx))) return resultat('indisponible');
  if (!canWriteReal(instance, deps.realWrites)) return resultat('simulation');
  try {
    await poserRdv(tx, instance, deps, {
      idOs: eventId,
      saisie: {
        titre: saisie.titre,
        description: null,
        lieu: saisie.lieu || null,
        debut: debut.toISOString(),
        fin: fin.toISOString(),
        journee: false,
        repetition: null,
        invites: [],
        rappelMin: null,
        occupe: true,
        lienVisio: null,
      },
    });
    return resultat('ok');
  } catch (error) {
    await logEvent(tx, {
      acteur: 'os',
      action: `Rendez-vous non copié dans l’agenda : ${raisonDe(error)}`,
    });
    return resultat('erreur');
  }
}

export type StatutRdv = 'a_trier' | 'rdv' | 'ignore';

// Keeps a copy of the calendar blocks (title and times) so each one can be sorted, linked and
// opened later. The pilot's decision (statut) and links are never touched by the refresh.
async function memoriser(tx: Tx, liste: Evenement[], emailsConnus: ReadonlySet<string>) {
  if (liste.length === 0) return [];
  const uniques = [...new Map(liste.map((e) => [e.id, e])).values()];
  const lignes = await tx
    .insert(rendezVous)
    .values(
      uniques.map((e) => ({
        instanceId: currentInstance,
        eventId: e.id,
        titre: e.titre,
        debut: e.debut,
        fin: e.fin,
        lieu: e.lieu,
        participants: e.participants,
      })),
    )
    .onConflictDoUpdate({
      target: [rendezVous.instanceId, rendezVous.eventId],
      set: {
        titre: sql`excluded.titre`,
        debut: sql`excluded.debut`,
        fin: sql`excluded.fin`,
        lieu: sql`excluded.lieu`,
        participants: sql`excluded.participants`,
        updatedAt: new Date(),
      },
    })
    .returning({
      id: rendezVous.id,
      eventId: rendezVous.eventId,
      statut: rendezVous.statut,
      tri: rendezVous.tri,
      compteRendu: rendezVous.compteRendu,
      compteRenduOrigine: rendezVous.compteRenduOrigine,
      compteRenduReluAt: rendezVous.compteRenduReluAt,
    });
  // Classement automatique : seulement ce que Marc n'a pas tranché, et pas un rendez-vous qui a déjà
  // son compte rendu. Le doute (a_trier) reste à confirmer ; le reste se range seul.
  const parEvenement = new Map(uniques.map((e) => [e.id, e]));
  const aClasser = new Map<StatutRdv, string[]>();
  for (const l of lignes) {
    const e = parEvenement.get(l.eventId);
    if (!e || l.tri === 'manuel' || l.compteRendu != null) continue;
    const statut = classerEvenement(
      e,
      e.participants.some((p) => emailsConnus.has(p.toLowerCase())),
    );
    if (statut !== l.statut || l.tri !== 'auto') {
      aClasser.set(statut, [...(aClasser.get(statut) ?? []), l.id]);
    }
    l.statut = statut;
    l.tri = 'auto';
  }
  for (const [statut, ids] of aClasser) {
    await tx
      .update(rendezVous)
      .set({ statut, tri: 'auto' })
      .where(and(eq(rendezVous.instanceId, currentInstance), inArray(rendezVous.id, ids)));
  }
  return lignes;
}

// Réunions Wispr Flow encore à traiter dans l'Inbox qui tombent à l'heure d'un rendez-vous passé
// sans compte rendu : l'écran propose de les reprendre d'un clic.
async function reunionsDisponibles(tx: Tx, liste: Evenement[], maintenant: Date) {
  const passes = liste.filter((e) => e.fin <= maintenant && !e.journee);
  if (passes.length === 0)
    return new Map<string, { sujetId: string; titre: string; resume: string }>();
  const debuts = passes.map((e) => e.debut.getTime());
  const reunions = await tx
    .select({
      sujetId: reunionsWispr.sujetId,
      titre: reunionsWispr.titre,
      debutAt: reunionsWispr.debutAt,
      participants: reunionsWispr.participants,
      resume: reunionsWispr.resume,
    })
    .from(reunionsWispr)
    .innerJoin(
      sujets,
      and(eq(sujets.instanceId, reunionsWispr.instanceId), eq(sujets.id, reunionsWispr.sujetId)),
    )
    .where(
      and(
        eq(reunionsWispr.instanceId, currentInstance),
        eq(sujets.statut, 'a_traiter'),
        gte(reunionsWispr.debutAt, new Date(Math.min(...debuts) - PROCHE_MS)),
        lte(reunionsWispr.debutAt, new Date(Math.max(...debuts) + PROCHE_MS)),
      ),
    );
  const avecResume = reunions.filter((r) => (r.resume ?? '').trim() !== '');
  return new Map(
    passes.flatMap((e) => {
      const r = plusProche(
        e,
        avecResume.map((x) => ({ debut: x.debutAt, participants: x.participants, cible: x })),
      );
      return r
        ? [[e.id, { sujetId: r.sujetId, titre: r.titre, resume: r.resume ?? '' }] as const]
        : [];
    }),
  );
}

async function relier(
  db: Executor,
  instance: Instance,
  liste: Evenement[],
  maintenant = new Date(),
) {
  const emails = [...new Set(liste.flatMap((e) => e.participants))];
  return withInstance(db, instance.id, async (tx) => {
    // Guests are matched on every address of a contact, not only its primary one.
    const parEmail = await contactsParEmails(tx, emails);
    const lignes = await memoriser(tx, liste, new Set(parEmail.keys()));
    const reunions = await reunionsDisponibles(tx, liste, maintenant);
    const manuels = await liensDe(
      tx,
      lignes.map((l) => l.id),
    );
    const contactsChoisis = [
      ...new Set(
        [...manuels.contacts.values()]
          .flat()
          .map((c) => c.id)
          .concat([...parEmail.values()]),
      ),
    ];
    const lies = contactsChoisis.length
      ? await tx
          .select({
            id: contacts.id,
            nom: contacts.nom,
            email: contacts.email,
            entrepriseId: contacts.entrepriseId,
            entreprise: entreprises.nom,
          })
          .from(contacts)
          .leftJoin(
            entreprises,
            and(
              eq(entreprises.id, contacts.entrepriseId),
              eq(entreprises.instanceId, currentInstance),
            ),
          )
          .where(
            and(eq(contacts.instanceId, currentInstance), inArray(contacts.id, contactsChoisis)),
          )
      : [];
    const ouvertes =
      lignes.length > 0
        ? await tx
            .select({
              id: opportunites.id,
              titre: opportunites.titre,
              contactId: opportunites.contactId,
              entrepriseId: opportunites.entrepriseId,
            })
            .from(opportunites)
            .where(and(eq(opportunites.instanceId, currentInstance), isNull(opportunites.clos)))
        : [];
    const faits = liste.length
      ? await tx
          .select({ sourceId: activites.sourceId })
          .from(activites)
          .where(
            and(
              eq(activites.instanceId, currentInstance),
              eq(activites.source, 'rdv'),
              inArray(
                activites.sourceId,
                liste.map((e) => e.id),
              ),
            ),
          )
      : [];
    return liste.map((e) => {
      const ligne = lignes.find((l) => l.eventId === e.id);
      const rdvId = ligne?.id ?? '';
      const mContacts = manuels.contacts.get(rdvId) ?? [];
      const mEntreprises = manuels.entreprises.get(rdvId) ?? [];
      const mAffaires = manuels.affaires.get(rdvId) ?? [];
      // Linked by hand in the OS rather than through the guests' emails.
      const manuel = mContacts.length + mEntreprises.length + mAffaires.length > 0;
      const contact = manuel
        ? lies.find((c) => c.id === mContacts[0]?.id)
        : lies.find((c) => e.participants.some((p) => parEmail.get(p.toLowerCase()) === c.id));
      const entreprise =
        mEntreprises[0] ??
        (contact?.entrepriseId && contact.entreprise
          ? { id: contact.entrepriseId, nom: contact.entreprise }
          : undefined);
      const opp =
        (mAffaires[0] ? { id: mAffaires[0].id, titre: mAffaires[0].nom } : undefined) ??
        (contact && ouvertes.find((o) => o.contactId === contact.id)) ??
        (entreprise && ouvertes.find((o) => o.entrepriseId === entreprise.id));
      return {
        id: e.id,
        debut: e.debut,
        fin: e.fin,
        titre: e.titre,
        lieu: e.lieu,
        statut: (ligne?.statut ?? 'a_trier') as StatutRdv,
        triAuto: ligne?.tri === 'auto',
        reunionWispr:
          ligne?.compteRendu == null && !faits.some((f) => f.sourceId === e.id)
            ? (reunions.get(e.id) ?? null)
            : null,
        contact: contact
          ? { id: contact.id, nom: contact.nom, entreprise: contact.entreprise }
          : null,
        entreprise: entreprise ?? null,
        lienManuel: manuel,
        opportunite: opp ? { id: opp.id, titre: opp.titre } : null,
        compteRendu: ligne?.compteRendu != null || faits.some((f) => f.sourceId === e.id),
        aRelire: ligne ? nonRelu(ligne) : false,
      };
    });
  });
}

// Blocks of the agenda window still to sort, for the badge of the menu. Counted from the copies kept
// by the last read of the agenda, so the menu never waits for Google.
export async function compterATrier(db: Executor, instance: Instance, maintenant = new Date()) {
  const [r] = await withInstance(db, instance.id, (tx) =>
    tx
      .select({ n: sql<number>`count(*)::int` })
      .from(rendezVous)
      .where(
        and(
          eq(rendezVous.instanceId, currentInstance),
          eq(rendezVous.statut, 'a_trier'),
          gte(rendezVous.debut, new Date(maintenant.getTime() - 7 * 864e5)),
          lte(rendezVous.debut, new Date(maintenant.getTime() + 15 * 864e5)),
          // Un créneau de l'agenda n'est pas dans la liste : le compter ferait un chiffre sans suite.
          or(
            like(rendezVous.eventId, 'os:%'),
            lte(
              sql`${rendezVous.fin} - ${rendezVous.debut}`,
              sql`${DUREE_MAX_RDV_MS / 1000} * interval '1 second'`,
            ),
          ),
        ),
      ),
  );
  return r?.n ?? 0;
}

// The meeting's row, created on the spot when the calendar block was never listed (a link from the
// Agenda, a compte rendu): its title and times come from the OS's copy of the agenda.
export async function assurerRdv(tx: Tx, eventId: string) {
  // An `os:` id only exists once created: an invented one must not make a ghost meeting.
  if (eventId.startsWith('os:')) {
    const [existe] = await tx
      .select({ id: rendezVous.id })
      .from(rendezVous)
      .where(and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.eventId, eventId)));
    if (!existe) throw new RdvIndisponible('Rendez-vous introuvable');
    return existe.id;
  }
  const e = await lireEvenement(tx, eventId);
  const connu = e && {
    titre: e.titre,
    debut: e.debut,
    fin: e.fin,
    lieu: e.lieu,
    participants: e.participants,
  };
  const [row] = await tx
    .insert(rendezVous)
    .values({ instanceId: currentInstance, eventId, ...connu })
    .onConflictDoUpdate({
      target: [rendezVous.instanceId, rendezVous.eventId],
      set: { updatedAt: new Date() },
    })
    .returning({ id: rendezVous.id });
  if (!row) throw new RdvIndisponible('Rendez-vous introuvable');
  return row.id;
}

// Replaces the contact and company a meeting is linked to; both null removes the links (the
// guests' emails count again). Kept for the list screen's « Lier ».
export async function lierRendezVous(
  db: Executor,
  instance: Instance,
  eventId: string,
  lien: { contactId: string | null; entrepriseId: string | null },
) {
  return withInstance(db, instance.id, async (tx) => {
    if (lien.contactId) await verifierCible(tx, 'contact', lien.contactId);
    if (lien.entrepriseId) await verifierCible(tx, 'entreprise', lien.entrepriseId);
    const rdvId = await assurerRdv(tx, eventId);
    await tx
      .delete(rdvContacts)
      .where(and(eq(rdvContacts.instanceId, currentInstance), eq(rdvContacts.rendezVousId, rdvId)));
    await tx
      .delete(rdvEntreprises)
      .where(
        and(eq(rdvEntreprises.instanceId, currentInstance), eq(rdvEntreprises.rendezVousId, rdvId)),
      );
    if (lien.contactId) await ajouterLien(tx, rdvId, 'contact', lien.contactId);
    if (lien.entrepriseId) await ajouterLien(tx, rdvId, 'entreprise', lien.entrepriseId);
    await logEvent(tx, { acteur: 'pilote', action: 'Rendez-vous relié', niveau: 'L2' });
    return { ok: true };
  });
}

// Adds (or removes) one link of any kind to a meeting.
export async function lierRdv(
  db: Executor,
  instance: Instance,
  eventId: string,
  kind: CibleRdv,
  id: string,
  retirer = false,
) {
  return withInstance(db, instance.id, async (tx) => {
    const rdvId = await assurerRdv(tx, eventId);
    if (retirer) {
      const [table, colonne] =
        kind === 'contact'
          ? ([rdvContacts, rdvContacts.contactId] as const)
          : kind === 'entreprise'
            ? ([rdvEntreprises, rdvEntreprises.entrepriseId] as const)
            : ([rdvAffaires, rdvAffaires.opportuniteId] as const);
      await tx
        .delete(table)
        .where(
          and(
            eq(table.instanceId, currentInstance),
            eq(table.rendezVousId, rdvId),
            eq(colonne, id),
          ),
        );
    } else {
      await verifierCible(tx, kind, id);
      await ajouterLien(tx, rdvId, kind, id);
      const pipeline = kind === 'affaire' ? await pipelineSource(tx) : null;
      // Seulement avec les étapes natives : un pipeline propre à l'instance n'a pas de « qualification » fixe.
      if (pipeline?.source === 'natif' && pipeline.etapes.some((e) => e.id === 'qualification')) {
        // La liaison et le passage de la même affaire en Qualification sont atomiques.
        const avantQualification = ETAPES_NATIVES.slice(
          0,
          ETAPES_NATIVES.findIndex((e) => e.id === 'qualification'),
        );
        await tx
          .update(opportunites)
          .set({ etape: 'qualification', updatedAt: new Date() })
          .where(
            and(
              eq(opportunites.instanceId, currentInstance),
              eq(opportunites.id, id),
              isNull(opportunites.clos),
              inArray(
                opportunites.etape,
                avantQualification.map((e) => e.id),
              ),
              sql`exists (select 1 from rendez_vous r where r.id = ${rdvId} and r.statut = 'rdv')`,
            ),
          );
      }
    }
    await logEvent(tx, { acteur: 'pilote', action: 'Rendez-vous relié', niveau: 'L2' });
    return { ok: true };
  });
}

// « Pas un RDV » (ignore) takes the block out of the lists for good; a_trier puts it back.
export async function decrireRdv(
  db: Executor,
  instance: Instance,
  eventId: string,
  statut: StatutRdv,
) {
  return withInstance(db, instance.id, async (tx) => {
    const rdvId = await assurerRdv(tx, eventId);
    await tx
      .update(rendezVous)
      .set({ statut, tri: 'manuel', updatedAt: new Date() })
      .where(and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.id, rdvId)));
    await logEvent(tx, {
      acteur: 'pilote',
      action: statut === 'ignore' ? 'Rendez-vous écarté (pas un RDV)' : 'Rendez-vous trié',
      niveau: 'L1',
    });
    return { ok: true };
  });
}

// Le même choix pour plusieurs blocs à la fois (tri en masse). Un identifiant `os:` inconnu fait
// refuser l'ensemble : rien n'est modifié à moitié.
export async function decrireRdvEnMasse(
  db: Executor,
  instance: Instance,
  eventIds: string[],
  statut: StatutRdv,
) {
  const uniques = [...new Set(eventIds)];
  return withInstance(db, instance.id, async (tx) => {
    const ids: string[] = [];
    for (const eventId of uniques) ids.push(await assurerRdv(tx, eventId));
    if (ids.length > 0) {
      await tx
        .update(rendezVous)
        .set({ statut, tri: 'manuel', updatedAt: new Date() })
        .where(and(eq(rendezVous.instanceId, currentInstance), inArray(rendezVous.id, ids)));
      await logEvent(tx, {
        acteur: 'pilote',
        action: `${ids.length} rendez-vous triés en une fois (${statut === 'rdv' ? 'rendez-vous' : statut === 'ignore' ? 'organisation' : 'à confirmer'})`,
        niveau: 'L1',
      });
    }
    return { ok: true, n: ids.length };
  });
}

// The meeting as a record: its links, its compte rendu, and the open tasks it gave rise to.
export async function getRendezVous(
  db: Executor,
  instance: Instance,
  eventId: string,
  deps: ConnexionDeps & AccesAgenda,
) {
  const lire = () =>
    withInstance(db, instance.id, async (tx) => {
      const [r] = await tx
        .select()
        .from(rendezVous)
        .where(and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.eventId, eventId)));
      if (!r) return null;
      const liens = await liensDe(tx, [r.id]);
      const contactsLies = (liens.contacts.get(r.id) ?? []).map((c) => c.id);
      const fonctions = contactsLies.length
        ? await tx
            .select({ id: contacts.id, fonction: contacts.fonction, entreprise: entreprises.nom })
            .from(contacts)
            .leftJoin(entreprises, eq(entreprises.id, contacts.entrepriseId))
            .where(
              and(eq(contacts.instanceId, currentInstance), inArray(contacts.id, contactsLies)),
            )
        : [];
      const parEmail = await contactsParEmails(tx, r.participants);
      const connus = parEmail.size
        ? await tx
            .select({ id: contacts.id, nom: contacts.nom, email: contacts.email })
            .from(contacts)
            .where(
              and(
                eq(contacts.instanceId, currentInstance),
                inArray(contacts.id, [...new Set(parEmail.values())]),
              ),
            )
        : [];
      return {
        id: r.eventId,
        titre: r.titre,
        debut: r.debut,
        fin: r.fin,
        lieu: r.lieu,
        lienVisio: r.lienVisio,
        statut: r.statut as StatutRdv,
        contacts: (liens.contacts.get(r.id) ?? []).map((c) => ({
          ...c,
          detail: fonctions.find((f) => f.id === c.id)?.entreprise ?? null,
        })),
        entreprises: liens.entreprises.get(r.id) ?? [],
        affaires: liens.affaires.get(r.id) ?? [],
        participants: r.participants.map((email) => ({
          email,
          contact: connus.find((c) => c.id === parEmail.get(email.toLowerCase())) ?? null,
        })),
        compteRendu: r.compteRendu
          ? {
              texte: r.compteRendu,
              at: r.compteRenduAt,
              nonRelu: nonRelu(r),
              version: versionDe(r.compteRendu),
            }
          : null,
        // Un texte de Marc ne sera pas remplacé : il n'y a rien à attendre.
        enRedaction:
          (!r.compteRendu || r.compteRenduOrigine === 'claude') && (await enRedaction(tx, r.id)),
        notes: r.notes,
        transcript: r.transcript ? { texte: r.transcript, at: r.transcriptAt } : null,
      };
    });
  // The list stops at two weeks and skips the slots, so it cannot be relied on to record the
  // meeting nor to keep it up to date: this one is read in the OS's copy of the agenda.
  const relire = () =>
    withInstance(db, instance.id, async (tx) => {
      const e = await lireEvenement(tx, eventId);
      if (e)
        await memoriser(tx, [e], new Set((await contactsParEmails(tx, e.participants)).keys()));
    });
  // An `os:` meeting is the OS's own: no agenda read can find it.
  const deLOs = eventId.startsWith('os:');
  if (!deLOs) await relire();
  const trouve = await lire();
  if (trouve) return trouve;
  if (deLOs) throw new RdvIndisponible('Rendez-vous introuvable');
  await agendaAJour(db, instance, deps);
  await relire();
  const apres = await lire();
  if (!apres) throw new RdvIndisponible('Rendez-vous introuvable');
  return apres;
}

// What to look into before the meeting: the deal's qualification and the criteria still below 3.
export async function preparer(db: Executor, instance: Instance, opportuniteId: string) {
  return withInstance(db, instance.id, async (tx) => {
    const [o] = await tx
      .select({
        titre: opportunites.titre,
        qualification: opportunites.qualification,
        prochaineEtape: opportunites.prochaineEtape,
        entreprise: entreprises.nom,
        secteur: entreprises.secteur,
        ville: entreprises.ville,
        taille: entreprises.taille,
        contact: contacts.nom,
        fonction: contacts.fonction,
        role: contacts.role,
      })
      .from(opportunites)
      .leftJoin(
        entreprises,
        and(
          eq(entreprises.id, opportunites.entrepriseId),
          eq(entreprises.instanceId, currentInstance),
        ),
      )
      .leftJoin(
        contacts,
        and(eq(contacts.id, opportunites.contactId), eq(contacts.instanceId, currentInstance)),
      )
      .where(and(eq(opportunites.instanceId, currentInstance), eq(opportunites.id, opportuniteId)));
    if (!o) throw new RdvIndisponible('Opportunité introuvable dans cette instance');
    const q = o.qualification;
    const score = q ? CRITERES.reduce((a, c) => a + q[c.id], 0) : null;
    return {
      ...o,
      score,
      aCreuser: resteACreuser(instance, q).map(({ critere, note, question }) => ({
        critere,
        note,
        question,
      })),
    };
  });
}

function resteACreuser(instance: Instance, q: Qualification | null) {
  const questions = (instance.config as { questions?: Questions }).questions ?? {};
  return CRITERES.filter((c) => !q || q[c.id] < 3).map((c) => ({
    id: c.id,
    critere: c.nom,
    note: q ? q[c.id] : null,
    question: questions[c.id] ?? null,
  }));
}

// Les seuls critères encore à éclaircir d'une affaire.
export async function aCreuser(tx: Tx, instance: Instance, opportuniteId: string) {
  const [o] = await tx
    .select({ qualification: opportunites.qualification })
    .from(opportunites)
    .where(and(eq(opportunites.instanceId, currentInstance), eq(opportunites.id, opportuniteId)));
  return o ? resteACreuser(instance, o.qualification) : [];
}

// Celui que Claude range peut réunir plusieurs enregistrements : il doit rester corrigeable.
export const COMPTE_RENDU_MAX = 60_000;

export const compteRenduSchema = z.object({
  titre: z.string().trim().min(1).max(300),
  texte: z.string().trim().min(1).max(COMPTE_RENDU_MAX),
  contactId: z.uuid().nullish(),
  opportuniteId: z.uuid().nullish(),
  proposerTache: z.boolean().default(true),
  versCerveau: z.boolean().default(true),
  // La version que Marc a sous les yeux ; null s'il n'y en avait pas encore.
  vu: z.string().max(40).nullish(),
});

// Claude a pu compléter le compte rendu pendant que Marc le lisait : ni l'écraser, ni le dire lu.
export class CompteRenduChange extends Error {
  constructor() {
    super('Le compte rendu a été complété entre-temps. Relisez-le avant d’enregistrer.');
  }
}
export const versionDe = (texte: string | null): string | null =>
  texte === null ? null : createHash('sha256').update(texte).digest('hex').slice(0, 16);
async function verifierVersion(
  tx: Tx,
  eventId: string,
  vu: string | null | undefined,
): Promise<void> {
  const [r] = await tx
    .select({ texte: rendezVous.compteRendu })
    .from(rendezVous)
    .where(and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.eventId, eventId)))
    .for('update');
  if (r && vu !== undefined && versionDe(r.texte) !== vu) throw new CompteRenduChange();
}

const NOTE_MAX = 20_000;

// Le texte va sur le rendez-vous et dans l'historique de ses fiches : une seule activité par
// rendez-vous, mise à jour. La note qui attend l'accord de Marc suit le texte.
export async function poserCompteRendu(
  tx: Tx,
  cr: {
    rdvId: string;
    eventId: string;
    titre: string;
    texte: string;
    origine: 'pilote' | 'claude';
    contactId: string | null;
    entrepriseId: string | null;
    opportuniteId: string | null;
  },
): Promise<void> {
  const maintenant = new Date();
  const leRdv = and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.id, cr.rdvId));
  await tx
    .update(rendezVous)
    .set({
      compteRendu: cr.texte,
      compteRenduAt: maintenant,
      compteRenduOrigine: cr.origine,
      compteRenduReluAt: null,
      // A meeting with a compte rendu is a meeting, whatever it was sorted as.
      statut: 'rdv',
      updatedAt: maintenant,
    })
    .where(leRdv);
  const activite = {
    resume: cr.texte,
    titre: cr.titre,
    contactId: cr.contactId,
    entrepriseId: cr.entrepriseId,
    opportuniteId: cr.opportuniteId,
  };
  await tx
    .insert(activites)
    .values({
      instanceId: currentInstance,
      type: 'compte_rendu',
      source: 'rdv',
      sourceId: cr.eventId,
      at: maintenant,
      ...activite,
    })
    .onConflictDoUpdate({
      target: [activites.instanceId, activites.source, activites.sourceId],
      set: { ...activite, updatedAt: maintenant },
    });
  await suivreCompteRendu(tx, cr.eventId, cr.texte, cr.origine === 'pilote');
  await tx
    .update(propositions)
    .set({
      contenu: sql`jsonb_set(${propositions.contenu}, '{texte}', to_jsonb(${cr.texte.slice(0, NOTE_MAX)}::text))`,
      updatedAt: maintenant,
    })
    .where(noteQuiAttend(cr.eventId));
}
const lHistorique = (eventId: string) =>
  and(
    eq(activites.instanceId, currentInstance),
    eq(activites.source, 'rdv'),
    eq(activites.sourceId, eventId),
  );

// Ce compte rendu n'était pas celui de ce rendez-vous : rien n'en reste sur ses fiches.
export async function retirerCompteRendu(tx: Tx, eventId: string): Promise<void> {
  const maintenant = new Date();
  await tx
    .update(rendezVous)
    .set({
      compteRendu: null,
      compteRenduAt: null,
      compteRenduOrigine: null,
      compteRenduReluAt: null,
      updatedAt: maintenant,
    })
    .where(and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.eventId, eventId)));
  await tx.delete(activites).where(lHistorique(eventId));
  await retirerNote(tx, eventId);
}

// La note n'a plus à être demandée à part.
export async function retirerNote(tx: Tx, eventId: string): Promise<void> {
  const maintenant = new Date();
  await tx
    .update(propositions)
    .set({ statut: 'ecartee', decidePar: 'os', decideAt: maintenant, updatedAt: maintenant })
    .where(noteQuiAttend(eventId));
}

// L'interlocuteur choisi par Marc en validant la suite, quand le texte, lui, ne change pas.
export async function relierHistorique(
  tx: Tx,
  eventId: string,
  contactId: string | null,
): Promise<void> {
  if (!contactId) return;
  const [r] = await tx
    .select({ id: rendezVous.id })
    .from(rendezVous)
    .where(and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.eventId, eventId)));
  if (!r) return;
  const liens = await liensDe(tx, [r.id]);
  const [contact] = await tx
    .select({ entrepriseId: contacts.entrepriseId })
    .from(contacts)
    .where(and(eq(contacts.instanceId, currentInstance), eq(contacts.id, contactId)));
  await tx
    .update(activites)
    .set({
      contactId,
      entrepriseId: contact?.entrepriseId ?? liens.entreprises.get(r.id)?.[0]?.id ?? null,
      updatedAt: new Date(),
    })
    .where(lHistorique(eventId));
}

const noteQuiAttend = (eventId: string) =>
  and(
    eq(propositions.instanceId, currentInstance),
    eq(propositions.type, 'note.second_cerveau'),
    eq(propositions.statut, 'proposee'),
    sql`${propositions.contenu}->>'rdv' = ${eventId}`,
  );

// Le compte rendu proposé au second cerveau. `accorde` : le pilote vient de le demander.
// Ce que Claude a rédigé attend toujours cet accord, quelle que soit l'autonomie réglée.
export async function proposerNote(
  tx: Tx,
  ctx: PropositionCtx,
  { eventId, titre, texte, accorde, deClaude = false }: NoteCompteRendu,
): Promise<void> {
  const [enAttente] = await tx.select().from(propositions).where(noteQuiAttend(eventId)).limit(1);
  // La personne du rendez-vous : l'Inbox dit de qui parle la note.
  const [avec] = await tx
    .select({ contactId: activites.contactId })
    .from(activites)
    .where(lHistorique(eventId));
  const attendre = deClaude && !accorde && (await niveauAction(tx, 'cerveau')) === 'L3';
  // The compte rendu is saved whatever the autonomy says about the second brain.
  const note =
    enAttente ??
    (await propose(tx, ctx, {
      type: 'note.second_cerveau',
      auteur: 'os',
      contenu: {
        titre: `Compte rendu : ${titre}`.slice(0, 300),
        texte: texte.slice(0, NOTE_MAX),
        origine: 'Compte rendu de rendez-vous',
        rdv: eventId,
        contactId: avec?.contactId ?? null,
      },
      ...(attendre ? { niveau: 'L2' as const } : {}),
    }).catch((error: unknown) => {
      if (!(error instanceof PropositionRefusee)) throw error;
      return null;
    }));
  if (accorde && note?.statut === 'proposee')
    await decide(tx, ctx, note.id, { decision: 'valider', par: 'pilote' });
}
type NoteCompteRendu = {
  eventId: string;
  titre: string;
  texte: string;
  accorde: boolean;
  deClaude?: boolean;
};

// La suite d'une visio est validée depuis l'Inbox, son compte rendu était déjà rangé : il part au
// second cerveau tel qu'il est sur le rendez-vous.
export async function noterCompteRendu(
  db: Executor,
  instance: Instance,
  eventId: string,
  titre: string,
  deps: ConnexionDeps,
) {
  await withInstance(db, instance.id, async (tx) => {
    const [r] = await tx
      .select({ texte: rendezVous.compteRendu })
      .from(rendezVous)
      .where(and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.eventId, eventId)));
    if (r?.texte)
      await proposerNote(
        tx,
        { instance, ...deps },
        { eventId, titre, texte: r.texte, accorde: true },
      );
  });
}

// Marc l'a lu : la mention disparaît, et le texte peut partir chez un client relié.
export async function marquerRelu(tx: Tx, eventId: string, vu?: string | null): Promise<boolean> {
  await verifierVersion(tx, eventId, vu);
  const maintenant = new Date();
  const [lu] = await tx
    .update(rendezVous)
    .set({ compteRenduReluAt: maintenant, updatedAt: maintenant })
    .where(
      and(
        eq(rendezVous.instanceId, currentInstance),
        eq(rendezVous.eventId, eventId),
        isNotNull(rendezVous.compteRendu),
      ),
    )
    .returning({ id: rendezVous.id });
  if (!lu) return false;
  await tx.update(activites).set({ updatedAt: maintenant }).where(lHistorique(eventId));
  return true;
}

// Saves the compte rendu on the meeting (and in the history of the records it is linked to), then
// proposes the next-step task and a draft note for the second brain, both for validation.
export async function enregistrerCompteRendu(
  db: Executor,
  instance: Instance,
  evenementId: string,
  input: z.input<typeof compteRenduSchema>,
  deps: ConnexionDeps,
  // `accorde` : le pilote vient d'acquitter l'entrée d'Inbox du rendez-vous, ce qui vaut son accord
  // pour la note du second cerveau (appliquée tout de suite au lieu de rester à valider).
  options: { accorde?: boolean } = {},
) {
  const { accorde = false } = options;
  const { proposerTache: tacheVoulue = true, versCerveau: noteVoulue = true, vu, ...cr } = input;
  return withInstance(db, instance.id, async (tx) => {
    const rdvId = await assurerRdv(tx, evenementId);
    await verifierVersion(tx, evenementId, vu);
    // Une entrée d'Inbox avec dossier porte déjà la note et la suite : pas de doublon à valider.
    const entreeId = accorde ? null : await sujetAvecDossierOuvert(tx, evenementId);
    const entreeOuverte = entreeId !== null;
    // Le texte écrit ici devient celui de l'entrée : l'acquittement ne l'écrasera pas.
    if (entreeId)
      await tx
        .update(sujets)
        .set({
          compteRenduPrepare: sql`${sujets.compteRenduPrepare}
            || jsonb_build_object('texte', ${cr.texte}::text, 'deMarc', true)`,
          updatedAt: new Date(),
        })
        .where(eq(sujets.id, entreeId));
    const proposerTache = tacheVoulue && !entreeOuverte;
    const versCerveau = noteVoulue && !entreeOuverte;
    const liens = await liensDe(tx, [rdvId]);
    const contactId = liens.contacts.get(rdvId)?.[0]?.id ?? cr.contactId ?? null;
    const entrepriseId = liens.entreprises.get(rdvId)?.[0]?.id ?? null;
    const opportuniteId = liens.affaires.get(rdvId)?.[0]?.id ?? cr.opportuniteId ?? null;
    await poserCompteRendu(tx, {
      rdvId,
      eventId: evenementId,
      titre: cr.titre,
      texte: cr.texte,
      origine: 'pilote',
      contactId,
      entrepriseId,
      opportuniteId,
    });
    await logEvent(tx, {
      acteur: 'pilote',
      action: `Compte rendu enregistré : ${cr.titre}`,
      niveau: 'L1',
    });
    const ctx = { instance, realWrites: deps.realWrites, secretsDir: deps.secretsDir };
    if (versCerveau)
      await proposerNote(tx, ctx, {
        eventId: evenementId,
        titre: cr.titre,
        texte: cr.texte,
        accorde,
      });
    if (!proposerTache) return { ok: true };
    const echeance = new Date(Date.now() + 3 * 864e5).toISOString();
    return propose(tx, ctx, {
      type: 'crm.tache',
      auteur: 'os',
      contenu: {
        titre: `Prochaine étape après le rendez-vous : ${cr.titre}`.slice(0, 300),
        detail: cr.texte.slice(0, 5000),
        canal: 'tache',
        echeance,
        contactId,
        opportuniteId,
        origine: 'Compte rendu de rendez-vous',
      },
    });
  });
}
