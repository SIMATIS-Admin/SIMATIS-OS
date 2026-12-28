import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { FetchLike } from '../connecteurs/google/oauth.js';
import { connexions } from '../connexions/schema.js';
import type { Database, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { getInstanceBySlug } from '../instances/service.js';
import { loadInstanceSecrets } from '../secrets.js';
import { sourceGmail } from './gmail.js';
import { boiteDe, creerBoite, effacerBoite, passer } from './passage.js';
import { mailMessages } from './schema.js';
import { SourceIndisponible, type SourceMail } from './types.js';

export type MessagesDeps = { db: Database; secretsDir: string; googleFetch?: FetchLike };

export type EtatBoite =
  // Pas l'espace de Marc, ou aucune boîte Gmail branchée.
  | { etat: 'indisponible'; raison: 'espace' | 'connexion' }
  // null : Google ne répond pas pour dire l'adresse.
  | { etat: 'a_copier'; adresse: string | null }
  | {
      etat: 'copie' | 'a_jour';
      adresse: string;
      copies: number;
      total: number;
      releveLe: string | null;
      erreur: string | null;
      aReconnecter: boolean;
    };

async function gmailBranche(tx: Tx): Promise<boolean> {
  const [c] = await tx
    .select({ fournisseur: connexions.fournisseur, etat: connexions.etat })
    .from(connexions)
    .where(and(eq(connexions.instanceId, currentInstance), eq(connexions.kind, 'messagerie')));
  return c?.fournisseur === 'gmail' && c.etat !== 'non_configuree';
}

// Une source neuve à chaque appel : Marc peut s'être reconnecté entre-temps.
export const ouvrirBoite =
  ({ db, secretsDir, googleFetch }: MessagesDeps) =>
  async (instance: Instance): Promise<SourceMail> => {
    if (!(await withInstance(db, instance.id, gmailBranche)))
      throw new SourceIndisponible('Aucune boîte Gmail n’est branchée.', true);
    return sourceGmail(
      { instance, secrets: await loadInstanceSecrets(secretsDir, instance.slug) },
      googleFetch ? { fetch: googleFetch } : {},
    );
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
    return { boite, copies: compte?.n ?? 0, branchee: await gmailBranche(tx) };
  });
  if (copie) {
    const { boite, copies, branchee } = copie;
    return {
      etat: boite.copieFinieAt ? 'a_jour' : 'copie',
      adresse: boite.adresse,
      copies,
      total: boite.total,
      releveLe: boite.releveAt?.toISOString() ?? null,
      erreur: boite.erreur,
      aReconnecter: boite.aReconnecter || !branchee,
    };
  }
  try {
    const { adresse } = await (await ouvrirBoite(deps)(instance)).profil();
    return { etat: 'a_copier', adresse };
  } catch (erreur) {
    if (!(erreur instanceof SourceIndisponible)) throw erreur;
    return erreur.aReconnecter
      ? { etat: 'indisponible', raison: 'connexion' }
      : { etat: 'a_copier', adresse: null };
  }
}

export function registerMessagesRoutes(app: FastifyInstance, deps: MessagesDeps): void {
  const { db } = deps;
  type Slug = { Params: { slug: string } };
  const surInstance =
    (faire: (instance: Instance, reply: FastifyReply) => Promise<unknown>) =>
    async (request: FastifyRequest<Slug>, reply: FastifyReply) => {
      const instance = await getInstanceBySlug(db, request.params.slug);
      if (!instance) return reply.code(404).send({ error: 'Instance inconnue' });
      reply.header('cache-control', 'no-store');
      return faire(instance, reply);
    };
  const refus = (reply: FastifyReply, erreur: unknown) => {
    if (!(erreur instanceof SourceIndisponible)) throw erreur;
    return reply.code(erreur.aReconnecter ? 409 : 502).send({ error: erreur.message });
  };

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
        const source = await ouvrirBoite(deps)(instance);
        await creerBoite(db, instance, (await source.profil()).adresse);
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
      await effacerBoite(db, instance);
      return reply.code(204).send();
    }),
  );

  app.post<Slug>(
    '/api/i/:slug/mails/actualiser',
    surInstance(async (instance, reply) => {
      if (!(await withInstance(db, instance.id, boiteDe)))
        return reply.code(409).send({ error: 'Votre boîte n’est pas encore copiée.' });
      try {
        const source = await ouvrirBoite(deps)(instance);
        await passer(db, instance, source, new Date(), { toutDeSuite: true });
      } catch (erreur) {
        return refus(reply, erreur);
      }
      return etatBoite(deps, instance);
    }),
  );
}
