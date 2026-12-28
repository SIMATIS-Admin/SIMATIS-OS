import { and, asc, eq, gte, isNull, lt, sql } from 'drizzle-orm';
import { zoned } from '../connecteurs/google/creneaux.js';
import { pipelineSource } from '../crm/pipeline.js';
import { contacts, entreprises, opportunites, taches } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { cloreSujetProposition } from '../inbox/depot.js';
import { decaler } from '../pilotage/realisees.js';
import { propositions } from '../propositions/schema.js';

// Les relances que la routine quotidienne prépare. L'OS choisit le lot, Claude écrit : le nombre de
// mails qui attendent la relecture de Marc ne dépend ni du zèle du modèle, ni du nombre de matins.

const FUSEAU = 'Europe/Paris';
// Au-delà, un mail préparé ne dit plus l'état des échanges ; en deçà, une tâche dont Marc a déjà
// traité le mail n'en reçoit pas un second.
const VALIDITE_JOURS = 14;
// Une affaire au-delà des deux premières étapes passe devant.
const ETAPE_AVANCEE = 2;

export type PersonneARelancer = {
  contactId: string;
  contact: string;
  email: string;
  entreprise: string | null;
  affaire: { id: string; titre: string; etape: string; avancee: boolean } | null;
  taches: {
    id: string;
    titre: string;
    notes: string | null;
    echeance: Date | null;
    creeeLe: Date;
  }[];
};
type Choix = { retardMaxJours: number; jour: string };

const finDuJour = (jour: string) => zoned(decaler(jour, 1), '00:00', FUSEAU);

// Ce que la routine a préparé porte les tâches auxquelles il répond ; un autre brouillon reste dans
// l'Inbox et ne compte pas.
const preparee = sql`${propositions.instanceId} = ${currentInstance}
  and ${propositions.type} in ('email.brouillon', 'relance.ecartee')
  and jsonb_typeof(${propositions.contenu}->'tacheIds') = 'array'`;
const tachesLiees = sql`${propositions.contenu}->'tacheIds' ? ${taches.id}::text`;

// Un mail dont la tâche est faite ailleurs, ou resté trop longtemps, n'occupe pas une place. Ni un
// conseil de report dont la date est arrivée.
const perimee = (jour: string) =>
  sql`(${propositions.createdAt} < now() - make_interval(days => ${VALIDITE_JOURS})
    or not exists (select 1 from ${taches} where ${tachesLiees} and ${taches.faitAt} is null)
    or (${propositions.type} = 'relance.ecartee'
      and coalesce(${propositions.contenu}->'suite'->>'date', '9999') <= ${jour}))`;

async function personnesARelancer(
  tx: Tx,
  { retardMaxJours, jour }: Choix,
): Promise<PersonneARelancer[]> {
  const rang = new Map((await pipelineSource(tx)).etapes.map((e, i) => [e.id, { i, ...e }]));
  const lignes = await tx
    .select({
      contactId: contacts.id,
      contact: contacts.nom,
      email: sql<string>`${contacts.email}`,
      entreprise: entreprises.nom,
      affaireId: opportunites.id,
      affaireTitre: opportunites.titre,
      etape: opportunites.etape,
      clos: opportunites.clos,
      id: taches.id,
      titre: taches.titre,
      notes: taches.notes,
      echeance: taches.echeance,
      creeeLe: taches.createdAt,
    })
    .from(taches)
    .leftJoin(
      opportunites,
      and(eq(opportunites.id, taches.opportuniteId), eq(opportunites.instanceId, currentInstance)),
    )
    .innerJoin(
      contacts,
      and(
        sql`${contacts.id} = coalesce(${taches.contactId}, ${opportunites.contactId})`,
        eq(contacts.instanceId, currentInstance),
      ),
    )
    .leftJoin(
      entreprises,
      and(eq(entreprises.id, contacts.entrepriseId), eq(entreprises.instanceId, currentInstance)),
    )
    .where(
      and(
        eq(taches.instanceId, currentInstance),
        isNull(taches.faitAt),
        eq(taches.canal, 'email'),
        // Le brouillon est déjà dans la messagerie.
        eq(taches.prepare, false),
        lt(taches.echeance, finDuJour(jour)),
        gte(taches.echeance, zoned(decaler(jour, -retardMaxJours), '00:00', FUSEAU)),
        sql`trim(coalesce(${contacts.email}, '')) <> ''`,
        // Un mail l'attend déjà : préparé ici, par une autre routine, ou par une campagne.
        sql`not exists (select 1 from propositions p where p.instance_id = ${currentInstance}
          and p.type in ('email.brouillon', 'relance.ecartee') and p.statut = 'proposee'
          and (p.contenu->>'contactId' = ${contacts.id}::text
            or lower(p.contenu->>'to') = lower(${contacts.email})))`,
        sql`not exists (select 1 from prospection_brouillons b
          join prospection_campagnes c on c.id = b.campagne_id
          where b.instance_id = ${currentInstance} and c.statut in ('redaction', 'relecture')
          and b.etat in ('a_rediger', 'pret', 'a_verifier')
          and (b.tache_id = ${taches.id} or lower(b.contact_email) = lower(${contacts.email})))`,
        // Marc vient de traiter ce que l'OS avait préparé pour cette tâche. Une tâche reportée, elle,
        // revient à sa date.
        sql`not exists (select 1 from propositions p where p.instance_id = ${currentInstance}
          and (p.type = 'email.brouillon'
            or (p.type = 'relance.ecartee' and p.contenu->'suite'->>'action' = 'clore'))
          and p.statut <> 'proposee' and p.decide_par <> 'os'
          and p.decide_at > now() - make_interval(days => ${VALIDITE_JOURS})
          and p.contenu->'tacheIds' ? ${taches.id}::text)`,
        sql`not exists (select 1 from rendez_vous r join rdv_contacts x on x.rendez_vous_id = r.id
          where r.instance_id = ${currentInstance} and x.contact_id = ${contacts.id}
          and r.statut <> 'ignore' and r.debut > now())`,
      ),
    )
    .orderBy(asc(taches.echeance), asc(taches.createdAt));

  const parAdresse = new Map<string, PersonneARelancer>();
  for (const l of lignes) {
    const cle = l.email.trim().toLowerCase();
    const p: PersonneARelancer = parAdresse.get(cle) ?? {
      contactId: l.contactId,
      contact: l.contact,
      email: l.email.trim(),
      entreprise: l.entreprise,
      affaire: null,
      taches: [],
    };
    p.taches.push({
      id: l.id,
      titre: l.titre,
      notes: l.notes,
      echeance: l.echeance,
      creeeLe: l.creeeLe,
    });
    if (l.affaireId && l.clos === null && !p.affaire?.avancee) {
      const etape = rang.get(l.etape ?? '');
      p.affaire = {
        id: l.affaireId,
        titre: l.affaireTitre ?? '',
        etape: etape?.label ?? l.etape ?? '',
        avancee: (etape?.i ?? 0) >= ETAPE_AVANCEE,
      };
    }
    parAdresse.set(cle, p);
  }
  // Tri stable : à égalité, la tâche la plus ancienne reste devant.
  return [...parAdresse.values()].sort(
    (a, b) => Number(b.affaire?.avancee ?? false) - Number(a.affaire?.avancee ?? false),
  );
}

async function enAttente(tx: Tx, jour: string): Promise<number> {
  const perimees = await tx
    .update(propositions)
    .set({ statut: 'ecartee', decidePar: 'os', decideAt: new Date(), updatedAt: new Date() })
    .where(and(preparee, eq(propositions.statut, 'proposee'), perimee(jour)))
    .returning({ id: propositions.id });
  for (const { id } of perimees) await cloreSujetProposition(tx, id, 'os');

  const [attente] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(propositions)
    .where(
      and(
        preparee,
        eq(propositions.statut, 'proposee'),
        // Une tâche reportée garde son mail, sans prendre la place d'une autre.
        sql`exists (select 1 from ${taches} where ${tachesLiees} and ${taches.faitAt} is null
          and ${taches.echeance} < ${finDuJour(jour)})`,
      ),
    );
  return attente?.n ?? 0;
}

export type Lot = { personnes: PersonneARelancer[]; enAttente: number; restantes: number };

export async function lotDeRelances(
  tx: Tx,
  { max, ...choix }: Choix & { max: number },
): Promise<Lot> {
  const n = await enAttente(tx, choix.jour);
  const toutes = await personnesARelancer(tx, choix);
  const personnes = toutes.slice(0, Math.max(0, max - n));
  return { personnes, enAttente: n, restantes: toutes.length - personnes.length };
}

// Pour le Cockpit : les tâches dont la relance est prête, et celles que la routine préparera.
export async function relancesDuJour(
  tx: Tx,
  choix: Choix,
): Promise<{ pretes: Set<string>; attendues: Set<string> }> {
  const pretes = await tx
    .select({ ids: sql<string[]>`${propositions.contenu}->'tacheIds'` })
    .from(propositions)
    .where(and(preparee, eq(propositions.statut, 'proposee'), sql`not ${perimee(choix.jour)}`));
  return {
    pretes: new Set(pretes.flatMap((p) => p.ids)),
    attendues: new Set(
      (await personnesARelancer(tx, choix)).flatMap((p) => p.taches.map((t) => t.id)),
    ),
  };
}

export class RelanceRefusee extends Error {}

// La personne que Claude vient d'étudier, avec ses tâches : c'est l'OS qui les retrouve, une réponse
// de Claude ne peut donc pas toucher celles d'une autre.
export async function personneDuLot(
  tx: Tx,
  contactId: string,
  { max, ...choix }: Choix & { max: number },
): Promise<PersonneARelancer> {
  const n = await enAttente(tx, choix.jour);
  if (n >= max)
    throw new RelanceRefusee(
      `${n} relance(s) attendent déjà la relecture du pilote : ne plus rien proposer, terminer par le rapport.`,
    );
  const [contact] = await tx
    .select({ email: contacts.email })
    .from(contacts)
    .where(and(eq(contacts.instanceId, currentInstance), eq(contacts.id, contactId)));
  const adresse = contact?.email?.trim().toLowerCase();
  const personne = (await personnesARelancer(tx, choix)).find(
    (p) => p.email.toLowerCase() === adresse,
  );
  if (!personne)
    throw new RelanceRefusee(
      'Cette personne n’est pas à relancer : aucune tâche de mail échue, une réponse déjà proposée ou un rendez-vous à venir. Passer à la suivante.',
    );
  return personne;
}
