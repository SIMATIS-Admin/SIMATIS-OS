import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { GoogleError } from '../connecteurs/google/oauth.js';
import { LienRdvInvalide } from '../conversion/liens-rdv.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { accesDe, agendaAJour, connexionAgenda, ouvrirSelon } from './acces.js';
import { DavError } from './dav.js';
import { departDuContact, departDuFil } from './depart.js';
import { lireEcran, lireFiche } from './ecran.js';
import { creerGestes } from './gestes.js';
import { repetitionDe } from './ical.js';
import { vueInvitation } from './invitations.js';
import { decrireInvites } from './invites.js';
import { listerAgendas } from './lecture.js';
import { PanneAgenda, raisonDe } from './panne.js';
import type { AgendaDeps, SurInstance } from './routes.js';
import type { Agenda, LigneEvenement } from './schema.js';
import { GesteImpossible, ModifieAilleurs, type SaisieEvenement } from './types.js';

type SlugParams = { Params: { slug: string }; Body: unknown; Querystring: unknown };
type IdParams = { Params: { slug: string; id: string }; Body: unknown };
type JetonParams = { Params: { slug: string; jeton: string }; Body: unknown };
type MessageParams = { Params: { slug: string; messageId: string }; Body: unknown };

const JOUR_MS = 86_400_000;
const periodeSchema = z.object({ du: z.iso.date(), au: z.iso.date() }).refine(({ du, au }) => {
  const jours = (Date.parse(au) - Date.parse(du)) / JOUR_MS;
  return jours >= 0 && jours <= 42;
});

const departSchema = z.union([
  z.object({ fil: z.uuid() }).strict(),
  z.object({ contact: z.uuid() }).strict(),
]);

// Une année absurde est une faute de frappe.
const plausible = (d: string) => d >= '2000-01-01' && d < '2100-01-01';
const instant = z.union([z.iso.datetime({ offset: true }), z.iso.date()]).refine(plausible);
const champs = {
  titre: z.string().trim().max(300),
  description: z.string().trim().max(8000).nullable(),
  lieu: z.string().trim().max(500).nullable(),
  debut: instant,
  fin: instant,
  journee: z.boolean(),
  repetition: z
    .object({
      rythme: z.enum(['semaine', 'quinzaine', 'mois']),
      jusquau: z.iso.date().refine(plausible).nullable(),
    })
    .strict()
    .nullable(),
  invites: z
    .array(
      z
        .object({
          adresse: z.string().trim().toLowerCase().pipe(z.email()),
          nom: z.string().trim().max(200).nullable(),
        })
        .strict(),
    )
    .max(100),
  rappelMin: z.number().int().min(0).max(40_320).nullable(),
  occupe: z.boolean(),
  lienVisio: z
    .url({ protocol: /^https$/ })
    .max(2000)
    .nullable(),
};
type Horaire = {
  debut?: string | undefined;
  fin?: string | undefined;
  journee?: boolean | undefined;
};
const horaireTenable = ({ debut, fin, journee }: Horaire) => {
  if (debut === undefined && fin === undefined && journee === undefined) return true;
  if (debut === undefined || fin === undefined || journee === undefined) return false;
  const enDates = [debut, fin].map((d) => d.length === 10);
  return enDates.every((d) => d === journee) && Date.parse(fin) > Date.parse(debut);
};
const FIN_AVANT = { error: 'La fin doit venir après le début.' };
const creerSchema = z
  .object({
    id: z.uuid(),
    agendaId: z.uuid().optional(),
    saisie: z.object(champs).strict().refine(horaireTenable, FIN_AVANT),
    liens: z
      .object({ contact: z.uuid(), entreprise: z.uuid(), affaire: z.uuid() })
      .partial()
      .strict()
      .optional(),
  })
  .strict();
const vu = {
  version: z.string().max(100),
  portee: z.enum(['une', 'tout']),
};
const modifierSchema = z
  .object({ ...vu, saisie: z.object(champs).partial().strict().refine(horaireTenable, FIN_AVANT) })
  .strict();
const supprimerSchema = z.object(vu).strict();
const convertirSchema = modifierSchema.omit({ portee: true });
const renvoyerSchema = supprimerSchema.omit({ portee: true });

const prevenirSchema = z
  .object({
    mail: z
      .object({
        objet: z.string().trim().min(1, 'Donnez un objet à ce mail.').max(300),
        texte: z
          .string()
          .trim()
          .min(1, 'Écrivez le message de ce mail.')
          .max(20_000, 'Ce message est trop long.'),
        signatureId: z.uuid().nullable().optional(),
        enReponseA: z.uuid().optional(),
      })
      .strict(),
  })
  .partial()
  .strict();

const invitesSchema = z.object({ adresses: z.array(z.string().max(320)).max(100) }).strict();
const repondreSchema = z.object({ reponse: z.enum(['oui', 'peut_etre', 'non']) }).strict();

const LIBELLES: Record<string, string> = {
  titre: 'Le titre est trop long.',
  description: 'La description est trop longue.',
  invites: 'Une adresse n’est pas valable.',
  lienVisio: 'Le lien de la visio doit commencer par https://.',
};
function refus(erreur: z.ZodError): string {
  const [i] = erreur.issues;
  if (i?.message === FIN_AVANT.error) return i.message;
  return LIBELLES[String(i?.path[1])] ?? 'Rendez-vous incomplet ou invalide.';
}

// Seulement les champs que l'écran a envoyés.
const donnes = (saisie: z.infer<typeof modifierSchema>['saisie']) =>
  Object.fromEntries(
    Object.entries(saisie).filter(([, v]) => v !== undefined),
  ) as Partial<SaisieEvenement>;

const connu = (id: string) => id.startsWith('os:') || z.uuid().safeParse(id).success;

export function registerEvenementsRoutes(
  app: FastifyInstance,
  deps: AgendaDeps,
  surInstance: SurInstance,
): void {
  const { db, realWrites = false, prenom = 'Marc', hote = 'SIMATIS' } = deps;
  const acces = accesDe(deps);
  const gestes = creerGestes({ db, realWrites, ...acces });

  const tenter = async (reply: FastifyReply, geste: () => Promise<unknown>) => {
    try {
      return await geste();
    } catch (erreur) {
      if (erreur instanceof ModifieAilleurs) return reply.code(409).send({ error: erreur.message });
      if (erreur instanceof GesteImpossible || erreur instanceof LienRdvInvalide)
        return reply.code(400).send({ error: erreur.message });
      if (
        erreur instanceof GoogleError ||
        erreur instanceof DavError ||
        erreur instanceof PanneAgenda
      )
        return reply.code(502).send({ error: raisonDe(erreur) });
      throw erreur;
    }
  };

  app.get<SlugParams>(
    '/api/i/:slug/agenda',
    surInstance<SlugParams>(async (i, request, reply) => {
      const lu = periodeSchema.safeParse(request.query);
      if (!lu.success) return reply.code(400).send({ error: 'Période invalide.' });
      const etat = await agendaAJour(db, i, acces);
      return withInstance(db, i.id, async (tx) => ({
        ...etat,
        agendas: await listerAgendas(tx),
        evenements: await lireEcran(tx, i, lu.data, prenom),
        questions: gestes.questions(i),
      }));
    }),
  );

  // Google ne donne la règle que sur la série : une lecture de plus, dont la fiche peut se passer.
  async function regleDe(i: Instance, agenda: Agenda | null, e: LigneEvenement | null) {
    if (agenda?.fournisseur !== 'google' || !e?.occurrence) return null;
    try {
      const c = await withInstance(db, i.id, connexionAgenda);
      const source = c && (await (acces.ouvrir ?? ouvrirSelon(acces))(i, c));
      return (await source?.regle?.(agenda.cle, e.cle)) ?? null;
    } catch {
      return null;
    }
  }
  app.get<IdParams>(
    '/api/i/:slug/agenda/evenements/:id',
    surInstance<IdParams>(async (i, request, reply) => {
      const { id } = request.params;
      const lue = connu(id) && (await withInstance(db, i.id, (tx) => lireFiche(tx, i, id, prenom)));
      if (!lue) return reply.code(404).send({ error: 'Ce rendez-vous n’est plus dans l’agenda.' });
      const { fiche, agenda, ligne } = lue;
      const repetition = fiche.repetition ?? repetitionDe(await regleDe(i, agenda, ligne));
      return { ...fiche, repetition };
    }),
  );
  app.post<SlugParams>(
    '/api/i/:slug/agenda/evenements',
    surInstance<SlugParams>((i, request, reply) => {
      const lu = creerSchema.safeParse(request.body);
      if (!lu.success) return reply.code(400).send({ error: refus(lu.error) });
      return tenter(reply, async () => reply.code(201).send(await gestes.creer(i, lu.data)));
    }),
  );
  app.patch<IdParams>(
    '/api/i/:slug/agenda/evenements/:id',
    surInstance<IdParams>((i, request, reply) => {
      const lu = modifierSchema.safeParse(request.body);
      if (!connu(request.params.id))
        return reply.code(404).send({ error: 'Ce rendez-vous n’est plus dans l’agenda.' });
      if (!lu.success) return reply.code(400).send({ error: refus(lu.error) });
      const { saisie, ...reste } = lu.data;
      return tenter(reply, () =>
        gestes.modifier(i, request.params.id, {
          ...reste,
          saisie: donnes(saisie),
        }),
      );
    }),
  );
  app.delete<IdParams>(
    '/api/i/:slug/agenda/evenements/:id',
    surInstance<IdParams>((i, request, reply) => {
      const lu = supprimerSchema.safeParse(request.body);
      if (!connu(request.params.id))
        return reply.code(404).send({ error: 'Ce rendez-vous n’est plus dans l’agenda.' });
      if (!lu.success) return reply.code(400).send({ error: 'Suppression incomplète.' });
      return tenter(reply, () => gestes.supprimer(i, request.params.id, lu.data));
    }),
  );
  // Un ancien rendez-vous de Google passe dans l'agenda de l'OS, avec toute sa série.
  app.post<IdParams>(
    '/api/i/:slug/agenda/evenements/:id/convertir',
    surInstance<IdParams>((i, request, reply) => {
      const lu = convertirSchema.safeParse(request.body);
      if (!z.uuid().safeParse(request.params.id).success)
        return reply.code(404).send({ error: 'Ce rendez-vous n’est plus dans l’agenda.' });
      if (!lu.success) return reply.code(400).send({ error: refus(lu.error) });
      const { version, saisie } = lu.data;
      return tenter(reply, () =>
        gestes.convertir(i, request.params.id, { version, saisie: donnes(saisie) }),
      );
    }),
  );
  app.post<IdParams>(
    '/api/i/:slug/agenda/evenements/:id/renvoyer',
    surInstance<IdParams>((i, request, reply) => {
      const lu = renvoyerSchema.safeParse(request.body);
      if (!z.uuid().safeParse(request.params.id).success)
        return reply.code(404).send({ error: 'Ce rendez-vous n’est plus dans l’agenda.' });
      if (!lu.success) return reply.code(400).send({ error: 'Demande incomplète.' });
      return tenter(reply, () => gestes.renvoyer(i, request.params.id, lu.data));
    }),
  );
  app.post<JetonParams>(
    '/api/i/:slug/agenda/gestes/:jeton/annuler',
    surInstance<JetonParams>((i, request, reply) =>
      tenter(reply, async () => {
        await gestes.annuler(i, request.params.jeton);
        return { ok: true };
      }),
    ),
  );
  app.post<JetonParams>(
    '/api/i/:slug/agenda/gestes/:jeton/prevenir',
    surInstance<JetonParams>((i, request, reply) => {
      const lu = prevenirSchema.safeParse(request.body ?? {});
      if (!lu.success) {
        const [faute] = lu.error.issues;
        const dit = faute?.code === 'too_small' || faute?.path[1] === 'texte';
        return reply.code(400).send({ error: dit ? faute.message : 'Mail incomplet ou invalide.' });
      }
      return tenter(reply, async () => {
        const { id, envoyerLe } = await gestes.prevenir(i, request.params.jeton, lu.data.mail);
        return { id, envoyerLe };
      });
    }),
  );
  app.post<JetonParams>(
    '/api/i/:slug/agenda/gestes/:jeton/sans-prevenir',
    surInstance<JetonParams>((i, request, reply) =>
      tenter(reply, async () => {
        await gestes.sansPrevenir(i, request.params.jeton);
        return { ok: true };
      }),
    ),
  );

  app.post<SlugParams>(
    '/api/i/:slug/agenda/invites',
    surInstance<SlugParams>(async (i, request, reply) => {
      const lu = invitesSchema.safeParse(request.body);
      if (!lu.success) return reply.code(400).send({ error: 'Adresses invalides.' });
      return withInstance(db, i.id, async (tx) => ({
        hote,
        ...(await decrireInvites(tx, lu.data.adresses)),
      }));
    }),
  );
  // Inviter depuis une conversation ou une fiche.
  app.get<SlugParams>(
    '/api/i/:slug/agenda/depart',
    surInstance<SlugParams>(async (i, request, reply) => {
      const lu = departSchema.safeParse(request.query);
      if (!lu.success) return reply.code(400).send({ error: 'Départ inconnu.' });
      const q = lu.data;
      const depart = await withInstance(db, i.id, (tx) =>
        'fil' in q ? departDuFil(tx, q.fil, new Date()) : departDuContact(tx, q.contact),
      );
      if (depart) return depart;
      const quoi = 'fil' in q ? 'Cette conversation' : 'Cette fiche';
      return reply.code(404).send({ error: `${quoi} n’existe plus.` });
    }),
  );
  // L'invitation d'un mail reçu.
  app.get<MessageParams>(
    '/api/i/:slug/agenda/invitations/:messageId',
    surInstance<MessageParams>(async (i, request, reply) => {
      const { messageId } = request.params;
      if (!z.uuid().safeParse(messageId).success)
        return reply.code(404).send({ error: 'Ce mail n’existe plus.' });
      return withInstance(db, i.id, async (tx) => ({
        invitation: await vueInvitation(tx, messageId, new Date()),
      }));
    }),
  );
  app.post<MessageParams>(
    '/api/i/:slug/agenda/invitations/:messageId',
    surInstance<MessageParams>((i, request, reply) => {
      const { messageId } = request.params;
      if (!z.uuid().safeParse(messageId).success)
        return reply.code(404).send({ error: 'Ce mail n’existe plus.' });
      const lu = repondreSchema.safeParse(request.body);
      if (!lu.success) return reply.code(400).send({ error: 'Réponse incomplète ou invalide.' });
      return tenter(reply, async () => {
        const { jeton, dansLOs, mail } = await gestes.repondre(i, messageId, lu.data.reponse);
        return { jeton, envoyerLe: mail.envoyerLe, dansLOs };
      });
    }),
  );
}
