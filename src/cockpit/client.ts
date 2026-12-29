// Le Cockpit d'un client (mandat ou démonstration) : ce que Marc y a à faire, où en est son plan
// d'action, et ce qui vient. Rien n'y sort de l'espace du client, sauf ses rendez-vous, que porte
// l'agenda du pilote.
import { and, desc, eq, inArray } from 'drizzle-orm';
import { zoned } from '../connecteurs/google/creneaux.js';
import type { Evenement } from '../connecteurs/google/google.js';
import { contactsParEmails } from '../crm/emails.js';
import { contacts, rendezVous, taches } from '../crm/schema.js';
import type { Database, Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { listInstances } from '../instances/service.js';
import { decaler, estCreneau, jourDe } from '../pilotage/realisees.js';
import { indicateursDuPlan, type IndicateurVue } from '../plan-action/indicateurs.js';
import { plansAction } from '../plan-action/schema.js';
import { chargerPlan, planActionActif, type PlanComplet } from '../plan-action/service.js';
import { calculerSuivi } from '../plan-action/suivi.js';
import { agendaDuPilote } from './agenda-pilote.js';
import { classerEvenement, HORIZON_JOURS, prochainJourTravaille } from './agenda.js';
import { compterEntrees, type AttenteCockpit } from './attente.js';
import { trierCandidats, type Candidat } from './selection.js';
import {
  changerTaches,
  CockpitRefuse,
  echeanceLe,
  prenomDuPilote,
  travailDuPerimetre,
  type CockpitDeps,
  type JourDuCockpit,
  type SelectionDuJour,
} from './service.js';

const FUSEAU = 'Europe/Paris';
const ACTIONS_MAX = 5;
const INDICATEURS_MAX = 3;
const DATES_MAX = 4;
// Ce qui vient dans le mois ; au-delà, c'est le plan qu'il faut ouvrir.
const MOIS = 30;

export type ActionDuPlan = {
  id: string;
  ref: string;
  titre: string;
  fin: string | null;
  // Jours de retard, 0 si elle est à l'heure.
  retard: number;
  bloquee: boolean;
  // Qui la tient. `prenom` : celui de sa fiche ; un acteur sans fiche peut être un service.
  qui: { nom: string; prenom: string | null; camp: 'pilote' | 'client' | 'autre' } | null;
};
export type PlanDuClient = {
  id: string;
  faites: number;
  total: number;
  retards: number;
  actions: ActionDuPlan[];
  indicateurs: (Pick<IndicateurVue, 'id' | 'libelle' | 'unite' | 'cible' | 'progression'> & {
    valeur: number;
  })[];
};
export type CockpitClient = {
  agenda: JourDuCockpit['agenda'];
  selection: Pick<SelectionDuJour, 'relances' | 'reporterAu'> & {
    candidats: Candidat[];
    // Le pilote ne met une tâche « en cours » que depuis Mon activité.
    enCours: null;
  };
  attente: AttenteCockpit;
  // Ses rendez-vous du jour, passés compris.
  rdv: { titre: string; debut: string; fin: string; lien: string | null }[];
  plan: PlanDuClient | null;
  // `date` : un instant pour un rendez-vous, un jour pour un jalon.
  dates: { genre: 'rdv' | 'jalon'; titre: string; date: string; lien: string | null }[];
};

const aplatir = (texte: string) =>
  ` ${texte
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;

const NOMENCLATURE = /^\s*[a-z]\s*-\s*(.+?)\s+x\s+/i;

// L'espace qu'un titre nomme. « V - Alpha Conseil x Marc » ne nomme pas Alpha ; dans un titre libre,
// le nom le plus long l'emporte.
function espaceNomme(titre: string, espaces: { slug: string; nom: string }[]): string | null {
  const nomme = NOMENCLATURE.exec(titre)?.[1];
  const texte = aplatir(nomme ?? titre);
  const [trouve] = espaces
    .map(({ slug, nom }) => ({ slug, nom: aplatir(nom) }))
    .filter(({ nom }) => nom.trim() !== '' && (nomme ? texte === nom : texte.includes(nom)))
    .sort((a, b) => b.nom.length - a.nom.length);
  return trouve?.slug ?? null;
}

// La liste des rendez-vous lit deux semaines : au-delà, la fiche n'existe pas encore.
const JOURS_DES_FICHES = 15;

const fichesConnues = async (db: Executor, source: Instance, ids: string[]) =>
  new Set(
    ids.length === 0
      ? []
      : (
          await withInstance(db, source.id, (tx) =>
            tx
              .select({ id: rendezVous.eventId })
              .from(rendezVous)
              .where(
                and(eq(rendezVous.instanceId, currentInstance), inArray(rendezVous.eventId, ids)),
              ),
          )
        ).map((r) => r.id),
  );

// L'agenda du pilote porte tous ses rendez-vous : ceux du client y sont nommés, un de ses contacts y
// est invité, ou ils ont été créés dans son espace. Un titre qui nomme un autre espace l'emporte sur
// ses invités. Son propre agenda, s'il en a un, compte en entier.
async function agendaDuClient(
  db: Executor,
  client: Instance,
  deps: CockpitDeps,
  { debut, fin, maintenant }: { debut: Date; fin: Date; maintenant: Date },
) {
  const toutes = await listInstances(db);
  const pilotes = client.type === 'mandat' ? toutes.filter((i) => i.type === 'propre') : [];
  const nommes = toutes
    .filter((i) => i.type !== 'propre')
    .map((i) => ({ slug: i.slug, nom: i.config.agenda?.nom ?? i.nom }));
  const jour = jourDe(debut, FUSEAU);
  const lectures = [];
  for (const source of [...pilotes, client]) {
    // Un rendez-vous créé dans Mon activité peut manquer dans son agenda : il se lit dans l'OS.
    const espaces = source.id === client.id ? [client] : [source, client];
    lectures.push({
      source,
      ...(await agendaDuPilote(db, source, espaces, deps, { debut, fin, maintenant })),
    });
  }
  const duPilote = lectures.filter((l) => l.source.id !== client.id).flatMap((l) => l.rdv);
  const invites = await withInstance(db, client.id, (tx) =>
    contactsParEmails(
      tx,
      duPilote.flatMap((e) => e.participants),
    ),
  );
  const partages = new Set(duPilote.map((e) => e.id));
  const finDesFiches = zoned(decaler(jour, JOURS_DES_FICHES), '00:00', FUSEAU);
  const vus = new Set<string>();
  const siens: { e: Evenement; lien: string | null }[] = [];
  for (const { source, rdv, espaces } of lectures) {
    const retenus = rdv.filter((e) => {
      if (vus.has(e.id) || classerEvenement(e, prenomDuPilote(deps)).genre !== 'rdv') return false;
      if (espaces.get(e.id) === client.slug) return true;
      if (source.id === client.id) return !partages.has(e.id);
      const nomme = espaceNomme(e.titre, nommes);
      return nomme
        ? nomme === client.slug
        : e.participants.some((p) => invites.has(p.trim().toLowerCase()));
    });
    const connus = await fichesConnues(
      db,
      source,
      retenus.map((e) => e.id),
    );
    for (const e of retenus) {
      vus.add(e.id);
      const espace = espaces.get(e.id);
      // Sans fiche connue, seule la liste des rendez-vous en crée une : ni au-delà de ce qu'elle lit,
      // ni pour un créneau de plus de deux heures.
      const ouvrable = espace ?? (connus.has(e.id) || (e.debut < finDesFiches && !estCreneau(e)));
      siens.push({
        e,
        lien: ouvrable ? `#/${espace ?? source.slug}/fiche/rdv/${encodeURIComponent(e.id)}` : null,
      });
    }
  }
  // L'agenda qui décide des congés est celui du pilote ; à défaut, celui de l'espace.
  const [premiere] = lectures;
  return {
    etat: lectures.some((l) => l.etat === 'erreur')
      ? ('erreur' as const)
      : (lectures.find((l) => l.etat === 'ok')?.etat ?? ('non_configure' as const)),
    conges: premiere?.rdv ?? [],
    rdv: siens.sort((a, b) => a.e.debut.getTime() - b.e.debut.getTime()),
  };
}

// Qui tient une action : son responsable, à défaut celui qui en répond. Hors de toute période en
// cours, le dernier qui l'a tenue (c'est lui qu'on relance), sinon le prochain.
function tenuePar(
  { responsabilites, acteurs }: PlanComplet,
  actionId: string,
  jour: string,
  prenoms: Map<string, string | null>,
  pilote: string,
): ActionDuPlan['qui'] {
  const aVenir = ({ du }: (typeof responsabilites)[number]) => (du !== null && du > jour ? du : '');
  const siennes = responsabilites
    .filter((r) => r.actionId === actionId)
    .sort((a, b) => aVenir(a).localeCompare(aVenir(b)) || (b.au ?? '9').localeCompare(a.au ?? '9'));
  const r = siennes.find((x) => x.role === 'R') ?? siennes.find((x) => x.role === 'A');
  const acteur = r && acteurs.find((a) => a.id === r.acteurId);
  return acteur
    ? {
        nom: acteur.libelle,
        prenom: (acteur.contactId && prenoms.get(acteur.contactId)) || null,
        camp:
          acteur.camp === 'client'
            ? 'client'
            : acteur.camp === 'simatis' && aplatir(acteur.libelle).startsWith(aplatir(pilote))
              ? 'pilote'
              : 'autre',
      }
    : null;
}

async function planDuClient(tx: Tx, client: Instance, jour: string, pilote: string) {
  if (!planActionActif(client)) return null;
  const [ligne] = await tx
    .select({ id: plansAction.id })
    .from(plansAction)
    .where(
      and(
        eq(plansAction.instanceId, currentInstance),
        eq(plansAction.nature, 'formel'),
        inArray(plansAction.statut, ['valide', 'actif']),
      ),
    )
    // Stable : cocher une tâche d'un autre plan ne doit pas changer celui que l'écran montre.
    .orderBy(desc(eq(plansAction.statut, 'actif')), desc(plansAction.createdAt))
    .limit(1);
  if (!ligne) return null;
  const complet = await chargerPlan(tx, client.id, ligne.id);
  const fiches = complet.acteurs.flatMap((a) => (a.contactId ? [a.contactId] : []));
  const prenoms = new Map(
    fiches.length > 0
      ? (
          await tx
            .select({ id: contacts.id, prenom: contacts.prenom })
            .from(contacts)
            .where(and(eq(contacts.instanceId, currentInstance), inArray(contacts.id, fiches)))
        ).map((c) => [c.id, c.prenom] as const)
      : [],
  );
  const enCours = complet.actions.filter((a) => a.statut !== 'faite' && a.statut !== 'abandonnee');
  // Une action découpée se suit par ses sous-actions, tant qu'il en reste.
  const parents = new Set(enCours.map((a) => a.parentId));
  const limite = decaler(jour, MOIS);
  const actions = enCours
    .filter(
      (a) =>
        !parents.has(a.id) &&
        !a.continue &&
        (a.statut !== 'a_venir' || (a.debut ?? a.fin ?? limite) <= limite),
    )
    .map((a): ActionDuPlan => ({
      id: a.id,
      ref: a.ref,
      titre: a.titre,
      fin: a.fin,
      retard:
        a.fin && a.fin < jour ? Math.round((Date.parse(jour) - Date.parse(a.fin)) / 86_400_000) : 0,
      bloquee: a.statut === 'bloquee',
      qui: tenuePar(complet, a.id, jour, prenoms, pilote),
    }))
    .sort((a, b) => (a.fin ?? '9').localeCompare(b.fin ?? '9'));
  const { faites, total } = calculerSuivi(complet, jour).avancement;
  const plan: PlanDuClient = {
    id: ligne.id,
    faites,
    total,
    retards: actions.filter((a) => a.retard > 0).length,
    actions: actions.slice(0, ACTIONS_MAX),
    indicateurs: (await indicateursDuPlan(tx, ligne.id, jour))
      .flatMap(({ id, libelle, unite, cible, progression, derniere }) =>
        derniere ? [{ id, libelle, unite, cible, progression, valeur: derniere.valeur }] : [],
      )
      .slice(0, INDICATEURS_MAX),
  };
  const jalons = complet.jalons.filter((j) => !j.atteintLe && j.date >= jour);
  return { plan, jalons };
}

export async function cockpitDuClient(
  db: Database,
  client: Instance,
  deps: CockpitDeps,
  maintenant: Date,
): Promise<CockpitClient> {
  const jour = jourDe(maintenant, FUSEAU);
  const agenda = await agendaDuClient(db, client, deps, {
    debut: zoned(jour, '00:00', FUSEAU),
    fin: zoned(decaler(jour, HORIZON_JOURS), '00:00', FUSEAU),
    maintenant,
  });
  const travail = await travailDuPerimetre(db, [client], jour);
  const suivi = await withInstance(db, client.id, (tx) =>
    planDuClient(tx, client, jour, prenomDuPilote(deps)),
  );
  const lienDuPlan = suivi ? `#/${client.slug}/plan-action/ouvrir/${suivi.plan.id}` : null;
  const dates: CockpitClient['dates'] = [
    ...agenda.rdv
      .filter(({ e }) => e.fin > maintenant)
      .map(({ e, lien }) => ({
        genre: 'rdv' as const,
        titre: e.titre,
        date: e.debut.toISOString(),
        lien,
      })),
    ...(suivi?.jalons ?? []).map((j) => ({
      genre: 'jalon' as const,
      titre: j.libelle,
      date: j.date,
      lien: lienDuPlan,
    })),
  ];
  const leJour = ({ date }: CockpitClient['dates'][number]) =>
    date.length === 10 ? date : jourDe(new Date(date), FUSEAU);
  return {
    agenda: agenda.etat,
    selection: {
      candidats: trierCandidats({
        jour,
        espaceDuJour: client.slug,
        slugMonActivite: '',
        theme: null,
        // Une mission se confie depuis Mon activité, où son suivi s'affiche.
        taches: travail.taches.map((t) => ({ ...t, mission: false })),
        sujets: travail.sujets,
        seances: [],
      }),
      enCours: null,
      reporterAu: prochainJourTravaille(jour, agenda.conges, prenomDuPilote(deps)),
      relances: travail.relances,
    },
    attente: {
      inbox: compterEntrees(travail.entrees),
      // La messagerie se relève dans Mon activité.
      mails: { n: 0, noms: [] },
      campagnes: travail.campagnes,
    },
    rdv: agenda.rdv
      .filter(({ e }) => jourDe(e.debut, FUSEAU) === jour)
      .map(({ e, lien }) => ({
        titre: e.titre,
        debut: e.debut.toISOString(),
        fin: e.fin.toISOString(),
        lien,
      })),
    plan: suivi?.plan ?? null,
    dates: dates
      .sort((a, b) => leJour(a).localeCompare(leJour(b)) || a.date.localeCompare(b.date))
      .slice(0, DATES_MAX),
  };
}

// Reporte des tâches du client au jour que l'écran annonçait, dans l'OS seul.
export async function reporterChezLeClient(
  db: Database,
  client: Instance,
  deps: CockpitDeps,
  { au, taches: ids }: { au: string; taches: string[] },
): Promise<void> {
  const visees = await withInstance(db, client.id, (tx) =>
    tx
      .select({ id: taches.id, echeance: taches.echeance, avecHeure: taches.avecHeure })
      .from(taches)
      .where(and(eq(taches.instanceId, currentInstance), inArray(taches.id, ids))),
  );
  if (visees.length < new Set(ids).size)
    throw new CockpitRefuse('Tâche introuvable dans cet espace');
  await changerTaches(
    db,
    client,
    deps,
    visees.map((x) => ({ slug: client.slug, id: x.id, patch: { echeance: echeanceLe(au, x) } })),
  );
}
