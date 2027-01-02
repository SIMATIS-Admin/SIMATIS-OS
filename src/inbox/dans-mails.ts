import { and, eq, inArray, isNull, like, ne, sql, type SQL } from 'drizzle-orm';
import { connexions } from '../connexions/schema.js';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { logEvent } from '../journal/service.js';
import { preparerDansMails } from '../messages/claude.js';
import { attend, decidee } from '../messages/lecture.js';
import { copieUtilisable } from '../messages/messagerie.js';
import { enReponse } from '../messages/redaction.js';
import { mailConversations, mailRedactions } from '../messages/schema.js';
import { occurrenceDuFil } from '../prospection/reponses.js';
import { autresEspaces } from './cle-unique.js';
import { sujets } from './schema.js';
import { clos, rouvert } from './service.js';

// Un mail que Mails montre dans « À répondre » n'a pas besoin d'une entrée d'Inbox : la réponse
// préparée l'attend dans sa conversation. Au moindre doute, l'entrée se crée comme avant : un mail à
// répondre est toujours quelque part.

type Conversation = typeof mailConversations.$inferSelect;

// La boîte branchée, si l'espace en a une copie à jour : Marc y voit ses mails et ses brouillons.
export async function boiteLisible(tx: Tx, maintenant = new Date()) {
  const boite = await copieUtilisable(tx, maintenant);
  if (!boite) return null;
  const [branchee] = await tx
    .select({ fournisseur: connexions.fournisseur })
    .from(connexions)
    .where(and(eq(connexions.instanceId, currentInstance), eq(connexions.kind, 'messagerie')));
  return branchee?.fournisseur === boite.fournisseur ? boite : null;
}

// L'entrée que la routine a déposée sous cette clé.
const laDemande = (cle: string) =>
  and(
    eq(sujets.instanceId, currentInstance),
    eq(sujets.source, 'routine'),
    eq(sujets.sourceId, cle),
  );
const celle = (id: string) =>
  and(eq(mailConversations.instanceId, currentInstance), eq(mailConversations.id, id));

async function conversationDe(
  tx: Tx,
  cle: string,
  quoi: SQL,
  maintenant: Date,
): Promise<Conversation | null> {
  const fil = /^gmail:(.+)$/.exec(cle)?.[1];
  if (!fil || !(await boiteLisible(tx, maintenant))) return null;
  const [conversation] = await tx
    .select()
    .from(mailConversations)
    .where(
      and(
        eq(mailConversations.instanceId, currentInstance),
        eq(mailConversations.cleFil, fil),
        quoi,
      ),
    );
  return conversation ?? null;
}

// La conversation de cette clé, si l'espace a une copie à jour et si elle attend une réponse.
export async function conversationARepondre(
  tx: Tx,
  cle: string,
  maintenant = new Date(),
): Promise<Conversation | null> {
  const conversation = await conversationDe(tx, cle, attend(maintenant), maintenant);
  // On répond à une campagne depuis la Prospection, donc depuis son entrée.
  if (!conversation || (await occurrenceDuFil(tx, conversation.cleFil))) return null;
  return conversation;
}

// Les fils auxquels Marc a dit, dans Mails, qu'il ne répondrait pas ou pas tout de suite.
export async function filsDecides(tx: Tx, maintenant = new Date()): Promise<Set<string>> {
  if (!(await boiteLisible(tx, maintenant))) return new Set();
  const lignes = await tx
    .select({ fil: mailConversations.cleFil })
    .from(mailConversations)
    .where(and(eq(mailConversations.instanceId, currentInstance), decidee(maintenant)));
  return new Set(lignes.map((l) => l.fil));
}

// « cree » : à la routine de préparer la réponse. « existant » : elle l'est déjà, ou Marc s'en est
// occupé depuis le dernier mail reçu. Null : l'entrée d'Inbox garde son rôle.
export async function deposerMail(tx: Tx, cle: string): Promise<'cree' | 'existant' | null> {
  const maintenant = new Date();
  const c = await conversationARepondre(tx, cle, maintenant);
  if (!c && !(await conversationDe(tx, cle, decidee(maintenant), maintenant))) return null;
  const [entree] = await tx
    .select({ statut: sujets.statut, issue: sujets.issue, traiteAt: sujets.traiteAt })
    .from(sujets)
    .where(laDemande(cle));
  if (entree?.statut === 'a_traiter') return null;
  if (!c) return 'existant';
  await tx.update(mailConversations).set({ signaleeAt: maintenant }).where(celle(c.id));
  const depuis = (d: Date | null | undefined) => !!d && d >= c.dernierAt;
  const reglee = entree?.issue !== 'dans_mails' && depuis(entree?.traiteAt);
  if (reglee || depuis(c.reponsePrepareeAt)) return 'existant';
  const commencees = await tx
    .select({ claudeAt: mailRedactions.claudeAt })
    .from(mailRedactions)
    .where(
      and(
        eq(mailRedactions.instanceId, currentInstance),
        eq(mailRedactions.conversationId, c.id),
        enReponse,
        ne(mailRedactions.etat, 'envoye'),
      ),
    );
  return commencees.some((r) => !r.claudeAt || depuis(r.claudeAt)) ? 'existant' : 'cree';
}

// Les entrées ouvertes avant cette règle, ou avant que la copie des mails soit prête. Seules celles
// auxquelles Marc n'a pas touché partent : leur réponse préparée reste dans la conversation.
export async function rejoindreMails(tx: Tx, maintenant = new Date()): Promise<number> {
  if (!(await copieUtilisable(tx, maintenant))) return 0;
  const ouvertes = await tx
    .select()
    .from(sujets)
    .where(
      and(
        eq(sujets.instanceId, currentInstance),
        eq(sujets.statut, 'a_traiter'),
        eq(sujets.type, 'mail_a_repondre'),
        eq(sujets.origine, 'messagerie'),
        eq(sujets.source, 'routine'),
        like(sujets.sourceId, 'gmail:%'),
        eq(sujets.suivi, false),
        isNull(sujets.revientLe),
        isNull(sujets.reponseCopieeLe),
        sql`coalesce(btrim(${sujets.brouillon}), '') = ''`,
        // Une décision de Marc, ou une autre suite proposée par Claude, se lit dans l'entrée.
        sql`(${sujets.tri} is null or (${sujets.tri}->>'etat' = 'propose'
          and ${sujets.tri}->>'decision' in ('repondre', 'a_voir')))`,
      ),
    );
  let parties = 0;
  for (const s of ouvertes) {
    const c = await conversationARepondre(tx, s.sourceId!, maintenant);
    if (!c) continue;
    if (s.reponsePreparee) {
      const [reponse] = await tx
        .select({ id: mailRedactions.id })
        .from(mailRedactions)
        .where(
          and(
            eq(mailRedactions.instanceId, currentInstance),
            eq(mailRedactions.conversationId, c.id),
            enReponse,
            ne(mailRedactions.etat, 'envoye'),
          ),
        )
        .limit(1);
      if (!reponse) continue;
    }
    await tx
      .update(mailConversations)
      .set({
        signaleeAt: maintenant,
        ...(s.reponsePreparee ? { reponsePrepareeAt: new Date(s.reponsePreparee.prepareeLe) } : {}),
      })
      .where(celle(c.id));
    // Une réponse suit le sort de son entrée : détachée, elle lui survit.
    await tx
      .update(mailRedactions)
      .set({ sujetId: null })
      .where(and(eq(mailRedactions.instanceId, currentInstance), eq(mailRedactions.sujetId, s.id)));
    await tx
      .update(sujets)
      .set({ statut: 'sans_suite', issue: 'dans_mails', ...clos('os') })
      .where(and(eq(sujets.instanceId, currentInstance), eq(sujets.id, s.id)));
    await logEvent(tx, {
      acteur: 'os',
      action: 'Entrée de l’Inbox à traiter dans Mails',
      details: { sujet: s.id },
    });
    parties += 1;
  }
  return parties;
}

// Mails ne montre plus ce mail, sans que Marc en ait décidé : l'entrée qui l'avait laissé partir revient.
export async function rouvrirSortie(tx: Tx, cle: string): Promise<string | null> {
  const [s] = await tx
    .update(sujets)
    .set(rouvert())
    .where(and(laDemande(cle), eq(sujets.issue, 'dans_mails')))
    .returning({ id: sujets.id });
  return s?.id ?? null;
}

// La copie des mails va disparaître : ce qui y attendait une réponse revient dans l'Inbox.
export async function rendreALInbox(tx: Tx, maintenant = new Date()): Promise<void> {
  const enSuspens = await tx
    .select({ fil: mailConversations.cleFil })
    .from(mailConversations)
    .where(and(eq(mailConversations.instanceId, currentInstance), attend(maintenant)));
  if (enSuspens.length === 0) return;
  await tx
    .update(sujets)
    .set(rouvert(maintenant))
    .where(
      and(
        eq(sujets.instanceId, currentInstance),
        eq(sujets.issue, 'dans_mails'),
        inArray(
          sujets.sourceId,
          enSuspens.map((c) => `gmail:${c.fil}`),
        ),
      ),
    );
}

/* ---------- Un mandat branché sur la même boîte que Mon activité ---------- */

// Ce mandat n'a pas de copie à lui : ses mails se lisent dans Mon activité, et c'est là que sa routine
// range ce qu'elle a préparé. Le fil doit y être le même.
async function ailleurs<T>(
  db: Executor,
  instance: Instance,
  fn: (tx: Tx) => Promise<T | null>,
): Promise<T | null> {
  if (instance.type === 'propre') return null;
  for (const voisin of await autresEspaces(db, instance)) {
    if (voisin.type !== 'propre') continue;
    const trouve = await withInstance(db, voisin.id, fn);
    if (trouve !== null) return trouve;
  }
  return null;
}

export async function deposerMailDuPilote(
  db: Executor,
  tx: Tx,
  instance: Instance,
  cle: string,
): Promise<'cree' | 'existant' | null> {
  const ici = await deposerMail(tx, cle);
  if (ici) return ici;
  // Une entrée de cet espace, même traitée, garde la main.
  if ((await tx.$count(sujets, laDemande(cle))) > 0) return null;
  return ailleurs(db, instance, (x) => deposerMail(x, cle));
}

export async function preparerMail(tx: Tx, cle: string, texte: string): Promise<true | null> {
  const c = await conversationARepondre(tx, cle);
  return c && (await preparerDansMails(tx, c, texte)) ? true : null;
}

export const preparerMailDuPilote = (
  db: Executor,
  instance: Instance,
  cle: string,
  texte: string,
) => ailleurs(db, instance, (x) => preparerMail(x, cle, texte));

// Ses brouillons se voient déjà dans Mails.
export const memeBoiteCopiee = async (
  db: Executor,
  instance: Instance,
  adresse: string,
): Promise<boolean> =>
  (await ailleurs(db, instance, async (x) => {
    const boite = await boiteLisible(x);
    return boite?.adresse.toLowerCase() === adresse.toLowerCase() ? true : null;
  })) ?? false;
