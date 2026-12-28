import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { FetchLike } from '../connecteurs/google/oauth.js';
import { connexions } from '../connexions/schema.js';
import type { Database, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { getInstanceBySlug } from '../instances/service.js';
import { loadInstanceSecrets } from '../secrets.js';
import { choisirContact } from './fiche.js';
import { sourceGmail } from './gmail.js';
import { sourceInfomaniak } from './infomaniak/source.js';
import {
  colonne,
  conversation,
  imagesIntegrees,
  pageMails,
  pieceADonner,
  relierLibelle,
  sansReponse,
  type VueMails,
} from './lecture.js';
import {
  AutreBoite,
  boiteDe,
  creerBoite,
  effacerBoite,
  passer,
  PasEncorePartis,
} from './passage.js';
import { classementDe, type Classement } from './reporter.js';
import { mailMessages } from './schema.js';
import { SourceIndisponible, type SourceMail } from './types.js';

export type OuvrirBoite = (instance: Instance) => Promise<SourceMail>;
export type MessagesDeps = { db: Database; ouvrir: OuvrirBoite; realWrites: boolean };

export type EtatBoite =
  // Pas l'espace de Marc, ou aucune boîte branchée.
  | { etat: 'indisponible'; raison: 'espace' | 'connexion' }
  // null : le fournisseur ne répond pas pour dire l'adresse.
  | { etat: 'a_copier'; adresse: string | null }
  | {
      etat: 'copie' | 'a_jour';
      adresse: string;
      copies: number;
      // Mails mis de côté, réessayés toutes les heures.
      nonCopies: number;
      total: number;
      releveLe: string | null;
      erreur: string | null;
      aReconnecter: boolean;
      classement: Classement;
    };

async function messagerieBranchee(tx: Tx): Promise<SourceMail['fournisseur'] | null> {
  const [c] = await tx
    .select({ fournisseur: connexions.fournisseur, etat: connexions.etat })
    .from(connexions)
    .where(and(eq(connexions.instanceId, currentInstance), eq(connexions.kind, 'messagerie')));
  if (!c || c.etat === 'non_configuree') return null;
  return c.fournisseur === 'gmail' || c.fournisseur === 'infomaniak' ? c.fournisseur : null;
}

// Une source neuve à chaque appel : Marc peut s'être reconnecté entre-temps.
export const ouvrirBoite =
  (db: Database, secretsDir: string, googleFetch?: FetchLike): OuvrirBoite =>
  async (instance) => {
    const fournisseur = await withInstance(db, instance.id, messagerieBranchee);
    if (!fournisseur) throw new SourceIndisponible('Aucune boîte mail n’est branchée.', true);
    const ctx = { instance, secrets: await loadInstanceSecrets(secretsDir, instance.slug) };
    return fournisseur === 'infomaniak'
      ? sourceInfomaniak(ctx, db)
      : sourceGmail(ctx, googleFetch ? { fetch: googleFetch } : {});
  };

export async function etatBoite(deps: MessagesDeps, instance: Instance): Promise<EtatBoite> {
  if (instance.type !== 'propre') return { etat: 'indisponible', raison: 'espace' };
  const copie = await withInstance(deps.db, instance.id, async (tx) => {
    const boite = await boiteDe(tx);
    if (!boite) return null;
    const [compte] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(mailMessages)
      .where(and(eq(mailMessages.instanceId, currentInstance), eq(mailMessages.boiteId, boite.id)));
    return {
      boite,
      copies: compte?.n ?? 0,
      branchee: (await messagerieBranchee(tx)) !== null,
      classement: await classementDe(tx, instance, boite, deps.realWrites),
    };
  });
  if (copie) {
    const { boite, copies, branchee, classement } = copie;
    return {
      etat: boite.copieFinieAt ? 'a_jour' : 'copie',
      adresse: boite.adresse,
      copies,
      nonCopies: boite.misDeCote.length,
      total: boite.total,
      releveLe: boite.releveAt?.toISOString() ?? null,
      erreur: boite.erreur,
      aReconnecter: boite.aReconnecter || !branchee,
      classement,
    };
  }
  try {
    const { adresse } = await (await deps.ouvrir(instance)).profil();
    return { etat: 'a_copier', adresse };
  } catch (erreur) {
    if (!(erreur instanceof SourceIndisponible)) throw erreur;
    return erreur.aReconnecter
      ? { etat: 'indisponible', raison: 'connexion' }
      : { etat: 'a_copier', adresse: null };
  }
}

const VUES = ['boite', 'suivis', 'attente', 'envoyes', 'brouillons', 'tous', 'spam', 'corbeille'];
const pageSchema = z.object({
  vue: z
    .custom<VueMails>(
      (v) =>
        typeof v === 'string' &&
        (VUES.includes(v) || (v.startsWith('l:') && z.uuid().safeParse(v.slice(2)).success)),
    )
    .default('boite'),
  filtre: z.enum(['tous', 'nonlus', 'pj']).default('tous'),
  q: z.string().max(200).optional(),
  suite: z.string().max(200).optional(),
});

// Le nom vient de l'expéditeur : sans retour à la ligne, guillemet ni barre, et une version sans
// accents pour les navigateurs qui ne lisent pas l'autre.
function telechargement(nom: string): string {
  // eslint-disable-next-line no-control-regex
  const sur = nom.replace(/[\u0000-\u001f\u007f"\\/]/g, '').trim() || 'piece-jointe';
  const simple = sur
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\x20-\x7e]/g, '_');
  const encode = encodeURIComponent(sur).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${simple}"; filename*=UTF-8''${encode}`;
}

export function registerMessagesRoutes(app: FastifyInstance, deps: MessagesDeps): void {
  const { db, ouvrir } = deps;
  type Slug = { Params: { slug: string } };
  type Element = { Params: { slug: string; id: string } };
  const surInstance =
    <R extends Slug = Slug>(
      faire: (instance: Instance, reply: FastifyReply, request: FastifyRequest<R>) => unknown,
    ) =>
    async (request: FastifyRequest<R>, reply: FastifyReply) => {
      const instance = await getInstanceBySlug(db, (request.params as Slug['Params']).slug);
      if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
      reply.header('cache-control', 'no-store');
      return faire(instance, reply, request);
    };
  // Un élément d'une autre instance, ou un identifiant qui n'en est pas un : même réponse.
  const surElement = (
    faire: (o: {
      instance: Instance;
      id: string;
      body: unknown;
      reply: FastifyReply;
    }) => Promise<unknown>,
  ) =>
    surInstance<Element>(async (instance, reply, request) => {
      const id = z.uuid().safeParse(request.params.id);
      const rendu = id.success
        ? await faire({ instance, id: id.data, body: request.body, reply })
        : null;
      return rendu ?? reply.code(404).send({ error: 'Ce mail n’est plus dans votre boîte.' });
    });
  const refus = (reply: FastifyReply, erreur: unknown) => {
    if (erreur instanceof AutreBoite || erreur instanceof PasEncorePartis)
      return reply.code(409).send({ error: erreur.message });
    if (!(erreur instanceof SourceIndisponible)) throw erreur;
    return reply.code(erreur.aReconnecter ? 409 : 502).send({ error: erreur.message });
  };

  app.get<Slug & { Querystring: Record<string, string> }>(
    '/api/i/:slug/mails',
    surInstance((instance, reply, request) => {
      const demande = pageSchema.safeParse(request.query);
      if (!demande.success) return reply.code(400).send({ error: 'Demande invalide' });
      return withInstance(db, instance.id, (tx) => pageMails(tx, demande.data));
    }),
  );

  app.get<Slug>(
    '/api/i/:slug/mails/colonne',
    surInstance((instance) => withInstance(db, instance.id, (tx) => colonne(tx))),
  );

  app.get<Element>(
    '/api/i/:slug/mails/conversations/:id',
    surElement(({ instance, id }) => withInstance(db, instance.id, (tx) => conversation(tx, id))),
  );

  app.post<Element>(
    '/api/i/:slug/mails/conversations/:id/sans-reponse',
    surElement(async ({ instance, id, body, reply }) => {
      const demande = z.object({ vuJusqua: z.iso.datetime().nullable() }).safeParse(body);
      if (!demande.success) return reply.code(400).send({ error: 'Demande invalide' });
      const fait = await withInstance(db, instance.id, (tx) =>
        sansReponse(tx, id, demande.data.vuJusqua ? new Date(demande.data.vuJusqua) : null),
      );
      return fait ? reply.code(204).send() : null;
    }),
  );

  app.put<Element>(
    '/api/i/:slug/mails/conversations/:id/contact',
    surElement(async ({ instance, id, body, reply }) => {
      const demande = z.object({ contactId: z.uuid().nullable() }).safeParse(body);
      if (!demande.success) return reply.code(400).send({ error: 'Demande invalide' });
      const fait = await withInstance(db, instance.id, (tx) =>
        choisirContact(tx, id, demande.data.contactId),
      );
      return fait
        ? reply.code(204).send()
        : reply.code(404).send({ error: 'Conversation ou contact introuvable' });
    }),
  );

  app.put<Element>(
    '/api/i/:slug/mails/libelles/:id',
    surElement(async ({ instance, id, body, reply }) => {
      const demande = z.object({ entrepriseId: z.uuid().nullable() }).safeParse(body);
      if (!demande.success) return reply.code(400).send({ error: 'Demande invalide' });
      const fait = await withInstance(db, instance.id, (tx) =>
        relierLibelle(tx, id, demande.data.entrepriseId),
      );
      return fait
        ? reply.code(204).send()
        : reply.code(404).send({ error: 'Libellé ou entreprise introuvable' });
    }),
  );

  app.get<Element>(
    '/api/i/:slug/mails/messages/:id/images',
    surElement(async ({ instance, id, reply }) => {
      const demande = await withInstance(db, instance.id, (tx) => imagesIntegrees(tx, id));
      if (!demande) return null;
      if (demande.images.length === 0) return {};
      try {
        const source = await ouvrir(instance);
        const contenus = await source.pieces(
          demande.cleMessage,
          demande.images.map((i) => i.cle),
        );
        return Object.fromEntries(
          demande.images.flatMap(({ cle, cid, type }) => {
            const contenu = contenus.get(cle);
            return contenu ? [[cid, `data:${type};base64,${contenu.toString('base64')}`]] : [];
          }),
        );
      } catch (erreur) {
        return refus(reply, erreur);
      }
    }),
  );

  app.get<Element>(
    '/api/i/:slug/mails/pieces/:id',
    surElement(async ({ instance, id, reply }) => {
      const piece = await withInstance(db, instance.id, (tx) => pieceADonner(tx, id));
      if (!piece) return null;
      try {
        const contenus = await (await ouvrir(instance)).pieces(piece.cleMessage, [piece.cle]);
        const contenu = contenus.get(piece.cle);
        if (!contenu) return null;
        // Jamais affichée par le navigateur : une pièce HTML s'exécuterait à l'adresse de l'OS.
        return reply
          .type('application/octet-stream')
          .header('x-content-type-options', 'nosniff')
          .header('content-disposition', telechargement(piece.nom))
          .send(contenu);
      } catch (erreur) {
        return refus(reply, erreur);
      }
    }),
  );

  app.get<Slug>(
    '/api/i/:slug/mails/etat',
    surInstance((instance) => etatBoite(deps, instance)),
  );

  app.post<Slug>(
    '/api/i/:slug/mails/boite',
    surInstance(async (instance, reply) => {
      if (instance.type !== 'propre')
        return reply.code(409).send({ error: 'Les mails ne se copient que dans Mon activité.' });
      try {
        const source = await ouvrir(instance);
        const { adresse } = await source.profil();
        await creerBoite(db, instance, adresse, source.fournisseur);
        // La copie prend des heures : la réponse n'attend même pas le premier lot.
        void passer(db, instance, source, new Date(), { toutDeSuite: true }).then(
          (probleme) =>
            probleme && app.log.warn({ probleme, slug: instance.slug }, 'mail copy pass failed'),
          () => app.log.warn({ slug: instance.slug }, 'mail copy pass failed'),
        );
      } catch (erreur) {
        return refus(reply, erreur);
      }
      return reply.code(201).send(await etatBoite(deps, instance));
    }),
  );

  app.delete<Slug>(
    '/api/i/:slug/mails/boite',
    surInstance(async (instance, reply) => {
      try {
        await effacerBoite(db, instance);
      } catch (erreur) {
        return refus(reply, erreur);
      }
      return reply.code(204).send();
    }),
  );

  app.post<Slug>(
    '/api/i/:slug/mails/actualiser',
    surInstance(async (instance, reply) => {
      if (!(await withInstance(db, instance.id, boiteDe)))
        return reply.code(409).send({ error: 'Votre boîte n’est pas encore copiée.' });
      try {
        const source = await ouvrir(instance);
        await passer(db, instance, source, new Date(), { toutDeSuite: true });
      } catch (erreur) {
        return refus(reply, erreur);
      }
      return etatBoite(deps, instance);
    }),
  );
}
