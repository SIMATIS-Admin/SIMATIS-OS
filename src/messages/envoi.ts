import { and, asc, eq, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { EnvoiRefuse, type MailBrut, type MailParti } from '../connecteurs/envoi-refuse.js';
import { getConnector, writeVia, type ConnexionDeps } from '../connexions/service.js';
import type { Database, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { listInstances } from '../instances/service.js';
import { logEvent } from '../journal/service.js';
import { prospectionSignatures } from '../prospection/schema.js';
import { composer, enveloppe, type AComposer } from './composer.js';
import { nomExpediteur } from './expediteur.js';
import { aUneBoite, boiteDe } from './boite.js';
import { parEspace } from './espaces.js';
import { reglerSujets } from './redaction.js';
import {
  mailConversations,
  mailMessages,
  mailPieces,
  mailRedactionPieces,
  mailRedactions,
  type Redaction,
} from './schema.js';
import { IMAGES_AFFICHABLES, SourceIndisponible, type SourceMail } from './types.js';

export type EnvoiDeps = ConnexionDeps & { ouvrir: (instance: Instance) => Promise<SourceMail> };

const MINUTE = 60_000;
const ATTENTES = [1, 2, 4, 8, 16, 30];
// Plus long que tous les délais d'attente d'un envoi : au-delà, plus personne ne s'en occupe.
const ABANDON = 10 * MINUTE;
const COUPE =
  'La connexion a été coupée pendant l’envoi : ce mail est peut-être parti. Regardez dans vos mails envoyés avant de le renvoyer.';
const ENVOIS_COUPES = 'Les envois réels sont coupés dans les paramètres de cet espace.';

const celle = (r: Redaction) =>
  and(eq(mailRedactions.instanceId, currentInstance), eq(mailRedactions.id, r.id));

async function prendre(
  db: Database,
  instance: Instance,
  maintenant: Date,
): Promise<Redaction | null> {
  return withInstance(db, instance.id, async (tx) => {
    const [r] = await tx
      .select()
      .from(mailRedactions)
      .where(
        and(
          eq(mailRedactions.instanceId, currentInstance),
          eq(mailRedactions.etat, 'a_envoyer'),
          lte(mailRedactions.envoyerAt, maintenant),
        ),
      )
      .orderBy(asc(mailRedactions.envoyerAt))
      .limit(1)
      .for('update', { skipLocked: true });
    if (!r) return null;
    await tx.update(mailRedactions).set({ etat: 'envoi', updatedAt: new Date() }).where(celle(r));
    return r;
  });
}

// Tout ce qu'il faut pour composer, sauf les octets restés chez le fournisseur.
async function rassembler(tx: Tx, r: Redaction) {
  const connexion = await getConnector(tx, 'messagerie');
  const boite = await boiteDe(tx);
  if (!connexion?.connector.write || !boite)
    throw new EnvoiRefuse(
      'Aucune boîte mail n’est branchée. Voyez Paramètres > Connexions.',
      'corriger',
    );
  const [signature] = r.signatureId
    ? await tx
        .select()
        .from(prospectionSignatures)
        .where(
          and(
            eq(prospectionSignatures.instanceId, currentInstance),
            eq(prospectionSignatures.id, r.signatureId),
          ),
        )
    : [];
  const pieces = await tx
    .select({
      nom: mailRedactionPieces.nom,
      type: mailRedactionPieces.type,
      contenu: mailRedactionPieces.contenu,
      cle: mailRedactionPieces.clePiece,
      cleMessage: mailRedactionPieces.cleMessage,
    })
    .from(mailRedactionPieces)
    .where(
      and(
        eq(mailRedactionPieces.instanceId, currentInstance),
        eq(mailRedactionPieces.redactionId, r.id),
      ),
    )
    .orderBy(asc(mailRedactionPieces.createdAt), asc(mailRedactionPieces.nom));
  const placees =
    r.messageSourceId && /cid:/i.test(r.citation)
      ? await tx
          .select({
            cid: mailPieces.cid,
            type: mailPieces.type,
            cle: mailPieces.cle,
            cleMessage: mailMessages.cle,
          })
          .from(mailPieces)
          .innerJoin(mailMessages, eq(mailMessages.id, mailPieces.messageId))
          .where(
            and(
              eq(mailPieces.instanceId, currentInstance),
              eq(mailPieces.messageId, r.messageSourceId),
              isNotNull(mailPieces.cid),
              inArray(mailPieces.type, IMAGES_AFFICHABLES),
            ),
          )
      : [];
  const [fil] =
    r.conversationId && r.mode !== 'transferer'
      ? await tx
          .select({ cle: mailConversations.cleFil })
          .from(mailConversations)
          .where(
            and(
              eq(mailConversations.instanceId, currentInstance),
              eq(mailConversations.id, r.conversationId),
            ),
          )
      : [];
  return {
    de: { nom: await nomExpediteur(tx, boite.adresse), adresse: boite.adresse },
    signature,
    pieces,
    images: placees.filter((p) => r.citation.includes(`cid:${p.cid}`)),
    threadId: fil?.cle,
    // Les mails d'origine n'ont pas encore leur clé chez Infomaniak.
    enBascule: boite.basculeAt !== null,
  };
}

async function composerRedaction(
  r: Redaction,
  recu: Awaited<ReturnType<typeof rassembler>>,
  source: () => Promise<SourceMail>,
  maintenant: Date,
): Promise<MailBrut> {
  const { de, signature, pieces, images, threadId, enBascule } = recu;
  // Ce qui vient d'un mail transféré ou cité se relit chez le fournisseur, message par message.
  const distantes = [...pieces, ...images].flatMap(({ cle, cleMessage }) =>
    cle && cleMessage ? [{ cle, cleMessage }] : [],
  );
  const octets = new Map<string, Buffer>();
  for (const cleMessage of new Set(distantes.map((d) => d.cleMessage))) {
    const cles = distantes.filter((d) => d.cleMessage === cleMessage).map((d) => d.cle);
    for (const [cle, contenu] of await (await source()).pieces(cleMessage, cles))
      octets.set(`${cleMessage} ${cle}`, contenu);
  }
  const relu = (p: { cle: string | null; cleMessage: string | null }) =>
    octets.get(`${p.cleMessage} ${p.cle}`);
  if (enBascule && distantes.some((d) => !relu(d)))
    throw new EnvoiRefuse(
      'Vos mails sont en train de passer chez Infomaniak : celui-ci partira juste après.',
      'reessayer',
    );
  const mail: AComposer = {
    de,
    a: r.a,
    cc: r.cc,
    cci: r.cci,
    objet: r.objet,
    corps: r.corps,
    citation: r.citation,
    messageId: r.messageId!,
    enReponseA: r.enReponseA,
    references: r.references,
    date: maintenant,
    signature: signature ? { ...signature, contenu: Buffer.from(signature.image, 'base64') } : null,
    images: images.flatMap((i) => {
      const contenu = relu(i);
      return contenu ? [{ cid: i.cid!, type: i.type, contenu }] : [];
    }),
    pieces: pieces.map((p) => {
      const contenu = p.contenu ?? relu(p);
      if (!contenu)
        throw new EnvoiRefuse(
          `La pièce « ${p.nom} » n’est plus dans le mail d’origine. Retirez-la, ou joignez-la vous-même.`,
          'corriger',
        );
      return { nom: p.nom, type: p.type, contenu };
    }),
  };
  const { to } = enveloppe(mail);
  return {
    brut: (await composer(mail)).toString('base64'),
    de: de.adresse,
    destinataires: to,
    cci: r.cci.map((g) => g.adresse),
    ...(threadId ? { threadId } : {}),
  };
}

// Avant de remettre le mail au fournisseur, une panne ne risque rien ; après, on ne sait plus.
function lire(erreur: unknown, remis: boolean): EnvoiRefuse {
  if (erreur instanceof EnvoiRefuse) return erreur;
  if (remis) return new EnvoiRefuse(COUPE, 'verifier', erreur);
  if (erreur instanceof SourceIndisponible)
    return new EnvoiRefuse(erreur.message, erreur.aReconnecter ? 'corriger' : 'reessayer', erreur);
  return new EnvoiRefuse('L’envoi a rencontré un problème.', 'reessayer', erreur);
}

async function envoyer(
  db: Database,
  instance: Instance,
  r: Redaction,
  deps: EnvoiDeps,
  maintenant: Date,
): Promise<void> {
  const noter = (valeurs: Partial<typeof mailRedactions.$inferInsert>, action?: string) =>
    withInstance(db, instance.id, async (tx) => {
      await tx
        .update(mailRedactions)
        .set({ ...valeurs, updatedAt: new Date() })
        .where(celle(r));
      if (valeurs.etat === 'envoye') await reglerSujets(tx, r);
      if (valeurs.etat === 'envoye')
        await tx
          .delete(mailRedactionPieces)
          .where(
            and(
              eq(mailRedactionPieces.instanceId, currentInstance),
              eq(mailRedactionPieces.redactionId, r.id),
            ),
          );
      // Ni objet ni adresse : le journal ne porte jamais le contenu d'un mail.
      if (action)
        await logEvent(tx, {
          acteur: 'pilote',
          action,
          niveau: 'L1',
          details: { redaction: r.id },
        });
    });

  let remis = false;
  try {
    const recu = await withInstance(db, instance.id, (tx) => rassembler(tx, r));
    const mail = await composerRedaction(r, recu, () => deps.ouvrir(instance), maintenant);
    remis = true;
    const { simulation, cle, refusees, copie }: { simulation: boolean } & MailParti =
      await withInstance(db, instance.id, (tx) =>
        writeVia(tx, instance, 'messagerie', { op: 'message.brut', data: mail }, deps),
      );
    if (simulation)
      return await noter(
        { etat: 'brouillon', envoyerAt: null, erreur: ENVOIS_COUPES },
        'Simulation : mail non envoyé',
      );
    await noter(
      {
        etat: 'envoye',
        envoyeAt: maintenant,
        cleEnvoyee: cle ?? null,
        erreur: refusees?.length
          ? `Parti, sauf pour ${refusees.join(', ')} : adresse refusée.`
          : copie === false
            ? 'Parti, mais la copie n’a pas pu être rangée dans vos mails envoyés.'
            : null,
      },
      'Mail envoyé depuis l’OS',
    );
  } catch (erreur) {
    const { message, suite } = lire(erreur, remis);
    const attente = ATTENTES[r.tentatives];
    if (suite === 'verifier') await noter({ etat: 'a_verifier', erreur: message });
    else if (suite === 'corriger' || attente === undefined)
      await noter({ etat: 'echec', envoyerAt: null, erreur: message });
    else
      await noter({
        etat: 'a_envoyer',
        envoyerAt: new Date(maintenant.getTime() + attente * MINUTE),
        tentatives: r.tentatives + 1,
        erreur: message,
      });
  }
}

// Ce que la copie de la boîte apprend : un mail à vérifier qui s'y trouve est bien parti, et un mail
// parti qu'elle contient n'a plus besoin d'être gardé ici. Gmail donne son propre identifiant aux
// messages : l'objet, le destinataire et l'heure prennent alors le relais.
async function rapprocher(db: Database, instance: Instance): Promise<void> {
  await withInstance(db, instance.id, async (tx) => {
    const retrouvees = await tx
      .delete(mailRedactions)
      .where(
        and(
          eq(mailRedactions.instanceId, currentInstance),
          // Une adresse refusée reste affichée jusqu'à ce que le pilote l'ait lue.
          or(
            eq(mailRedactions.etat, 'a_verifier'),
            and(eq(mailRedactions.etat, 'envoye'), isNull(mailRedactions.erreur)),
          ),
          sql`exists (
          select 1 from ${mailMessages} m
          where m.instance_id = ${mailRedactions.instanceId}
            and m.boite_id = ${mailRedactions.boiteId}
            and (
              m.cle = ${mailRedactions.cleEnvoyee}
              or m.message_id = ${mailRedactions.messageId}
              or (
                ${mailRedactions.cleEnvoyee} is null
                and m.emplacements @> array['envoyes']
                and coalesce(m.objet, '') = btrim(${mailRedactions.objet})
                and m.a->0->>'adresse' is not distinct from ${mailRedactions.a}->0->>'adresse'
                and m.recu_le between ${mailRedactions.envoyerAt} - interval '1 minute'
                  and ${mailRedactions.envoyerAt} + interval '15 minutes'
              )
            )
        )`,
        ),
      )
      .returning();
    for (const r of retrouvees) if (r.etat === 'a_verifier') await reglerSujets(tx, r);
  });
}

// Coupés en plein envoi par un arrêt de l'OS.
async function reprendre(db: Database, instance: Instance, avant: Date): Promise<void> {
  await withInstance(db, instance.id, (tx) =>
    tx
      .update(mailRedactions)
      .set({ etat: 'a_verifier', erreur: COUPE, updatedAt: new Date() })
      .where(
        and(
          eq(mailRedactions.instanceId, currentInstance),
          eq(mailRedactions.etat, 'envoi'),
          lte(mailRedactions.updatedAt, avant),
        ),
      ),
  );
}

const espaces = async (db: Database) => (await listInstances(db)).filter(aUneBoite);

export async function reprendreEnvois(db: Database): Promise<void> {
  for (const instance of await espaces(db)) await reprendre(db, instance, new Date());
}

// Un passage dans un espace : ce qui devait partir part. Rend le nombre de mails traités.
async function envoyerLesSiens(
  db: Database,
  instance: Instance,
  deps: EnvoiDeps,
  maintenant: Date,
): Promise<number> {
  await reprendre(db, instance, new Date(Date.now() - ABANDON));
  await rapprocher(db, instance);
  for (let faits = 0; ; faits += 1) {
    const r = await prendre(db, instance, maintenant);
    if (!r) return faits;
    await envoyer(db, instance, r, deps, maintenant);
  }
}

export async function tournerEnvois(
  db: Database,
  deps: EnvoiDeps,
  maintenant = new Date(),
): Promise<number> {
  const passages = (await espaces(db)).map((i) => envoyerLesSiens(db, i, deps, maintenant));
  return (await Promise.all(passages)).reduce((total, faits) => total + faits, 0);
}

export function startEnvois(
  db: Database,
  deps: EnvoiDeps & { everyMs?: number; onError: (probleme: unknown) => void },
): () => Promise<void> {
  // L'arrêt précédent a pu couper un envoi : on le dit avant d'en commencer un autre.
  const reprise = reprendreEnvois(db).catch(deps.onError);
  // À l'arrêt, l'envoi commencé se termine : le couper laisserait un doute.
  const arreter = parEspace(
    db,
    async (instance) => {
      await reprise;
      await envoyerLesSiens(db, instance, deps, new Date());
    },
    { everyMs: deps.everyMs ?? 5_000, onError: deps.onError },
  );
  return async () => {
    await reprise;
    await arreter();
  };
}
