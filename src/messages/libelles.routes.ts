import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database, Tx } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { getInstanceBySlug } from '../instances/service.js';
import { logEvent } from '../journal/service.js';
import { normaliser } from './copie.js';
import { proposerFiltres } from './filtres-proposes.js';
import {
  classerDejaRecus,
  concernees,
  creerFiltre,
  listerFiltres,
  supprimerFiltre,
} from './filtres.js';
import { creerLibelle, modifierLibelle, NomRefuse, supprimerLibelle } from './libelles.js';
import type { Lots } from './lots.js';
import { boiteDe } from './passage.js';
import { PAS_CHEZ_GMAIL } from './reporter.js';

const nom = z.string().max(500);
const fond = z
  .string()
  .regex(/^#[\da-f]{6}$/i)
  .nullable();
const entrepriseId = z.uuid().nullable();
const creationSchema = z.object({
  nom,
  fond: fond.default(null),
  entrepriseId: entrepriseId.optional(),
});
const retoucheSchema = z
  .object({ nom, fond, entrepriseId })
  .partial()
  .refine((d) => Object.values(d).some((v) => v !== undefined));

const texte = (max: number) =>
  z
    .string()
    .max(max)
    .nullable()
    .transform((s) => s?.trim() || null);
// Une adresse entière, ou « @ » et une société.
const critere = z.object({
  de: texte(320)
    .transform((s) => s?.toLowerCase() ?? null)
    .refine((s) => s === null || /^[^\s@]*@[^\s@]+\.[^\s@.]+$/.test(s)),
  objet: texte(200).refine((s) => s === null || normaliser(s) !== ''),
});
const precis = (c: { de: string | null; objet: string | null }) =>
  c.de !== null || c.objet !== null;
const filtreSchema = critere
  .extend({
    libelleId: z.uuid().nullable(),
    horsBoite: z.boolean(),
    dejaRecus: z.boolean().default(false),
  })
  .refine(precis)
  .refine((f) => f.libelleId !== null || f.horsBoite);

export function registerLibellesRoutes(
  app: FastifyInstance,
  { db, lots }: { db: Database; lots: Lots },
): void {
  type Slug = { Params: { slug: string } };
  type Element = { Params: { slug: string; id: string } };
  type Demande = { instance: Instance; body: unknown; reply: FastifyReply };
  const surInstance =
    (faire: (d: Demande) => unknown) =>
    async (request: FastifyRequest<Slug>, reply: FastifyReply) => {
      const instance = await getInstanceBySlug(db, request.params.slug);
      if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
      reply.header('cache-control', 'no-store');
      return faire({ instance, body: request.body, reply });
    };
  const surElement =
    (absent: string, faire: (d: Demande & { id: string }) => Promise<unknown>) =>
    async (request: FastifyRequest<Element>, reply: FastifyReply) => {
      const instance = await getInstanceBySlug(db, request.params.slug);
      if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
      const id = z.uuid().safeParse(request.params.id);
      const rendu = id.success
        ? await faire({ instance, id: id.data, body: request.body, reply })
        : null;
      return rendu ?? reply.code(404).send({ error: absent });
    };
  // Chez Gmail, les libellés sont ceux de Gmail : la copie déferait ce que l'OS y change.
  const classer = async <T>(
    { instance, reply }: Demande,
    faire: (tx: Tx) => Promise<T>,
  ): Promise<{ fait: T } | { refus: FastifyReply }> => {
    try {
      const rendu = await withInstance(db, instance.id, async (tx) =>
        (await boiteDe(tx))?.fournisseur === 'gmail' ? 'gmail' : { fait: await faire(tx) },
      );
      return rendu === 'gmail' ? { refus: reply.code(409).send({ error: PAS_CHEZ_GMAIL }) } : rendu;
    } catch (erreur) {
      if (!(erreur instanceof NomRefuse)) throw erreur;
      return { refus: reply.code(409).send({ error: erreur.message }) };
    }
  };
  // Ni nom ni adresse au journal : ils disent avec qui le pilote échange.
  const noter = (tx: Tx, action: string) =>
    logEvent(tx, { acteur: 'pilote', action: `Mails : ${action}` });

  app.post<Slug>(
    '/api/i/:slug/mails/libelles',
    surInstance(async (d) => {
      const demande = creationSchema.safeParse(d.body);
      if (!demande.success) return d.reply.code(400).send({ error: 'Demande invalide' });
      const r = await classer(d, async (tx) => {
        const cree = await creerLibelle(tx, demande.data);
        await noter(tx, 'un libellé créé');
        return cree;
      });
      return 'refus' in r ? r.refus : d.reply.code(201).send(r.fait);
    }),
  );

  app.patch<Element>(
    '/api/i/:slug/mails/libelles/:id',
    surElement('Libellé ou entreprise introuvable', async (d) => {
      const demande = retoucheSchema.safeParse(d.body);
      if (!demande.success) return d.reply.code(400).send({ error: 'Demande invalide' });
      const { nom: autreNom, fond: autreFond, ...lien } = demande.data;
      const faire = (tx: Tx) => modifierLibelle(tx, d.id, demande.data);
      const r =
        autreNom === undefined && autreFond === undefined && 'entrepriseId' in lien
          ? { fait: await withInstance(db, d.instance.id, faire) }
          : await classer(d, faire);
      if ('refus' in r) return r.refus;
      return r.fait ? d.reply.code(204).send() : null;
    }),
  );

  app.delete<Element>(
    '/api/i/:slug/mails/libelles/:id',
    surElement('Libellé introuvable', async (d) => {
      const r = await classer(d, async (tx) => {
        const fait = await supprimerLibelle(tx, d.id);
        if (fait) await noter(tx, 'un libellé supprimé');
        return fait;
      });
      if ('refus' in r) return r.refus;
      return r.fait ? d.reply.code(204).send() : null;
    }),
  );

  app.get<Slug>(
    '/api/i/:slug/mails/filtres',
    surInstance(({ instance }) => withInstance(db, instance.id, listerFiltres)),
  );

  app.get<Slug>(
    '/api/i/:slug/mails/filtres/proposes',
    surInstance(({ instance }) => withInstance(db, instance.id, (tx) => proposerFiltres(tx))),
  );

  app.post<Slug>(
    '/api/i/:slug/mails/filtres/essai',
    surInstance(async ({ instance, body, reply }) => {
      const demande = critere.refine(precis).safeParse(body);
      if (!demande.success) return reply.code(400).send({ error: 'Demande invalide' });
      return {
        conversations: await withInstance(db, instance.id, (tx) => concernees(tx, demande.data)),
      };
    }),
  );

  app.post<Slug>(
    '/api/i/:slug/mails/filtres',
    surInstance(async (d) => {
      const demande = filtreSchema.safeParse(d.body);
      if (!demande.success)
        return d.reply.code(400).send({
          error: 'Donnez une adresse complète ou un mot de l’objet, et dites quoi faire du mail.',
        });
      const { dejaRecus, ...filtre } = demande.data;
      const r = await classer(d, async (tx) => {
        const cree = await creerFiltre(tx, filtre);
        if (!cree) return null;
        await noter(tx, 'un filtre créé');
        const rien = { avant: { messages: [], conversations: [] }, conversations: 0 };
        return {
          ...cree,
          ...(dejaRecus ? await classerDejaRecus(tx, cree.id, new Date()) : rien),
        };
      });
      if ('refus' in r) return r.refus;
      if (!r.fait) return d.reply.code(404).send({ error: 'Libellé introuvable' });
      const { id, avant, conversations } = r.fait;
      return d.reply
        .code(201)
        .send({ id, lot: lots.garder(d.instance.id, { avant, filtre: id }), faits: conversations });
    }),
  );

  app.delete<Element>(
    '/api/i/:slug/mails/filtres/:id',
    surElement('Filtre introuvable', async ({ instance, id, reply }) =>
      (await withInstance(db, instance.id, (tx) => supprimerFiltre(tx, id)))
        ? reply.code(204).send()
        : null,
    ),
  );
}
