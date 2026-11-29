import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { ConnexionDeps } from '../connexions/service.js';
import { ajouterAuRadar } from '../crm/ajout-radar.js';
import { contacts, entreprises, opportunites } from '../crm/schema.js';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { decaler, jourDe } from '../pilotage/realisees.js';
import { marketingPublications, marketingReactions } from './schema.js';
import { MarketingRefuse, publication } from './service.js';

const court = z.string().trim().max(300).default('');
export const reactionSchema = z.object({
  publicationId: z.uuid(),
  type: z.enum(['aime', 'commentaire', 'message', 'autre']),
  prenom: court,
  nom: z.string().trim().min(1).max(300),
  fonction: court,
  entreprise: court,
  lienLinkedin: z.union([z.url().max(500), z.literal('')]).default(''),
  note: z.string().trim().max(2000).default(''),
  reagiLe: z.iso.date().optional(),
  // Contact choisi dans les suggestions.
  contactId: z.uuid().nullish(),
});
export type ReactionEntrante = z.infer<typeof reactionSchema>;

const FENETRE = 30;
const SANS_THEME = 'Ma publication';
type Reaction = typeof marketingReactions.$inferSelect;

const nomComplet = (r: { prenom: string; nom: string }) =>
  [r.prenom, r.nom].filter(Boolean).join(' ');
// Par le nom et l'entreprise : le contact n'est connu que des réactions déjà envoyées au Radar.
const personne = (r: Reaction) => `${nomComplet(r)}|${r.entreprise}`.toLowerCase();

const laReaction = (id: string) =>
  and(eq(marketingReactions.instanceId, currentInstance), eq(marketingReactions.id, id));

async function exiger(tx: Tx, id: string) {
  const [r] = await tx.select().from(marketingReactions).where(laReaction(id));
  if (!r) throw new MarketingRefuse('Réaction introuvable');
  return r;
}

export const noterReaction = (db: Executor, i: Instance, entree: ReactionEntrante) =>
  withInstance(db, i.id, async (tx) => {
    await publication(tx, entree.publicationId);
    if (entree.contactId) {
      const [c] = await tx
        .select({ id: contacts.id })
        .from(contacts)
        .where(and(eq(contacts.instanceId, currentInstance), eq(contacts.id, entree.contactId)));
      if (!c) throw new MarketingRefuse('Contact introuvable');
    }
    await tx.insert(marketingReactions).values({
      ...entree,
      instanceId: currentInstance,
      reagiLe: entree.reagiLe ?? jourDe(new Date()),
    });
    return { ok: true };
  });

export const retirerReaction = (db: Executor, i: Instance, id: string) =>
  withInstance(db, i.id, async (tx) => {
    await exiger(tx, id);
    await tx.delete(marketingReactions).where(laReaction(id));
    return { ok: true };
  });

// Le contact déjà dans la base : même nom complet, et même entreprise quand les deux en ont une.
async function contactConnu(tx: Tx, r: Reaction) {
  const rows = await tx
    .select({ id: contacts.id, entreprise: entreprises.nom })
    .from(contacts)
    .leftJoin(entreprises, eq(entreprises.id, contacts.entrepriseId))
    .where(
      and(
        eq(contacts.instanceId, currentInstance),
        sql`lower(${contacts.nom}) = lower(${nomComplet(r)})`,
      ),
    )
    .orderBy(asc(contacts.createdAt));
  const voulue = r.entreprise.toLowerCase();
  return rows.find((c) => !voulue || !c.entreprise || c.entreprise.toLowerCase() === voulue)?.id;
}

// Toutes les réactions de la même personne suivent la même affaire.
async function lier(tx: Tx, r: Reaction, contactId: string, opportuniteId: string) {
  const memes = (
    await tx
      .select()
      .from(marketingReactions)
      .where(
        and(
          eq(marketingReactions.instanceId, currentInstance),
          isNull(marketingReactions.opportuniteId),
        ),
      )
  ).filter((x) => x.id === r.id || personne(x) === personne(r));
  if (memes.length)
    await tx
      .update(marketingReactions)
      .set({ contactId, opportuniteId, updatedAt: new Date() })
      .where(
        inArray(
          marketingReactions.id,
          memes.map((x) => x.id),
        ),
      );
}

export async function envoyerAuRadar(db: Executor, i: Instance, id: string, deps: ConnexionDeps) {
  const avant = await withInstance(db, i.id, async (tx) => {
    const r = await exiger(tx, id);
    if (r.opportuniteId) return { fait: true as const };
    const p = await publication(tx, r.publicationId);
    const contactId = r.contactId ?? (await contactConnu(tx, r)) ?? null;
    if (contactId) {
      const [ouverte] = await tx
        .select({ id: opportunites.id })
        .from(opportunites)
        .where(
          and(
            eq(opportunites.instanceId, currentInstance),
            eq(opportunites.contactId, contactId),
            isNull(opportunites.clos),
          ),
        )
        .limit(1);
      if (ouverte) {
        await lier(tx, r, contactId, ouverte.id);
        return { fait: true as const };
      }
    }
    return { fait: false as const, r, p, contactId };
  });
  if (avant.fait) return { ok: true };

  const { r, p, contactId } = avant;
  const creee = await ajouterAuRadar(
    db,
    i,
    {
      prenom: r.prenom,
      nom: r.nom,
      entreprise: r.entreprise,
      fonction: r.fonction,
      lienLinkedin: r.lienLinkedin,
      contactId,
      origine: 'Publication LinkedIn',
      canal: 'LinkedIn',
      note: [
        `A réagi à la publication du ${p.jour} : « ${p.texte.split('\n')[0]?.slice(0, 120)} »`,
        r.note,
      ]
        .filter(Boolean)
        .join('\n'),
    },
    deps,
  );
  if ('simulation' in creee)
    throw new MarketingRefuse('Écriture dans le CRM désactivée : rien n’a été créé.');
  await withInstance(db, i.id, (tx) => lier(tx, r, creee.contactId, creee.id));
  return { ok: true };
}

// Rendez-vous accepté (même définition que le Radar : un rendez-vous au statut « rdv » avec la
// personne, son entreprise ou l'affaire), à partir du jour de la réaction.
const rdvApres = sql<boolean>`exists (
  select 1 from rendez_vous v
  where v.instance_id = ${marketingReactions.instanceId} and v.statut = 'rdv'
    and v.debut >= ${marketingReactions.reagiLe}
    and (
      exists (select 1 from rdv_affaires a
        where a.rendez_vous_id = v.id and a.opportunite_id = ${marketingReactions.opportuniteId})
      or exists (select 1 from rdv_contacts c
        where c.rendez_vous_id = v.id and c.contact_id = ${marketingReactions.contactId})
      or exists (select 1 from rdv_entreprises e
        join opportunites o on o.entreprise_id = e.entreprise_id
        where e.rendez_vous_id = v.id and o.id = ${marketingReactions.opportuniteId})
    )
)`;

export const vueRetombees = (db: Executor, i: Instance, maintenant = new Date()) =>
  withInstance(db, i.id, async (tx) => {
    const depuis = decaler(jourDe(maintenant), -FENETRE);
    const publications = await tx
      .select()
      .from(marketingPublications)
      .where(eq(marketingPublications.instanceId, currentInstance))
      .orderBy(desc(marketingPublications.jour));
    const lignes = await tx
      .select({ r: marketingReactions, rdv: rdvApres })
      .from(marketingReactions)
      .where(eq(marketingReactions.instanceId, currentInstance))
      .orderBy(asc(marketingReactions.reagiLe), asc(marketingReactions.createdAt));
    // Un rendez-vous ne compte qu'une fois : à la première réaction de l'affaire.
    const vues = new Set<string>();
    const toutes = lignes.map(({ r, rdv }) => {
      const premiere = !!r.opportuniteId && !vues.has(r.opportuniteId);
      if (r.opportuniteId) vues.add(r.opportuniteId);
      return { ...r, rdv: premiere && rdv };
    });
    const parId = new Map(publications.map((p) => [p.id, p]));
    const decrire = (id: string) => {
      const p = parId.get(id)!;
      return {
        id,
        jour: p.jour,
        theme: p.theme || SANS_THEME,
        extrait: p.texte.split('\n')[0]!.slice(0, 80),
      };
    };
    const recentes = toutes.filter((r) => r.reagiLe >= depuis);
    const publiees = publications.filter((p) => p.publieeLe && jourDe(p.publieeLe) >= depuis);
    const themes = [
      ...new Set([
        ...publiees.map((p) => p.theme || SANS_THEME),
        ...recentes.map((r) => decrire(r.publicationId).theme),
      ]),
    ].map((theme) => {
      const du = recentes.filter((r) => decrire(r.publicationId).theme === theme);
      return {
        theme,
        publications: publiees.filter((p) => (p.theme || SANS_THEME) === theme).length,
        reactions: du.length,
        rdv: du.filter((r) => r.rdv).length,
      };
    });
    return {
      compteurs: {
        publications: publiees.length,
        personnes: new Set(recentes.map(personne)).size,
        auRadar: new Set(recentes.flatMap((r) => (r.opportuniteId ? [r.opportuniteId] : []))).size,
        rdv: recentes.filter((r) => r.rdv).length,
      },
      themes: themes.sort((a, b) => b.rdv - a.rdv || b.reactions - a.reactions),
      reactions: toutes.reverse().map((r) => ({ ...r, publication: decrire(r.publicationId) })),
      // Celles auxquelles rattacher une réaction, les publiées en premier.
      publications: [...publications]
        .sort((a, b) => Number(!!b.publieeLe) - Number(!!a.publieeLe))
        .slice(0, 40)
        .map((p) => decrire(p.id)),
    };
  });
