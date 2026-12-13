import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { listInstances } from '../instances/service.js';
import { registerPropositionType } from '../propositions/registry.js';
import { propositions } from '../propositions/schema.js';
import { propose } from '../propositions/service.js';
import type { PropositionClientVue } from './partage-vue.js';
import {
  planAccesExternes,
  planActeurs,
  planActions,
  planResponsabilites,
  planRetoursExternes,
  plansAction,
  type PlanAccesExterne,
} from './schema.js';
import { planActionActif, toucherPlan } from './service.js';
import { jourFr, tracer } from './trace.js';

// Le client ne modifie rien lui-même : sa proposition de date attend la décision de Marc dans l'Inbox,
// et c'est en la validant que la date de fin change.
const contenuProposition = z.object({
  planId: z.uuid(),
  actionId: z.uuid(),
  accesId: z.uuid(),
  personne: z.string().max(200),
  nouvelleFin: z.iso.date(),
  motif: z.string().max(1000),
  // Lu par l'Inbox comme titre du sujet « à valider ».
  titre: z.string().max(400),
});

registerPropositionType({
  type: 'plan.proposition-client',
  action: 'proposition-plan-client',
  schema: contenuProposition,
  apply: async (tx, c) => {
    const [action] = await tx
      .select()
      .from(planActions)
      .where(and(eq(planActions.id, c.actionId), eq(planActions.planId, c.planId)));
    if (!action) throw new Error("L'action n'existe plus dans le plan");
    if (action.debut && c.nouvelleFin < action.debut) {
      throw new Error('La nouvelle date de fin tombe avant le début de l’action');
    }
    await tx
      .update(planActions)
      .set({ fin: c.nouvelleFin, updatedAt: new Date() })
      .where(eq(planActions.id, c.actionId));
    await toucherPlan(tx, c.planId);
    await tracer(
      tx,
      c.planId,
      () =>
        `Fin de « ${action.ref} ${action.titre} » : ${action.fin ? jourFr(action.fin) : 'vide'} → ${jourFr(c.nouvelleFin)} (proposé par ${c.personne})`,
      { raison: c.motif },
    );
    return { fin: c.nouvelleFin };
  },
});

// Les propositions d'une personne et ce que Marc en a décidé : elles reviennent sur sa page.
export async function propositionsDeAcces(
  tx: Tx,
  accesId: string,
): Promise<PropositionClientVue[]> {
  const lignes = await tx
    .select({ contenu: planRetoursExternes.contenu, statut: propositions.statut })
    .from(planRetoursExternes)
    .innerJoin(propositions, eq(propositions.id, planRetoursExternes.propositionId))
    .where(
      and(
        eq(planRetoursExternes.instanceId, currentInstance),
        eq(planRetoursExternes.accesId, accesId),
        eq(planRetoursExternes.type, 'proposition'),
      ),
    )
    .orderBy(planRetoursExternes.recuLe);
  return lignes.map((l) => ({
    actionId: String(l.contenu['actionId']),
    nouvelleFin: String(l.contenu['nouvelleFin']),
    motif: typeof l.contenu['motif'] === 'string' ? l.contenu['motif'] : '',
    etat: l.statut === 'appliquee' ? 'acceptee' : l.statut === 'ecartee' ? 'ecartee' : 'en_attente',
  }));
}

const idSite = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/);
const commun = {
  id: idSite,
  accesId: z.uuid(),
  recuLe: z.iso.datetime({ offset: true }),
  actionId: z.uuid(),
};
// Seuls ces statuts se signalent : « abandonnée » et « à venir » restent la décision de Marc.
const retourSchema = z.discriminatedUnion('type', [
  z.object({
    ...commun,
    type: z.literal('avancement'),
    statut: z.enum(['en_cours', 'faite', 'bloquee']),
    avancement: z.number().int().min(0).max(100).nullish(),
  }),
  z.object({
    ...commun,
    type: z.literal('proposition'),
    nouvelleFin: z.iso.date(),
    motif: z.string().trim().max(1000).default(''),
  }),
]);
export type Retour = z.infer<typeof retourSchema>;

export type RetoursDeps = {
  url: string;
  token: string;
  realWrites: boolean;
  fetch?: typeof fetch;
};
export type BilanRetours = {
  recus: number;
  appliques: number;
  propositions: number;
  refuses: number;
};

export class RetoursImpossibles extends Error {}

export type Verdict =
  | { resultat: 'applique'; detail?: string }
  | { resultat: 'en_attente'; propositionId: string }
  | { resultat: 'refuse'; detail: string };

async function traiter(
  tx: Tx,
  instance: Instance,
  acces: PlanAccesExterne,
  r: Retour,
  maintenant: Date,
  realWrites: boolean,
): Promise<Verdict> {
  const [plan] = await tx.select().from(plansAction).where(eq(plansAction.id, acces.planId));
  if (acces.revoqueLe || acces.expireLe <= maintenant) {
    return { resultat: 'refuse', detail: 'Accès révoqué ou expiré' };
  }
  if (!plan || !['valide', 'actif'].includes(plan.statut)) {
    return { resultat: 'refuse', detail: 'Le plan n’est plus ouvert aux retours' };
  }
  const [action] = await tx
    .select()
    .from(planActions)
    .where(and(eq(planActions.id, r.actionId), eq(planActions.planId, acces.planId)));
  if (!action) return { resultat: 'refuse', detail: 'Action introuvable dans ce plan' };
  const [acteur] = await tx.select().from(planActeurs).where(eq(planActeurs.id, acces.acteurId));
  const roles = (
    await tx
      .select({ role: planResponsabilites.role })
      .from(planResponsabilites)
      .where(
        and(
          eq(planResponsabilites.actionId, action.id),
          eq(planResponsabilites.acteurId, acces.acteurId),
        ),
      )
  ).map((x) => x.role);
  const qui = acteur?.libelle ?? 'Le client';

  if (r.type === 'avancement') {
    if (!roles.includes('R')) {
      return {
        resultat: 'refuse',
        detail: 'Seule la personne responsable (R) signale l’avancement',
      };
    }
    const avancement = r.statut === 'faite' ? 100 : (r.avancement ?? action.avancement);
    await tx
      .update(planActions)
      .set({ statut: r.statut, avancement, updatedAt: new Date() })
      .where(eq(planActions.id, action.id));
    await toucherPlan(tx, acces.planId);
    const mot = { en_cours: 'en cours', faite: 'faite', bloquee: 'bloquée' }[r.statut];
    await tracer(
      tx,
      acces.planId,
      () =>
        `${qui} signale « ${action.ref} ${action.titre} » ${mot}${avancement === null ? '' : ` (${avancement} %)`}`,
    );
    return { resultat: 'applique' };
  }

  if (!roles.includes('R') && !roles.includes('A')) {
    return {
      resultat: 'refuse',
      detail: 'Seule la personne responsable (R) ou garante (A) propose une date',
    };
  }
  if (action.debut && r.nouvelleFin < action.debut) {
    return { resultat: 'refuse', detail: 'La date proposée tombe avant le début de l’action' };
  }
  const p = await propose(
    tx,
    { instance, realWrites },
    {
      type: 'plan.proposition-client',
      auteur: 'client',
      // Marc décide toujours : le client ne change jamais le plan seul.
      niveau: 'L1',
      contenu: {
        planId: acces.planId,
        actionId: action.id,
        accesId: acces.id,
        personne: qui,
        nouvelleFin: r.nouvelleFin,
        motif: r.motif,
        titre: `${qui} propose de décaler « ${action.titre} » au ${jourFr(r.nouvelleFin)}`,
      },
    },
  );
  return { resultat: 'en_attente', propositionId: p.id };
}

// Applique un retour reçu (du site ou du relais) et le garde : un retour déjà vu, sous la même clé
// (accès, identifiant), n'a aucun effet. Rend le verdict, ou null s'il était déjà là.
export async function appliquerRetour(
  tx: Tx,
  instance: Instance,
  acces: PlanAccesExterne,
  r: Retour,
  maintenant: Date,
  realWrites: boolean,
): Promise<Verdict | null> {
  const [deja] = await tx
    .select({ id: planRetoursExternes.id })
    .from(planRetoursExternes)
    .where(and(eq(planRetoursExternes.accesId, acces.id), eq(planRetoursExternes.idSite, r.id)));
  if (deja) return null;
  const v = await traiter(tx, instance, acces, r, maintenant, realWrites);
  await tx.insert(planRetoursExternes).values({
    instanceId: instance.id,
    accesId: acces.id,
    idSite: r.id,
    type: r.type,
    contenu: r,
    resultat: v.resultat,
    detail: v.resultat === 'refuse' ? v.detail : null,
    propositionId: v.resultat === 'en_attente' ? v.propositionId : null,
    recuLe: new Date(r.recuLe),
  });
  return v;
}

// Relève la file de retours du site, applique ce qui est permis, puis accuse réception pour que le
// site efface sa copie. L'accusé part après la validation : un plantage entre les deux redonne les
// retours, et la clé (accès, identifiant du site) en garde un seul exemplaire.
export async function releverRetours(
  db: Executor,
  deps: RetoursDeps,
  maintenant: Date = new Date(),
  surErreur: (erreur: unknown) => void = () => {},
): Promise<BilanRetours> {
  const http = deps.fetch ?? fetch;
  const racine = `${deps.url.replace(/\/+$/, '')}/api/plan/retours`;
  const auth = { authorization: `Bearer ${deps.token}` };

  const res = await http(racine, { headers: auth });
  if (!res.ok) throw new RetoursImpossibles(`Site : lecture des retours refusée (${res.status})`);
  const { retours } = z.object({ retours: z.array(z.unknown()) }).parse(await res.json());

  const bilan: BilanRetours = { recus: 0, appliques: 0, propositions: 0, refuses: 0 };
  const aAcquitter = new Set<string>();
  const valides: Retour[] = [];
  for (const brut of retours) {
    const lu = retourSchema.safeParse(brut);
    if (lu.success) valides.push(lu.data);
    else {
      // Mal formé : on l'écarte sans effet, mais on l'acquitte pour qu'il ne revienne pas sans fin.
      const id = idSite.safeParse((brut as { id?: unknown } | null)?.id);
      if (id.success) aAcquitter.add(id.data);
    }
  }

  const enErreur = new Set<string>();
  for (const instance of (await listInstances(db)).filter(planActionActif)) {
    const ids = [...new Set(valides.map((v) => v.accesId))];
    const accesDeLInstance = ids.length
      ? await withInstance(db, instance.id, (tx) =>
          tx
            .select()
            .from(planAccesExternes)
            .where(
              and(
                eq(planAccesExternes.instanceId, instance.id),
                inArray(planAccesExternes.id, ids),
              ),
            ),
        )
      : [];
    for (const acces of accesDeLInstance) {
      for (const r of valides.filter((v) => v.accesId === acces.id)) {
        try {
          const verdict = await withInstance(db, instance.id, (tx) =>
            appliquerRetour(tx, instance, acces, r, maintenant, deps.realWrites),
          );
          if (verdict) {
            bilan.recus++;
            if (verdict.resultat === 'applique') bilan.appliques++;
            else if (verdict.resultat === 'en_attente') bilan.propositions++;
            else bilan.refuses++;
          }
        } catch (e) {
          enErreur.add(r.id);
          surErreur(e);
        }
      }
    }
  }
  // Tout est acquitté sauf ce qui a échoué (il reviendra) ; un accès inconnu n'a rien à faire ici.
  for (const r of valides) if (!enErreur.has(r.id)) aAcquitter.add(r.id);

  if (aAcquitter.size > 0) {
    const sup = await http(`${racine}?ids=${[...aAcquitter].join(',')}`, {
      method: 'DELETE',
      headers: auth,
    });
    if (!sup.ok) throw new RetoursImpossibles(`Site : accusé de réception refusé (${sup.status})`);
  }
  return bilan;
}

export type RetourVue = {
  recuLe: string;
  personne: string;
  type: 'avancement' | 'proposition';
  resume: string;
  // « accepte » et « ecarte » : une proposition de date que Marc a décidée dans l'Inbox.
  resultat: 'applique' | 'en_attente' | 'refuse' | 'accepte' | 'ecarte';
  detail: string | null;
};

// Ce que le client a signalé ou proposé, du plus récent au plus ancien : Marc voit ce qui est arrivé.
export async function listerRetours(
  db: Executor,
  instance: Instance,
  planId: string,
): Promise<RetourVue[]> {
  return withInstance(db, instance.id, async (tx) => {
    const lignes = await tx
      .select({
        r: planRetoursExternes,
        acteur: planActeurs,
        action: planActions,
        decision: propositions.statut,
      })
      .from(planRetoursExternes)
      .innerJoin(planAccesExternes, eq(planAccesExternes.id, planRetoursExternes.accesId))
      .innerJoin(planActeurs, eq(planActeurs.id, planAccesExternes.acteurId))
      .leftJoin(
        planActions,
        sql`${planActions.id}::text = ${planRetoursExternes.contenu}->>'actionId'`,
      )
      .leftJoin(propositions, eq(propositions.id, planRetoursExternes.propositionId))
      .where(
        and(eq(planRetoursExternes.instanceId, instance.id), eq(planAccesExternes.planId, planId)),
      )
      .orderBy(desc(planRetoursExternes.recuLe))
      .limit(30);
    return lignes.map(({ r, acteur, action, decision }) => {
      const nom = action ? `« ${action.ref} ${action.titre} »` : 'une action';
      const c = r.contenu;
      return {
        recuLe: r.recuLe.toISOString(),
        personne: acteur.libelle,
        type: r.type,
        resume:
          r.type === 'avancement'
            ? `${nom} : ${String(c['statut']).replace('_', ' ')}${typeof c['avancement'] === 'number' ? ` (${c['avancement']} %)` : ''}`
            : `${nom} : fin proposée au ${jourFr(String(c['nouvelleFin']))}`,
        // Tant que Marc n'a pas décidé, c'est « en attente » ; ensuite la décision prend le relais.
        resultat:
          r.resultat === 'en_attente' && decision === 'appliquee'
            ? ('accepte' as const)
            : r.resultat === 'en_attente' && decision === 'ecartee'
              ? ('ecarte' as const)
              : r.resultat,
        detail: r.detail,
      };
    });
  });
}
