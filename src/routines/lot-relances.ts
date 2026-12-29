import { and, asc, eq, gte, isNull, lt, or, sql } from 'drizzle-orm';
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

// Ce que la fenêtre de relance peut montrer : une réponse périmée n'y revient pas. Un brouillon qui
// ne vient pas de la relance n'a pas de date de validité.
export const encoreValable = (jour: string) => sql`(${preparee} and ${perimee(jour)}) is not true`;

// Deux fiches qui partagent une adresse sont la même personne : jamais deux mails.
const memeAdresse = sql`(select f.id from contacts f where f.instance_id = ${currentInstance}
  and lower(trim(f.email)) = lower(trim(${contacts.email})))`;

// Toutes les tâches de relance échues de quelqu'un à qui l'on peut écrire. `libre` : rien ne l'attend
// déjà, la routine peut la préparer.
async function tachesDeMail(tx: Tx, { retardMaxJours, jour }: Choix) {
  return tx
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
      libre: sql<boolean>`(${and(
        // Un mail l'attend déjà : préparé ici, par une autre routine, ou par une campagne.
        sql`not exists (select 1 from propositions p where p.instance_id = ${currentInstance}
          and p.type in ('email.brouillon', 'relance.ecartee') and p.statut = 'proposee'
          and (p.contenu->>'contactId' in (select m.id::text from ${memeAdresse} m)
            or lower(trim(p.contenu->>'to')) = lower(trim(${contacts.email}))))`,
        sql`not exists (select 1 from prospection_brouillons b
          join prospection_campagnes c on c.id = b.campagne_id
          where b.instance_id = ${currentInstance} and c.statut in ('redaction', 'relecture')
          and b.etat in ('a_rediger', 'pret', 'a_verifier')
          and (b.tache_id = ${taches.id} or lower(b.contact_email) = lower(${contacts.email})))`,
        // Marc vient de traiter ce que l'OS avait préparé pour cette tâche. Une tâche reportée, elle,
        // revient à sa date ; une clôture refusée par le CRM n'a rien traité.
        sql`not exists (select 1 from propositions p where p.instance_id = ${currentInstance}
          and (p.type = 'email.brouillon'
            or (p.type = 'relance.ecartee' and p.contenu->'suite'->>'action' = 'clore'))
          and p.statut not in ('proposee', 'echec') and p.decide_par <> 'os'
          and p.decide_at > now() - make_interval(days => ${VALIDITE_JOURS})
          and p.contenu->'tacheIds' ? ${taches.id}::text)`,
        sql`not exists (select 1 from rendez_vous r join rdv_contacts x on x.rendez_vous_id = r.id
          where r.instance_id = ${currentInstance} and x.contact_id in ${memeAdresse}
          and r.statut <> 'ignore' and r.debut > now())`,
      )})`,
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
        // Une autre tâche de mail (« Envoyer le devis ») est un travail de Marc : une relance écrite
        // à sa place la fermerait sans que rien soit fait.
        sql`${taches.titre} ~* 'relanc'`,
        isNull(taches.missionIndicateurId),
        // À heure fixée, elle a sa place dans la journée de Marc.
        or(eq(taches.avecHeure, false), lt(taches.echeance, zoned(jour, '00:00', FUSEAU))),
        // Le brouillon est déjà dans la messagerie.
        eq(taches.prepare, false),
        lt(taches.echeance, finDuJour(jour)),
        gte(taches.echeance, zoned(decaler(jour, -retardMaxJours), '00:00', FUSEAU)),
        sql`trim(coalesce(${contacts.email}, '')) <> ''`,
      ),
    )
    .orderBy(asc(taches.echeance), asc(taches.createdAt));
}

const adresse = (email: string) => email.trim().toLowerCase();

const etapesDe = async (tx: Tx) =>
  new Map((await pipelineSource(tx)).etapes.map((e, i) => [e.id, { i, ...e }]));

// Les affaires qui passent devant, dans les lots de la routine comme dans l'étalement du Cockpit.
export async function affairesAvancees(tx: Tx): Promise<Set<string>> {
  const etapes = await etapesDe(tx);
  const ouvertes = await tx
    .select({ id: opportunites.id, etape: opportunites.etape })
    .from(opportunites)
    .where(and(eq(opportunites.instanceId, currentInstance), isNull(opportunites.clos)));
  return new Set(
    ouvertes.filter((o) => (etapes.get(o.etape)?.i ?? 0) >= ETAPE_AVANCEE).map((o) => o.id),
  );
}

async function personnesARelancer(tx: Tx, choix: Choix): Promise<PersonneARelancer[]> {
  const rang = await etapesDe(tx);
  const parAdresse = new Map<string, PersonneARelancer>();
  for (const l of await tachesDeMail(tx, choix)) {
    if (!l.libre) continue;
    const cle = adresse(l.email);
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

// Pour le Cockpit : les tâches dont la relance est prête et celles que la routine préparera, avec le
// contact à qui l'on écrit. Une seule fiche par adresse, sinon le même mail se relirait deux fois.
export async function relancesDuJour(
  tx: Tx,
  choix: Choix,
): Promise<{ pretes: Map<string, string>; attendues: Map<string, string> }> {
  const reponses = await tx
    .select({
      ids: sql<string[]>`${propositions.contenu}->'tacheIds'`,
      contactId: sql<string>`${propositions.contenu}->>'contactId'`,
      email: sql<string>`coalesce(${propositions.contenu}->>'to', ${contacts.email}, '')`,
    })
    .from(propositions)
    .leftJoin(
      contacts,
      and(
        eq(contacts.instanceId, currentInstance),
        sql`${contacts.id}::text = ${propositions.contenu}->>'contactId'`,
      ),
    )
    .where(and(preparee, eq(propositions.statut, 'proposee'), sql`not ${perimee(choix.jour)}`));
  const pretes = new Map(reponses.flatMap((r) => r.ids.map((id) => [id, r.contactId] as const)));
  const attendues = new Map<string, string>();
  // Par fiche aussi : son adresse a pu être corrigée depuis.
  const repondues = new Map(
    reponses.flatMap((r) => [r.contactId, adresse(r.email)].map((cle) => [cle, r.contactId])),
  );
  const libres = new Map<string, string>();
  for (const l of await tachesDeMail(tx, choix)) {
    const cle = adresse(l.email);
    // Une tâche échue depuis la préparation : la même réponse vaut pour elle.
    const deja = repondues.get(l.contactId) ?? repondues.get(cle);
    if (deja) {
      pretes.set(l.id, deja);
      continue;
    }
    // Passée à quelqu'un d'autre, elle n'attend plus la réponse préparée pour l'ancien contact.
    pretes.delete(l.id);
    if (l.libre) {
      const contactId = libres.get(cle) ?? l.contactId;
      libres.set(cle, contactId);
      attendues.set(l.id, contactId);
    }
  }
  return { pretes, attendues };
}

export class RelanceRefusee extends Error {}

// La personne que Claude vient d'étudier, avec ses tâches : c'est l'OS qui les retrouve, une réponse
// de Claude ne peut donc pas toucher celles d'une autre.
export async function personneDuLot(
  tx: Tx,
  contactId: string,
  { max, ...choix }: Choix & { max: number },
): Promise<PersonneARelancer> {
  // Claude peut rendre plusieurs réponses à la fois : l'une après l'autre, elles se comptent bien.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('relances:' || ${currentInstance}::text, 0))`,
  );
  const n = await enAttente(tx, choix.jour);
  if (n >= max)
    throw new RelanceRefusee(
      `${n} relance(s) attendent déjà la relecture du pilote : ne plus rien proposer, terminer par le rapport.`,
    );
  const [contact] = await tx
    .select({ email: contacts.email })
    .from(contacts)
    .where(and(eq(contacts.instanceId, currentInstance), eq(contacts.id, contactId)));
  const cherchee = adresse(contact?.email ?? '');
  const personne = (await personnesARelancer(tx, choix)).find((p) => adresse(p.email) === cherchee);
  if (!personne)
    throw new RelanceRefusee(
      'Cette personne n’est pas à relancer : aucune tâche de mail échue, une réponse déjà proposée ou un rendez-vous à venir. Passer à la suivante.',
    );
  return personne;
}
