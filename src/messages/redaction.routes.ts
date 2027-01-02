import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database, Tx } from '../db.js';
import { withInstance } from '../db/context.js';
import { getInstanceBySlug, perimetre } from '../instances/service.js';
import { signatureExiste } from '../prospection/signatures.js';
import { chercherPersonnes } from './personnes.js';
import {
  ajouterPiece,
  annulerEnvoi,
  creerRedaction,
  demanderEnvoi,
  deplacerRedaction,
  lireRedaction,
  listerRedactions,
  MAX_PIECES,
  modifierRedaction,
  retirerPiece,
  retirerSiVide,
  supprimerRedaction,
  trancher,
  type Ecran,
} from './redaction.js';
import { MODES } from './schema.js';

const gens = z
  .array(z.object({ nom: z.string().max(200).nullable(), adresse: z.string().trim().max(320) }))
  .max(100);
const TEXTE = 2_000_000;
const retouche = z.object({
  a: gens.optional(),
  cc: gens.optional(),
  cci: gens.optional(),
  objet: z.string().max(998).optional(),
  corps: z.string().max(TEXTE).optional(),
  citation: z.string().max(TEXTE).optional(),
  signature: z.uuid().nullable().optional(),
});
const creation = z
  .object({ mode: z.enum(MODES), messageId: z.uuid().optional() })
  .refine((d) => d.mode === 'nouveau' || d.messageId);
const passage = z
  .object({ de: z.string().max(100), vers: z.string().max(100) })
  .refine((d) => d.de !== d.vers);
const envoi = z.object({ le: z.iso.datetime().optional(), malgre: z.boolean().optional() });

const REFUS = {
  fermee: [409, 'Ce mail est en train de partir, ou déjà parti.'],
  partie: [409, 'Trop tard : ce mail est déjà parti.'],
  trop_lourd: [413, 'Les pièces jointes dépassent 20 Mo. Envoyez plutôt un lien.'],
  signature: [400, 'Cette signature n’existe plus.'],
  ailleurs: [409, 'Ce mail a été modifié sur un autre écran.'],
  liee: [409, 'Ce mail reprend un mail reçu : il part de la boîte qui l’a reçu.'],
  invitation: [409, 'Cette invitation part de la boîte dont l’agenda a le rendez-vous.'],
  sans_boite: [409, 'Cet espace n’a pas de boîte copiée dans l’OS.'],
} as const;

function ecranDe({ headers }: FastifyRequest): { ecran?: Ecran } {
  const [id, vu] = [headers['x-ecran'], headers['x-vu']];
  if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id)) return {};
  return { ecran: { id, vu: typeof vu === 'string' ? vu : null } };
}

export function registerRedactionRoutes(app: FastifyInstance, { db }: { db: Database }): void {
  type Slug = { slug: string };
  type Route = {
    Params: Slug & { id?: string; piece?: string };
    Querystring: Record<string, string | undefined>;
  };
  type Demande = FastifyRequest<Route>;
  const surInstance =
    (faire: (tx: Tx, request: Demande, reply: FastifyReply) => Promise<unknown>) =>
    async (request: Demande, reply: FastifyReply) => {
      const instance = await getInstanceBySlug(db, request.params.slug);
      if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
      reply.header('cache-control', 'no-store');
      return withInstance(db, instance.id, (tx) => faire(tx, request, reply));
    };
  // `null` : rien à cet identifiant dans cet espace. Un mot : pourquoi c'est refusé.
  const rendre = (reply: FastifyReply, rendu: object | keyof typeof REFUS | null) => {
    if (rendu === null) return reply.code(404).send({ error: 'Ce mail n’existe plus.' });
    if (typeof rendu !== 'string') return rendu;
    const [code, error] = REFUS[rendu];
    return reply.code(code).send({ error, ...(rendu === 'ailleurs' ? { ailleurs: true } : {}) });
  };
  const surRedaction = (
    faire: (o: {
      tx: Tx;
      id: string;
      request: Demande;
      reply: FastifyReply;
    }) => Promise<object | keyof typeof REFUS | null>,
  ) =>
    surInstance(async (tx, request, reply) => {
      const id = z.uuid().safeParse(request.params.id);
      return rendre(reply, id.success ? await faire({ tx, id: id.data, request, reply }) : null);
    });
  const invalide = (reply: FastifyReply) => reply.code(400).send({ error: 'Demande invalide' });
  const base = '/api/i/:slug/mails/redactions';

  app.get<Route>(
    base,
    surInstance((tx) => listerRedactions(tx)),
  );
  app.post<Route>(
    base,
    surInstance(async (tx, request, reply) => {
      const demande = creation.safeParse(request.body);
      if (!demande.success) return invalide(reply);
      const { mode, messageId } = demande.data;
      const r = await creerRedaction(tx, {
        mode,
        ...(messageId ? { messageId } : {}),
        ...ecranDe(request),
      });
      return r
        ? reply.code(201).send(r)
        : reply.code(404).send({ error: 'Ce mail n’est plus dans votre boîte.' });
    }),
  );
  app.get<Route>(
    `${base}/:id`,
    surRedaction(({ tx, id }) => lireRedaction(tx, id)),
  );
  app.patch<Route>(
    `${base}/:id`,
    { bodyLimit: 2 * TEXTE + 100_000 },
    surRedaction(async ({ tx, id, request, reply }) => {
      const demande = retouche.safeParse(request.body);
      if (!demande.success) return invalide(reply);
      const { signature } = demande.data;
      if (signature && !(await signatureExiste(tx, signature))) return 'signature';
      const valeurs = Object.fromEntries(
        Object.entries(demande.data).filter(([, valeur]) => valeur !== undefined),
      );
      return modifierRedaction(tx, id, valeurs, ecranDe(request).ecran);
    }),
  );
  app.delete<Route>(
    `${base}/:id`,
    surRedaction(async ({ tx, id, request, reply }) => {
      const retirer = request.query.vide ? retirerSiVide : supprimerRedaction;
      const fait = await retirer(tx, id);
      if (fait === 'ailleurs') return fait;
      if (fait) return reply.code(204).send();
      return (await lireRedaction(tx, id)) ? 'fermee' : null;
    }),
  );

  // D'une boîte à une autre, parmi celles que l'espace affiché montre.
  app.post<Route>(`${base}/:id/boite`, async (request, reply) => {
    const instance = await getInstanceBySlug(db, request.params.slug);
    if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
    const id = z.uuid().safeParse(request.params.id);
    const demande = passage.safeParse(request.body);
    if (!id.success || !demande.success) return invalide(reply);
    const espaces = await perimetre(db, instance);
    const [de, vers] = [demande.data.de, demande.data.vers].map((slug) =>
      espaces.find((i) => i.slug === slug),
    );
    if (!de || !vers) return reply.code(404).send({ error: 'Cette boîte ne se lit pas d’ici.' });
    reply.header('cache-control', 'no-store');
    return rendre(
      reply,
      await deplacerRedaction(db, { de, vers }, id.data, ecranDe(request).ecran),
    );
  });
  app.post<Route>(
    `${base}/:id/envoi`,
    surRedaction(async ({ tx, id, request, reply }) => {
      const demande = envoi.safeParse(request.body ?? {});
      if (!demande.success) return invalide(reply);
      const { le, malgre } = demande.data;
      const r = await demanderEnvoi(tx, id, {
        ...(le ? { le: new Date(le) } : {}),
        ...(malgre ? { malgre } : {}),
        ...ecranDe(request),
      });
      if (r === null || typeof r === 'string') return r;
      if ('refus' in r) return reply.code(409).send({ error: r.refus });
      if ('aConfirmer' in r)
        return reply.code(409).send({ error: r.aConfirmer.join(' '), aConfirmer: r.aConfirmer });
      return r;
    }),
  );
  app.delete<Route>(
    `${base}/:id/envoi`,
    surRedaction(({ tx, id }) => annulerEnvoi(tx, id)),
  );
  app.post<Route>(
    `${base}/:id/parti`,
    surRedaction(async ({ tx, id, request, reply }) => {
      const demande = z.object({ parti: z.boolean() }).safeParse(request.body);
      return demande.success ? trancher(tx, id, demande.data.parti) : invalide(reply);
    }),
  );

  // La pièce arrive telle quelle : dans un espace à part, pour que ce format ne vaille qu'ici.
  void app.register((pieces, _options, pret) => {
    const limite = MAX_PIECES + 1024;
    pieces.addContentTypeParser(
      'application/octet-stream',
      { parseAs: 'buffer', bodyLimit: limite },
      (_request, corps, done) => done(null, corps),
    );
    pieces.post<Route>(
      `${base}/:id/pieces`,
      { bodyLimit: limite },
      surRedaction(async ({ tx, id, request, reply }) => {
        const nom = z.string().trim().min(1).max(200).safeParse(request.query.nom);
        const contenu = request.body;
        if (!nom.success || !Buffer.isBuffer(contenu) || contenu.length === 0)
          return invalide(reply);
        const type = String(request.headers['x-type'] ?? '');
        return ajouterPiece(
          tx,
          id,
          {
            nom: nom.data,
            type: /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : 'application/octet-stream',
            contenu,
          },
          ecranDe(request).ecran,
        );
      }),
    );
    pret();
  });
  app.delete<Route>(
    `${base}/:id/pieces/:piece`,
    surRedaction(async ({ tx, id, request }) => {
      const piece = z.uuid().safeParse(request.params.piece);
      return piece.success ? retirerPiece(tx, id, piece.data, ecranDe(request).ecran) : null;
    }),
  );

  app.get<Route>(
    '/api/i/:slug/mails/personnes',
    surInstance((tx, request) => chercherPersonnes(tx, request.query.q ?? '')),
  );
}
