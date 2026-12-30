import { and, eq, gte, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { creneauxLibres, zoned, type CreneauxOptions } from '../connecteurs/google/creneaux.js';
import { connexions, type Kind } from '../connexions/schema.js';
import { ETAPES_TAUX, SOURCE_TAUX_MAX } from '../cockpit/objectif.js';
import { contexteObjectif, proposerTauxEstimes } from '../cockpit/service.js';
import { classementAffaire } from '../crm/echanges.js';
import { INACTIVITE_DEFAUT, rdvDeLAffaire } from '../crm/pipeline.js';
import { contacts, entreprises, opportunites, taches } from '../crm/schema.js';
import { currentInstance } from '../db/columns.js';
import { libelleCreneau, refusCreneauPasse } from '../mail/creneaux-cites.js';
import { registerTool, type ToolCtx } from '../mcp/tools.js';
import { heureDejaProposee } from '../messages/heure-proposee.js';
import { messagerieDeLecture } from '../messages/messagerie.js';
import { refusCloture } from '../pilotage/brief.js';
import { jourDe } from '../pilotage/realisees.js';
import { relanceEcartee } from '../pilotage/types-propositions.js';
import '../conversion/types-rdv.js';
import { niveauAction } from '../propositions/autonomie.js';
import { agendaAJour, agendasPerimes, heuresPrises } from '../agenda/acces.js';
import { propositions } from '../propositions/schema.js';
import { propose } from '../propositions/service.js';
import { nettoyerCorps } from '../prospection/redaction.js';
import { loadInstanceSecrets } from '../secrets.js';
import { lotDeRelances, personneDuLot } from './lot-relances.js';
import { concerne, paramsOf, ROUTINES, rythme } from './params.js';
import { FOURNISSEURS, tachesDeRelance, type Connexion } from './prealable.js';
import { cleOf, getRoutine, noterEtape, RoutineArretee, terminerExecution } from './service.js';

// Tools the Claude skills use during a routine run. They only see the token's instance, and a
// tool that needs a connection the instance does not have stops the run.

const FUSEAU = 'Europe/Paris';
const NOMS: Record<Kind, string> = { crm: 'CRM', messagerie: 'Messagerie', agenda: 'Agenda' };
const execution = z.uuid().optional().describe("Identifiant de l'exécution de routine en cours");

// Without an execution id, a missing connection fails this tool only: the run goes on.
export async function connexion(ctx: ToolCtx, kind: Kind, executionId?: string) {
  const [c] = await ctx.tx
    .select()
    .from(connexions)
    .where(and(eq(connexions.instanceId, currentInstance), eq(connexions.kind, kind)));
  // A demo (prospect) instance runs on fictive tools: empty history, a free agenda.
  const fictif = c?.fournisseur === 'fake' && ctx.instance.type === 'prospect';
  if (
    !c ||
    c.etat === 'non_configuree' ||
    (!(kind in FOURNISSEURS && FOURNISSEURS[kind as Connexion].includes(c.fournisseur)) && !fictif)
  ) {
    if (!executionId) throw new Error(`${NOMS[kind]} non configurée pour ${ctx.instance.nom}.`);
    throw new RoutineArretee(
      `${NOMS[kind]} non configurée pour ${ctx.instance.nom} : la routine s'arrête ici.`,
      executionId,
    );
  }
  return c;
}

export const google = async (ctx: ToolCtx) => ({
  instance: ctx.instance,
  secrets: await loadInstanceSecrets(ctx.deps.secretsDir, ctx.instance.slug),
});

// La messagerie de l'instance en lecture : sa copie dans l'OS si elle est à jour, la boîte sinon.
export const messagerie = async (ctx: ToolCtx, fournisseur: string) =>
  messagerieDeLecture({ lire: (fn) => fn(ctx.tx), fournisseur, ...(await google(ctx)) });

const PLAGES: Record<string, [string, string][]> = {
  '9h30-12h00 et 14h00-17h00': [
    ['09:30', '12:00'],
    ['14:00', '17:00'],
  ],
  '9h00-12h00 seulement': [['09:00', '12:00']],
  '14h00-18h00 seulement': [['14:00', '18:00']],
};
const JOURS: Record<string, CreneauxOptions['jours']> = {
  'Jours ouvrés': 'ouvres',
  'Du lundi au jeudi': 'lun-jeu',
  'Tous les jours': 'tous',
};

registerTool({
  name: 'parametres_routine',
  description:
    "Réglages d'une routine (quotidienne, nettoyage, hebdo, evenement) tels que le pilote les a fixés dans Paramètres.",
  input: z.object({ routine: z.string() }),
  scope: 'instance',
  handler: async ({ tx }, { routine }) => {
    const cle = cleOf(routine);
    const r = await getRoutine(tx, cle);
    return {
      routine: cle,
      skill: r.skill,
      actif: r.actif,
      rythme: rythme(cle, r.params),
      params: paramsOf(cle, r.params),
      etapes: ROUTINES.find((x) => x.cle === cle)?.etapes.map((x) => x.texte) ?? [],
    };
  },
});

registerTool({
  name: 'taches_du_jour',
  description:
    "Tâches ouvertes échues ou du jour (heure de Paris), avec le contact, l'entreprise et l'opportunité. Par défaut, les canaux et le retard maximal réglés pour la routine quotidienne.",
  input: z.object({
    canaux: z.array(z.enum(['email', 'appel', 'tache'])).optional(),
    retardMaxJours: z.number().int().min(0).max(90).optional(),
  }),
  scope: 'instance',
  handler: async ({ tx }, input) => {
    const p = paramsOf('quotidienne', (await getRoutine(tx, 'quotidienne')).params);
    const canaux = input.canaux ?? p.canaux;
    const jour = jourDe(new Date(), FUSEAU);
    return tachesDeRelance(tx, {
      canaux,
      retardMaxJours: input.retardMaxJours ?? p.retard,
      jour,
    });
  },
});

registerTool({
  name: 'affaires_a_relancer',
  description:
    "Affaires ouvertes à relancer que taches_du_jour ne couvre pas, faute de tâche échue : sans activité depuis le seuil de l'instance (14 jours par défaut), ou rangées au Radar (sans réponse, ou ont répondu). Seules celles dont le contact a une adresse email sont renvoyées, avec son identifiant : à utiliser avec proposer_brouillon (un brouillon à valider, jamais d'envoi).",
  input: z.object({
    joursInactifMin: z.number().int().min(1).max(365).optional(),
    limite: z.number().int().min(1).max(50).default(20),
  }),
  scope: 'instance',
  handler: async ({ tx, instance }, input) => {
    const seuil = input.joursInactifMin ?? instance.config.inactiviteJours ?? INACTIVITE_DEFAUT;
    const depuis = sql`coalesce(${opportunites.derniereActivite}, ${opportunites.createdAt})`;
    const rows = await tx
      .select({
        opportuniteId: opportunites.id,
        titre: opportunites.titre,
        etape: opportunites.etape,
        montant: opportunites.montant,
        entreprise: entreprises.nom,
        contactId: contacts.id,
        contact: contacts.nom,
        email: contacts.email,
        classement: classementAffaire,
        aUnRdv: sql<boolean>`exists (select 1 from rendez_vous r where ${rdvDeLAffaire})`,
        joursInactif: sql<number>`floor(extract(epoch from (now() - ${depuis})) / 86400)::int`,
      })
      .from(opportunites)
      .innerJoin(
        contacts,
        and(eq(contacts.id, opportunites.contactId), eq(contacts.instanceId, currentInstance)),
      )
      .leftJoin(
        entreprises,
        and(
          eq(entreprises.id, opportunites.entrepriseId),
          eq(entreprises.instanceId, currentInstance),
        ),
      )
      .where(
        and(
          eq(opportunites.instanceId, currentInstance),
          isNull(opportunites.clos),
          sql`${contacts.email} is not null and ${contacts.email} <> ''`,
          // Les affaires qui ont une tâche échue sont celles de taches_du_jour.
          sql`not exists (select 1 from taches t where t.instance_id = ${currentInstance}
            and t.fait_at is null and t.echeance < now()
            and (t.opportunite_id = "opportunites"."id"
              or (t.opportunite_id is null and t.contact_id = "opportunites"."contact_id")))`,
          sql`(
            (${classementAffaire} is not null
              and not exists (select 1 from rendez_vous r where ${rdvDeLAffaire}))
            or ${depuis} < now() - make_interval(days => ${seuil})
          )`,
        ),
      )
      .orderBy(sql`${depuis} asc`)
      .limit(input.limite);
    // Une affaire qui a un rendez-vous n'est plus au Radar : elle n'est là que par son inactivité.
    return rows.map(({ classement, aUnRdv, ...r }) => ({
      ...r,
      raison:
        aUnRdv || !classement
          ? 'sans_activite'
          : classement === 'repondu'
            ? 'radar_a_repondu'
            : 'radar_sans_reponse',
    }));
  },
});

registerTool({
  name: 'historique_contact',
  description:
    "Derniers échanges de messagerie avec un contact (extraits, ou corps complet si réglé ainsi). Exige la messagerie de l'instance.",
  input: z.object({ contactId: z.uuid(), executionId: execution }),
  scope: 'instance',
  handler: async (ctx, { contactId, executionId }) => {
    const c = await connexion(ctx, 'messagerie', executionId);
    const [contact] = await ctx.tx
      .select({ email: contacts.email })
      .from(contacts)
      .where(and(eq(contacts.instanceId, currentInstance), eq(contacts.id, contactId)));
    if (!contact?.email || c.fournisseur === 'fake') return [];
    return (await messagerie(ctx, c.fournisseur)).historique(contact.email, {
      mois: typeof c.reglages.historiqueMois === 'number' ? c.reglages.historiqueMois : 12,
      complet: c.reglages.contenu === 'complet',
    });
  },
});

// Proposer un créneau d'après un agenda trop ancien donnerait un rendez-vous déjà pris.
export async function prochainesHeuresPrises(ctx: ToolCtx, maintenant: Date) {
  const agenda = await agendaAJour(ctx.deps.db, ctx.instance, ctx.deps, { maintenant });
  if (agenda.etat === 'erreur') throw new Error(agenda.erreur);
  const vieux = await agendasPerimes(ctx.tx, maintenant);
  if (vieux.length > 0)
    throw new Error(
      `Pas de créneau proposé : l’OS n’a pas pu relire l’agenda ${vieux.map((n) => `« ${n} »`).join(', ')} depuis plus d’une heure. S’il n’existe plus, il se décoche dans Paramètres > Connexions.`,
    );
  return heuresPrises(ctx.tx, {
    du: maintenant,
    au: new Date(maintenant.getTime() + 45 * 864e5),
  });
}

// Créneaux libres selon les réglages de la routine quotidienne ; `mails` en demande pour plusieurs.
async function creneauxDeLaRoutine(ctx: ToolCtx, executionId?: string, mails = 1): Promise<Date[]> {
  const agenda = await connexion(ctx, 'agenda', executionId);
  const p = paramsOf('quotidienne', (await getRoutine(ctx.tx, 'quotidienne')).params);
  const maintenant = new Date();
  const occupe = agenda.fournisseur === 'fake' ? [] : await prochainesHeuresPrises(ctx, maintenant);
  return creneauxLibres(
    occupe,
    {
      nombre: p.creneaux * mails,
      delaiJours: p.delai,
      plages: PLAGES[p.plages] ?? [['09:30', '12:00']],
      tamponMin: typeof agenda.reglages.tamponMin === 'number' ? agenda.reglages.tamponMin : 15,
      jours: JOURS[p.jours] ?? 'ouvres',
      fuseau: FUSEAU,
    },
    maintenant,
  );
}

registerTool({
  name: 'creneaux_libres',
  description:
    "Créneaux libres à proposer dans un email, selon les réglages de la routine quotidienne (nombre, délai, plages). Exige l'agenda de l'instance.",
  input: z.object({ executionId: execution }),
  scope: 'instance',
  handler: async (ctx, { executionId }) =>
    (await creneauxDeLaRoutine(ctx, executionId)).map((d) => ({
      debut: d.toISOString(),
      libelle: d.toLocaleString('fr-FR', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: FUSEAU,
      }),
    })),
});

registerTool({
  name: 'proposer_brouillon',
  description:
    "Propose un brouillon d'email (HTML, sans signature) pour une tâche ou un contact, au plus un par adresse tant que le précédent n'est pas relu, et un par jour. Pour une personne de lot_relances, utiliser proposer_relance. Il attend la validation du pilote dans l'Inbox, puis devient un brouillon dans la boîte mail de l'instance : jamais d'envoi.",
  input: z.object({
    tacheId: z.uuid().optional(),
    contactId: z.uuid().optional(),
    objet: z.string().min(1).max(300),
    corps: z.string().min(1).max(50_000),
    controles: z.array(z.string().max(500)).max(20).optional(),
    executionId: execution,
  }),
  scope: 'instance',
  handler: async (ctx, input) => {
    await connexion(ctx, 'messagerie', input.executionId);
    let contactId = input.contactId ?? null;
    if (input.tacheId) {
      const [t] = await ctx.tx
        .select({ contactId: taches.contactId })
        .from(taches)
        .where(and(eq(taches.instanceId, currentInstance), eq(taches.id, input.tacheId)));
      contactId = contactId ?? t?.contactId ?? null;
    }
    const [contact] = contactId
      ? await ctx.tx
          .select({ email: contacts.email })
          .from(contacts)
          .where(and(eq(contacts.instanceId, currentInstance), eq(contacts.id, contactId)))
      : [];
    if (!contact?.email) throw new Error('Contact sans email : brouillon impossible');
    // One mail per person, whatever the number of tasks or runs: matching on the address (not the
    // contact id) also catches two records of the same person. One that still waits to be reread
    // blocks for as long as it waits; an applied one, for the day.
    const [dejaPropose] = await ctx.tx
      .select({ statut: propositions.statut })
      .from(propositions)
      .where(
        and(
          eq(propositions.instanceId, currentInstance),
          eq(propositions.type, 'email.brouillon'),
          or(
            eq(propositions.statut, 'proposee'),
            and(
              eq(propositions.statut, 'appliquee'),
              gte(propositions.createdAt, zoned(jourDe(new Date(), FUSEAU), '00:00', FUSEAU)),
            ),
          ),
          sql`lower(${propositions.contenu}->>'to') = lower(${contact.email})`,
        ),
      )
      .limit(1);
    if (dejaPropose) {
      throw new Error(
        `Un brouillon pour ${contact.email} ${dejaPropose.statut === 'proposee' ? 'attend déjà la relecture du pilote' : 'existe déjà aujourd’hui'} : ne pas en proposer un second, le signaler dans le rapport.`,
      );
    }
    return propose(
      ctx.tx,
      { instance: ctx.instance, realWrites: ctx.deps.realWrites, secretsDir: ctx.deps.secretsDir },
      {
        type: 'email.brouillon',
        auteur: ctx.acteur,
        contenu: {
          to: contact.email,
          objet: input.objet,
          corps: input.corps,
          contactId,
          tacheId: input.tacheId ?? null,
          origine: 'Routine Claude',
          controles: input.controles ?? null,
        },
      },
    );
  },
});

const choixDuLot = async (ctx: ToolCtx) => {
  const p = paramsOf('quotidienne', (await getRoutine(ctx.tx, 'quotidienne')).params);
  return { max: p.aRelire, retardMaxJours: p.retard, jour: jourDe(new Date(), FUSEAU) };
};

registerTool({
  name: 'lot_relances',
  description:
    "Les personnes à relancer par mail aujourd'hui, choisies par l'OS : une par adresse, les affaires avancées d'abord, avec leurs tâches et des créneaux libres déjà répartis (à reprendre tels quels). Pour chacune, une seule réponse : proposer_relance ou ne_pas_relancer. `enAttente` : relances que le pilote n'a pas encore relues ; `restantes` : personnes des prochains lots, à ne pas traiter.",
  input: z.object({ executionId: execution }),
  scope: 'instance',
  handler: async (ctx) => {
    const lot = await lotDeRelances(ctx.tx, await choixDuLot(ctx));
    let agenda: string | null = null;
    let libelles: string[] = [];
    if (lot.personnes.length > 0) {
      try {
        libelles = (await creneauxDeLaRoutine(ctx, undefined, lot.personnes.length)).map(
          libelleCreneau,
        );
      } catch (e) {
        agenda = e instanceof Error ? e.message : String(e);
      }
    }
    // Sur un agenda chargé, les créneaux reviennent d'une personne à l'autre plutôt que de manquer.
    const { creneaux } = paramsOf('quotidienne', (await getRoutine(ctx.tx, 'quotidienne')).params);
    const parMail = Math.min(creneaux, libelles.length);
    return {
      ...lot,
      personnes: lot.personnes.map((p, i) => ({
        ...p,
        creneaux: Array.from(
          { length: parMail },
          (_, j) => libelles[(i * parMail + j) % libelles.length],
        ),
      })),
      agenda,
    };
  },
});

registerTool({
  name: 'proposer_relance',
  description:
    "Le mail de relance d'une personne de lot_relances (HTML, sans signature), avec sa raison. Le pilote le relit et l'envoie depuis le Cockpit : jamais d'envoi ici.",
  input: z.object({
    contactId: z.uuid(),
    raison: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .describe('Pourquoi relancer maintenant, en une phrase, tirée des échanges'),
    objet: z.string().trim().min(1).max(300),
    corps: z.string().min(1).max(50_000),
    controles: z.array(z.string().max(500)).max(20).optional(),
    executionId: execution,
  }),
  scope: 'instance',
  handler: async (ctx, input) => {
    await connexion(ctx, 'messagerie', input.executionId);
    const personne = await personneDuLot(ctx.tx, input.contactId, await choixDuLot(ctx));
    const refus = refusCreneauPasse(input.corps, new Date());
    if (refus) throw new Error(refus);
    const seul = (await niveauAction(ctx.tx, 'brouillon')) === 'L3';
    return propose(
      ctx.tx,
      { instance: ctx.instance, realWrites: ctx.deps.realWrites, secretsDir: ctx.deps.secretsDir },
      {
        type: 'email.brouillon',
        auteur: ctx.acteur,
        // Une relance se relit toujours dans le Cockpit, même quand l'OS dépose seul les brouillons.
        ...(seul ? { niveau: 'L2' as const } : {}),
        contenu: {
          to: personne.email,
          objet: input.objet,
          corps: nettoyerCorps(input.corps),
          contactId: input.contactId,
          raison: input.raison,
          tacheIds: personne.taches.map((x) => x.id),
          origine: 'Routine Claude',
          controles: input.controles ?? null,
        },
      },
    );
  },
});

registerTool({
  name: 'ne_pas_relancer',
  description:
    "Déconseille de relancer une personne de lot_relances (elle a répondu, refusé, donné une date, ou un mail vient de partir), avec la raison et la suite : reporter ses tâches à une date, ou les clore. Rien ne change avant l'accord du pilote.",
  input: z.object({
    contactId: z.uuid(),
    raison: z.string().trim().min(1).max(300).describe('Ce que disent les échanges, en une phrase'),
    suite: relanceEcartee.shape.suite,
    executionId: execution,
  }),
  scope: 'instance',
  handler: async (ctx, { contactId, raison, suite }) => {
    if (suite.action === 'reporter' && suite.date <= jourDe(new Date(), FUSEAU))
      throw new Error('Reporter à une date à venir.');
    const personne = await personneDuLot(ctx.tx, contactId, await choixDuLot(ctx));
    if (suite.action === 'clore')
      for (const { id } of personne.taches)
        if (await refusCloture(ctx.tx, id))
          throw new Error(
            'Le CRM de cet espace est en lecture seule, l’OS ne peut pas clore : proposer un report, et dire dans la raison que la tâche est à clore dans le CRM.',
          );
    return propose(
      ctx.tx,
      { instance: ctx.instance, realWrites: ctx.deps.realWrites, secretsDir: ctx.deps.secretsDir },
      {
        type: 'relance.ecartee',
        auteur: ctx.acteur,
        // Le pilote décide toujours, même quand l'OS peut créer une tâche seul.
        niveau: 'L2',
        contenu: {
          contactId,
          to: personne.email,
          raison,
          suite,
          tacheIds: personne.taches.map((x) => x.id),
          origine: 'Routine Claude',
        },
      },
    );
  },
});

registerTool({
  name: 'proposer_tache',
  description:
    'Propose une tâche de suivi (email, appel ou tâche) ; elle attend la validation du pilote selon son niveau d’autonomie.',
  input: z.object({
    titre: z.string().min(1).max(300),
    detail: z.string().max(5000).optional(),
    canal: z.enum(['email', 'appel', 'tache']).default('tache'),
    echeance: z.iso.datetime({ offset: true }).optional(),
    contactId: z.uuid().optional(),
    opportuniteId: z.uuid().optional(),
    executionId: execution,
  }),
  scope: 'instance',
  // executionId is dropped by the task schema (unknown keys are stripped).
  handler: async (ctx, input) =>
    propose(
      ctx.tx,
      { instance: ctx.instance, realWrites: ctx.deps.realWrites, secretsDir: ctx.deps.secretsDir },
      { type: 'crm.tache', auteur: ctx.acteur, contenu: { ...input, origine: 'Routine Claude' } },
    ),
});

registerTool({
  name: 'proposer_rendez_vous',
  description:
    "Propose de créer un rendez-vous (titre, début, durée, lieu, contact) quand une réponse ou un mail accepte un créneau. Il attend la validation du pilote dans le Cockpit : tant qu'il n'a pas validé, rien n'est écrit dans l'OS ni dans l'agenda. La date est celle que le mail confirme, jamais une date devinée. Réponse `ignore` : Mails le propose déjà au pilote sur la conversation, il n'y a rien à faire.",
  input: z.object({
    titre: z.string().trim().min(1).max(300),
    debut: z.iso.datetime({ offset: true }).describe('Début, avec le fuseau horaire'),
    dureeMinutes: z.number().int().min(5).max(1440).default(60),
    lieu: z.string().trim().max(300).optional(),
    contactId: z.uuid().optional(),
    executionId: execution,
  }),
  scope: 'instance',
  handler: async (ctx, input) => {
    const debut = new Date(input.debut);
    if (await heureDejaProposee(ctx.tx, debut, input.contactId ?? null))
      return { statut: 'ignore' as const, raison: 'déjà proposé dans Mails, ou dans l’agenda' };
    return propose(
      ctx.tx,
      { instance: ctx.instance, realWrites: ctx.deps.realWrites, secretsDir: ctx.deps.secretsDir },
      {
        type: 'rdv.creer',
        auteur: ctx.acteur,
        contenu: {
          titre: input.titre,
          debut: debut.toISOString(),
          dureeMinutes: input.dureeMinutes,
          lieu: input.lieu ?? null,
          contactId: input.contactId ?? null,
          origine: 'Routine Claude',
        },
      },
    );
  },
});

registerTool({
  name: 'etape_routine',
  description: "Signale l'avancement d'une étape de la routine en cours (affiché au pilote).",
  input: z.object({
    executionId: z.uuid(),
    etape: z.string().min(1).max(300),
    statut: z.enum(['en_cours', 'fait', 'echec']),
  }),
  scope: 'instance',
  handler: async ({ tx }, { executionId, etape, statut }) => {
    const e = await noterEtape(tx, executionId, etape, statut);
    return { statut: e.statut, etapes: e.etapes };
  },
});

registerTool({
  name: 'rapport_routine',
  description:
    "Termine la routine en cours avec son rapport : ce qui est fait, ce qui attend le pilote, ce qui a échoué. `abouti` : false seulement si le travail principal n'a pas pu être fait (par exemple aucun message lu, faute de navigateur) ; true sinon, même avec des remarques.",
  input: z.object({
    executionId: z.uuid(),
    abouti: z.boolean().optional(),
    fait: z.array(z.string().max(500)).max(50),
    attente: z.array(z.string().max(500)).max(50),
    echec: z.array(z.string().max(500)).max(50),
  }),
  scope: 'instance',
  handler: async ({ tx, acteur }, { executionId, abouti, ...rapport }) => {
    const e = await terminerExecution(tx, executionId, rapport, acteur, abouti);
    return { statut: e.statut };
  },
});

const monActivite = (ctx: ToolCtx) => {
  if (!concerne('objectif', ctx.instance))
    throw new Error("L'objectif d'activité n'existe que dans Mon activité.");
  return ctx.instance;
};

registerTool({
  name: 'contexte_objectif',
  description:
    "Objectif d'activité de Mon activité (réglages et taux avec leur origine), mesures réelles de l'entonnoir et activité des 180 derniers jours, rythme nécessaire ou la raison qui l'empêche. Des chiffres seulement.",
  input: z.object({ executionId: execution }),
  scope: 'instance',
  handler: async (ctx) => contexteObjectif(ctx.tx, monActivite(ctx), new Date()),
});

registerTool({
  name: 'proposer_taux_entonnoir',
  description:
    "Enregistre les taux de passage estimés de l'entonnoir (contact → réponse → rendez-vous → proposition → signé) : quatre taux, un par étape de départ, entre 0 (exclu) et 1, chacun avec sa source. Un taux saisi par le pilote n'est jamais remplacé (renvoyé dans `ignores`).",
  input: z.object({
    taux: z
      .array(
        z.object({
          de: z.enum(ETAPES_TAUX),
          // 0 est refusé : le rythme divise par chaque taux (calculerRythme le rejette aussi).
          valeur: z.number().gt(0).max(1),
          source: z.string().trim().min(1).max(SOURCE_TAUX_MAX),
        }),
      )
      .length(ETAPES_TAUX.length)
      .refine((t) => new Set(t.map((x) => x.de)).size === t.length, 'Une étape en double'),
    executionId: execution,
  }),
  scope: 'instance',
  handler: async (ctx, { taux }) => proposerTauxEstimes(ctx.tx, monActivite(ctx), taux, ctx.acteur),
});
