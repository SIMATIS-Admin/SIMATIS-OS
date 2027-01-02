import { resolveMx } from 'node:dns/promises';
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { FetchLike } from '../connecteurs/google/oauth.js';
import { connexions } from '../connexions/schema.js';
import type { Database, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { getInstanceBySlug, perimetre } from '../instances/service.js';
import { logEvent } from '../journal/service.js';
import { canWriteReal } from '../propositions/service.js';
import { loadInstanceSecrets } from '../secrets.js';
import { commencerBascule } from './bascule.js';
import { aUneBoite } from './boite.js';
import { choisirContact } from './fiche.js';
import { sourceGmail } from './gmail.js';
import { sourceInfomaniak } from './infomaniak/source.js';
import {
  colonne,
  conversation,
  conversationDuFil,
  imagesIntegrees,
  pieceADonner,
  sansReponse,
  type VueMails,
} from './lecture.js';
import { aGarder, avecOriginaux, effacerOriginaux } from './originaux.js';
import {
  AutreBoite,
  boiteDe,
  creerBoite,
  effacerBoite,
  EspaceSansBoite,
  passer,
  PasEncorePartis,
} from './passage.js';
import { classementDe, type Classement } from './reporter.js';
import { pageReunie } from './reunir.js';
import { mailExemplaires, mailMessages, type BilanBascule, type Boite } from './schema.js';
import { SourceIndisponible, type SourceMail } from './types.js';

export type OuvrirBoite = (instance: Instance) => Promise<SourceMail>;
export type MessagesDeps = {
  db: Database;
  ouvrir: OuvrirBoite;
  realWrites: boolean;
  // Où sont gardés les originaux ; null ou absent : ils ne le sont pas.
  mailsDir?: string | null;
  // Les serveurs où arrivent les mails d'un domaine.
  serveursDeReception?: (domaine: string) => Promise<string[]>;
};

// Passer la copie de Gmail à Infomaniak. null : rien à en dire.
export type EtatBascule =
  | null
  | { etat: 'possible' }
  // Une autre boîte que celle de la copie est branchée.
  | { etat: 'autre_adresse'; adresse: string }
  // `vus` : mails déjà relevés chez Infomaniak.
  | { etat: 'en_cours'; vus: number }
  | ({ etat: 'finie' } & BilanBascule);

export type EtatBoite =
  // Une démonstration, ou aucune boîte branchée.
  | { etat: 'indisponible'; raison: 'espace' | 'connexion' }
  // Une boîte est branchée, mais son fournisseur refuse l'accès.
  | { etat: 'indisponible'; raison: 'refus'; detail: string }
  // null : le fournisseur ne répond pas pour dire l'adresse.
  // `accord` : la boîte est celle d'un client, qui doit être d'accord.
  | { etat: 'a_copier'; adresse: string | null; accord: boolean }
  | {
      etat: 'copie' | 'a_jour';
      adresse: string;
      copies: number;
      // Mails mis de côté, réessayés toutes les heures.
      nonCopies: number;
      // Mails dont les pièces ne sont pas encore gardées ici ; null : l'OS ne les garde pas.
      sansOriginal: number | null;
      // Mails restés chez Gmail au moment de la bascule.
      seulIci: number;
      total: number;
      releveLe: string | null;
      erreur: string | null;
      aReconnecter: boolean;
      classement: Classement;
      // Un mail écrit ici peut vraiment partir.
      envoisReels: boolean;
      bascule: EtatBascule;
    };

const SANS_ACCORD = 'Confirmez d’abord l’accord de ce client.';
const avecAccord = (instance: Instance) => instance.type === 'mandat';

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
  (
    db: Database,
    secretsDir: string,
    { fetch, mailsDir }: { fetch?: FetchLike | undefined; mailsDir?: string | null } = {},
  ): OuvrirBoite =>
  async (instance) => {
    const fournisseur = await withInstance(db, instance.id, messagerieBranchee);
    if (!fournisseur) throw new SourceIndisponible('Aucune boîte mail n’est branchée.', true);
    const ctx = { instance, secrets: await loadInstanceSecrets(secretsDir, instance.slug) };
    const source =
      fournisseur === 'infomaniak'
        ? sourceInfomaniak(ctx, db)
        : sourceGmail(ctx, fetch ? { fetch } : {});
    return mailsDir ? avecOriginaux(db, instance, { dossier: mailsDir }, source) : source;
  };

async function etatBascule(
  deps: MessagesDeps,
  instance: Instance,
  boite: Boite,
  branchee: SourceMail['fournisseur'] | null,
): Promise<EtatBascule> {
  if (boite.basculeAt) {
    const [compte] = await withInstance(deps.db, instance.id, (tx) =>
      tx
        .select({ vus: sql<number>`count(distinct ${mailExemplaires.cle})::int` })
        .from(mailExemplaires)
        .where(
          and(
            eq(mailExemplaires.instanceId, currentInstance),
            eq(mailExemplaires.boiteId, boite.id),
          ),
        ),
    );
    return { etat: 'en_cours', vus: compte?.vus ?? 0 };
  }
  if (boite.basculeBilan) return { etat: 'finie', ...boite.basculeBilan };
  if (boite.fournisseur !== 'gmail' || branchee !== 'infomaniak') return null;
  const { adresse } = await deps.ouvrir(instance);
  return !adresse || adresse === boite.adresse
    ? { etat: 'possible' }
    : { etat: 'autre_adresse', adresse };
}

const mxDe = async (domaine: string) => (await resolveMx(domaine)).map((m) => m.exchange);
// Sans réponse, la bascule n'est pas retenue pour autant.
async function arriveAilleurs(deps: MessagesDeps, adresse: string): Promise<boolean> {
  const domaine = adresse.split('@').at(-1) ?? '';
  const serveurs = await (deps.serveursDeReception ?? mxDe)(domaine).catch(() => []);
  return serveurs.length > 0 && !serveurs.some((s) => /(^|\.)infomaniak\.(ch|com)\.?$/i.test(s));
}

export async function etatBoite(deps: MessagesDeps, instance: Instance): Promise<EtatBoite> {
  if (!aUneBoite(instance)) return { etat: 'indisponible', raison: 'espace' };
  const copie = await withInstance(deps.db, instance.id, async (tx) => {
    const boite = await boiteDe(tx);
    if (!boite) return null;
    const [compte] = await tx
      .select({
        n: sql<number>`count(*)::int`,
        seulIci: sql<number>`(count(*) filter (where ${mailMessages.seulIci}))::int`,
        sansOriginal: sql<number>`(count(*) filter (where ${aGarder}))::int`,
      })
      .from(mailMessages)
      .where(and(eq(mailMessages.instanceId, currentInstance), eq(mailMessages.boiteId, boite.id)));
    return {
      boite,
      copies: compte?.n ?? 0,
      seulIci: compte?.seulIci ?? 0,
      sansOriginal: deps.mailsDir ? (compte?.sansOriginal ?? 0) : null,
      branchee: await messagerieBranchee(tx),
      classement: await classementDe(tx, instance, boite, deps.realWrites),
    };
  });
  if (copie) {
    const { boite, copies, seulIci, sansOriginal, branchee, classement } = copie;
    const bascule = await etatBascule(deps, instance, boite, branchee);
    // Une messagerie qui vient de changer n'est pas une panne : l'écran propose la suite.
    const change = bascule?.etat === 'possible' || bascule?.etat === 'autre_adresse';
    return {
      etat: boite.copieFinieAt ? 'a_jour' : 'copie',
      adresse: boite.adresse,
      copies,
      nonCopies: boite.misDeCote.length,
      sansOriginal,
      seulIci,
      total: boite.total,
      releveLe: boite.releveAt?.toISOString() ?? null,
      erreur: change ? null : boite.erreur,
      aReconnecter: !change && (boite.aReconnecter || !branchee),
      classement,
      envoisReels: canWriteReal(instance, deps.realWrites),
      bascule,
    };
  }
  const accord = avecAccord(instance);
  try {
    const { adresse } = await (await deps.ouvrir(instance)).profil();
    return { etat: 'a_copier', adresse, accord };
  } catch (erreur) {
    if (!(erreur instanceof SourceIndisponible)) throw erreur;
    if (!erreur.aReconnecter) return { etat: 'a_copier', adresse: null, accord };
    return (await withInstance(deps.db, instance.id, messagerieBranchee))
      ? { etat: 'indisponible', raison: 'refus', detail: erreur.message }
      : { etat: 'indisponible', raison: 'connexion' };
  }
}

// null : sa boîte n'est pas copiée. Rien n'est alors demandé à son fournisseur.
async function autreBoite(deps: MessagesDeps, instance: Instance) {
  const comptes = await withInstance(deps.db, instance.id, async (tx) =>
    (await boiteDe(tx)) ? colonne(tx) : null,
  );
  if (!comptes) return null;
  const { slug, nom, config } = instance;
  const etat = await etatBoite(deps, instance);
  return { slug, nom, couleur: config.couleur ?? null, etat, colonne: comptes };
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
  // Une seule boîte, par son espace.
  boite: z.string().max(100).optional(),
});

// Le nom vient de l'expéditeur, ou du Word déposé par le pilote : sans retour à la ligne, guillemet
// ni barre, et une version sans accents pour les navigateurs qui ne lisent pas l'autre.
export function telechargement(nom: string): string {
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
      // `await` vide une réponse Fastify déjà partie : sans ce contrôle, le 404 partirait en plus.
      if (reply.sent) return reply;
      return rendu ?? reply.code(404).send({ error: 'Ce mail n’est plus dans votre boîte.' });
    });
  const refus = (reply: FastifyReply, erreur: unknown) => {
    if (
      erreur instanceof AutreBoite ||
      erreur instanceof EspaceSansBoite ||
      erreur instanceof PasEncorePartis
    )
      return reply.code(409).send({ error: erreur.message });
    if (!(erreur instanceof SourceIndisponible)) throw erreur;
    return reply.code(erreur.aReconnecter ? 409 : 502).send({ error: erreur.message });
  };

  // La copie prend des heures : la réponse n'attend même pas le premier lot.
  const lancer = (instance: Instance, source: SourceMail) =>
    void passer(db, instance, source, new Date(), { toutDeSuite: true }).then(
      (probleme) =>
        probleme && app.log.warn({ probleme, slug: instance.slug }, 'mail copy pass failed'),
      () => app.log.warn({ slug: instance.slug }, 'mail copy pass failed'),
    );

  app.get<Slug & { Querystring: Record<string, string> }>(
    '/api/i/:slug/mails',
    surInstance(async (instance, reply, request) => {
      const demande = pageSchema.safeParse(request.query);
      if (!demande.success) return reply.code(400).send({ error: 'Demande invalide' });
      const page = await pageReunie(db, instance, demande.data);
      return page ?? reply.code(404).send({ error: 'Cette boîte ne se lit pas d’ici.' });
    }),
  );

  // Les autres boîtes que cet espace montre : celles des mandats, dans Mon activité.
  app.get<Slug>(
    '/api/i/:slug/mails/autres-boites',
    surInstance(async (instance) => {
      const autres = (await perimetre(db, instance)).filter((i) => i.id !== instance.id);
      const boites = await Promise.all(autres.map((i) => autreBoite(deps, i)));
      return boites.filter((b) => b !== null);
    }),
  );

  app.get<Slug>(
    '/api/i/:slug/mails/colonne',
    surInstance((instance) => withInstance(db, instance.id, (tx) => colonne(tx))),
  );

  // Le reste de l'OS connaît une conversation par son fil, qui survit à un changement de messagerie.
  app.get<Slug & { Querystring: { cle?: unknown } }>(
    '/api/i/:slug/mails/fil',
    surInstance(async (instance, reply, request) => {
      const { cle } = request.query;
      const id =
        typeof cle === 'string' && cle
          ? await withInstance(db, instance.id, (tx) => conversationDuFil(tx, cle))
          : null;
      return id ? { id } : reply.code(404).send({ error: 'Ce mail n’est plus dans votre boîte.' });
    }),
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
        if (!contenu)
          return piece.seulIci
            ? reply.code(404).send({
                error:
                  'Cette pièce est restée chez Gmail : l’OS n’a pas gardé l’original de ce mail.',
              })
            : null;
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
    surInstance(async (instance, reply, request) => {
      const demande = z.object({ accord: z.boolean().optional() }).safeParse(request.body ?? {});
      if (!demande.success) return reply.code(400).send({ error: 'Demande invalide' });
      if (avecAccord(instance) && !demande.data.accord)
        return reply.code(409).send({ error: SANS_ACCORD });
      try {
        const source = await ouvrir(instance);
        const { adresse } = await source.profil();
        const neuve = await creerBoite(db, instance, adresse, source.fournisseur);
        if (neuve && avecAccord(instance))
          await withInstance(db, instance.id, (tx) =>
            logEvent(tx, {
              acteur: 'pilote',
              action: 'Copie de la boîte mail commencée, accord du client confirmé',
            }),
          );
        lancer(instance, source);
      } catch (erreur) {
        return refus(reply, erreur);
      }
      return reply.code(201).send(await etatBoite(deps, instance));
    }),
  );

  app.post<Slug>(
    '/api/i/:slug/mails/bascule',
    surInstance(async (instance, reply, request) => {
      const demande = z.object({ quandMeme: z.boolean().optional() }).safeParse(request.body ?? {});
      if (!demande.success) return reply.code(400).send({ error: 'Demande invalide' });
      const boite = await withInstance(db, instance.id, boiteDe);
      if (!boite) return reply.code(409).send({ error: 'Votre boîte n’est pas encore copiée.' });
      if (boite.fournisseur === 'infomaniak') return etatBoite(deps, instance);
      try {
        const source = await ouvrir(instance);
        if (source.fournisseur !== 'infomaniak')
          return reply
            .code(409)
            .send({ error: 'Branchez d’abord Infomaniak dans Paramètres > Connexions.' });
        if (
          source.adresse === boite.adresse &&
          !demande.data.quandMeme &&
          (await arriveAilleurs(deps, boite.adresse))
        )
          return reply.code(409).send({
            error: 'Vos nouveaux mails n’arrivent pas encore chez Infomaniak.',
            code: 'reception',
          });
        await commencerBascule(db, instance, source.adresse ?? '');
        lancer(instance, source);
      } catch (erreur) {
        return refus(reply, erreur);
      }
      return etatBoite(deps, instance);
    }),
  );

  app.delete<Slug>(
    '/api/i/:slug/mails/boite',
    surInstance(async (instance, reply) => {
      const boite = await withInstance(db, instance.id, boiteDe);
      try {
        await effacerBoite(db, instance);
        if (boite && deps.mailsDir) await effacerOriginaux({ dossier: deps.mailsDir }, boite.id);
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
