import { createHash, randomBytes } from 'node:crypto';
import { and, asc, eq, isNull, ne } from 'drizzle-orm';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { listInstances } from '../instances/service.js';
import { canWriteReal } from '../propositions/service.js';
import { indicateursDuPlan } from './indicateurs.js';
import { deposer, type Message } from 'os-agents-relay';
import { partenaires } from '../partenaires/schema.js';
import { stockageTx } from '../partenaires/stockage.js';
import { messageRetrait, messagesInstantane } from './miroir.js';
import { ouverturesDeActeur } from './ouvertures.js';
import { propositionsDeAcces } from './partage-retours.js';
import { contenuPourActeur, type ContenuPartage } from './partage-vue.js';
import { planAccesExternes, planActeurs, plansAction, type PlanAccesExterne } from './schema.js';
import {
  chargerPlan,
  PlanIntrouvable,
  PlanInvalide,
  planActionActif,
  verifier,
} from './service.js';
import { aujourdhuiParis } from './suivi.js';
import { tracer } from './trace.js';

// Un lien vaut 90 jours : au-delà, Marc le renouvelle (et le client reçoit un autre lien).
export const VALIDITE_JOURS = 90;
const PUBLIABLES = ['valide', 'actif'];

export type SiteDeps = {
  // Sans site relié (ni adresse ni secret), seuls les accès par le relais sont traités.
  url?: string | undefined;
  token?: string | undefined;
  // Le verrou du serveur (REAL_WRITES) ; l'interrupteur de l'espace s'ajoute (canWriteReal).
  realWrites: boolean;
  fetch?: typeof fetch;
};

const empreinte = (texte: string) => createHash('sha256').update(texte).digest('hex');
const base = (url: string) => url.replace(/\/+$/, '');
const plusJours = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const nouveauJeton = () => randomBytes(32).toString('hex');

export class AccesIntrouvable extends Error {
  constructor() {
    super('Accès introuvable dans ce plan');
  }
}

async function lireAcces(tx: Tx, planId: string, id: string): Promise<PlanAccesExterne> {
  const [a] = await tx
    .select()
    .from(planAccesExternes)
    .where(
      and(
        eq(planAccesExternes.instanceId, currentInstance),
        eq(planAccesExternes.planId, planId),
        eq(planAccesExternes.id, id),
      ),
    );
  if (!a) throw new AccesIntrouvable();
  return a;
}

export async function creerAcces(
  db: Executor,
  instance: Instance,
  planId: string,
  valeurs: { acteurId: string; refClient?: string },
  maintenant: Date = new Date(),
): Promise<{ id: string; jeton: string | null; expireLe: Date; canal: PlanAccesExterne['canal'] }> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    const [plan] = await tx
      .select()
      .from(plansAction)
      .where(and(eq(plansAction.id, planId), eq(plansAction.instanceId, instance.id)));
    if (!plan) throw new PlanIntrouvable();
    if (plan.nature !== 'formel' || !PUBLIABLES.includes(plan.statut)) {
      throw new PlanInvalide('Seul un plan formel validé ou actif se partage avec le client.');
    }
    const [acteur] = await tx
      .select()
      .from(planActeurs)
      .where(and(eq(planActeurs.id, valeurs.acteurId), eq(planActeurs.planId, planId)));
    if (!acteur || acteur.camp !== 'client' || !acteur.profil) {
      throw new PlanInvalide(
        'Seule une personne du client, avec un profil (dirigeant ou membre), reçoit un accès.',
      );
    }
    // Une connexion de type client active : le plan va dans le CRM du client, sans lien ni page.
    const [liaison] = await tx
      .select({ id: partenaires.id })
      .from(partenaires)
      .where(
        and(
          eq(partenaires.instanceId, instance.id),
          eq(partenaires.mode, 'client'),
          eq(partenaires.statut, 'active'),
        ),
      );
    const refClient = valeurs.refClient?.trim() ?? '';
    if (!liaison && refClient) {
      throw new PlanInvalide(
        "Cette instance n'est pas reliée au CRM de son client : pas d'identifiant à donner.",
      );
    }
    if (liaison && (!refClient || refClient.length > 200)) {
      throw new PlanInvalide(
        'Indiquez l’identifiant de la personne dans le CRM du client (200 caractères au plus).',
      );
    }
    if (liaison) {
      const [pris] = await tx
        .select({ id: planAccesExternes.id })
        .from(planAccesExternes)
        .where(
          and(
            eq(planAccesExternes.planId, planId),
            eq(planAccesExternes.refClient, refClient),
            isNull(planAccesExternes.revoqueLe),
            ne(planAccesExternes.acteurId, valeurs.acteurId),
          ),
        );
      if (pris) {
        throw new PlanInvalide('Cet identifiant est déjà celui d’une autre personne de ce plan.');
      }
    }
    const [existant] = await tx
      .select({ id: planAccesExternes.id, revoqueLe: planAccesExternes.revoqueLe })
      .from(planAccesExternes)
      .where(
        and(eq(planAccesExternes.planId, planId), eq(planAccesExternes.acteurId, valeurs.acteurId)),
      );
    if (existant && !existant.revoqueLe) {
      throw new PlanInvalide(
        'Cette personne a déjà un accès : renouvelez-le pour un nouveau lien.',
      );
    }
    const jeton = nouveauJeton();
    const expireLe = plusJours(maintenant, VALIDITE_JOURS);
    const valeursAcces = {
      // Par le relais, il n'y a pas de lien : l'empreinte d'un jeton que personne ne verra garde la
      // colonne unique sans rien ouvrir.
      jetonHash: empreinte(jeton),
      canal: liaison ? ('relais' as const) : ('site' as const),
      partenaireId: liaison?.id ?? null,
      refClient: liaison ? refClient : null,
      expireLe,
      revoqueLe: null,
      publieLe: null,
      contenuHash: null,
      etat: 'jamais' as const,
      erreur: null,
      updatedAt: new Date(),
    };
    // Une personne dont l'accès a été révoqué en reçoit un nouveau sur la même ligne.
    const [row] = existant
      ? await tx
          .update(planAccesExternes)
          .set(valeursAcces)
          .where(eq(planAccesExternes.id, existant.id))
          .returning({ id: planAccesExternes.id })
      : await tx
          .insert(planAccesExternes)
          .values({ instanceId: instance.id, planId, acteurId: valeurs.acteurId, ...valeursAcces })
          .returning({ id: planAccesExternes.id });
    await tracer(tx, planId, () => `Accès client ouvert : ${acteur.libelle}`);
    return {
      id: row!.id,
      jeton: liaison ? null : jeton,
      expireLe,
      canal: valeursAcces.canal,
    };
  });
}

// Nouveau lien, nouvelle durée : l'ancien jeton ne marche plus, la page sera republiée.
export async function renouvelerAcces(
  db: Executor,
  instance: Instance,
  planId: string,
  accesId: string,
  maintenant: Date = new Date(),
): Promise<{ id: string; jeton: string | null; expireLe: Date }> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    const courant = await lireAcces(tx, planId, accesId);
    const jeton = nouveauJeton();
    const expireLe = plusJours(maintenant, VALIDITE_JOURS);
    // Le site garde l'ancienne copie sous l'ancienne empreinte : l'état « publié » est conservé pour
    // qu'une copie périmée ne reste jamais, mais la prochaine publication la remplace (même identifiant).
    await tx
      .update(planAccesExternes)
      .set({
        jetonHash: empreinte(jeton),
        expireLe,
        revoqueLe: null,
        contenuHash: null,
        erreur: null,
        updatedAt: new Date(),
      })
      .where(eq(planAccesExternes.id, accesId));
    return { id: accesId, jeton: courant.canal === 'relais' ? null : jeton, expireLe };
  });
}

export async function revoquerAcces(
  db: Executor,
  instance: Instance,
  planId: string,
  accesId: string,
  maintenant: Date = new Date(),
): Promise<void> {
  verifier(instance);
  await withInstance(db, instance.id, async (tx) => {
    const a = await lireAcces(tx, planId, accesId);
    if (a.revoqueLe) return;
    await tx
      .update(planAccesExternes)
      .set({ revoqueLe: maintenant, updatedAt: new Date() })
      .where(eq(planAccesExternes.id, accesId));
    const [acteur] = await tx.select().from(planActeurs).where(eq(planActeurs.id, a.acteurId));
    await tracer(tx, planId, () => `Accès client révoqué : ${acteur?.libelle ?? ''}`);
  });
}

// La connexion de type client active de l'instance, s'il y en a une : le plan va alors dans le CRM de
// ce client, et non sur une page du site.
export async function liaisonClient(
  db: Executor,
  instance: Instance,
): Promise<{ nom: string } | null> {
  return withInstance(db, instance.id, async (tx) => {
    const [l] = await tx
      .select({ nom: partenaires.nom })
      .from(partenaires)
      .where(
        and(
          eq(partenaires.instanceId, instance.id),
          eq(partenaires.mode, 'client'),
          eq(partenaires.statut, 'active'),
        ),
      );
    return l ?? null;
  });
}

export type AccesVue = {
  id: string;
  acteurId: string;
  personne: string;
  profil: string | null;
  expireLe: string;
  revoqueLe: string | null;
  expire: boolean;
  publieLe: string | null;
  etat: PlanAccesExterne['etat'];
  erreur: string | null;
  canal: PlanAccesExterne['canal'];
  refClient: string | null;
};

export async function listerAcces(
  db: Executor,
  instance: Instance,
  planId: string,
  maintenant: Date = new Date(),
): Promise<AccesVue[]> {
  verifier(instance);
  return withInstance(db, instance.id, async (tx) => {
    const lignes = await tx
      .select({ a: planAccesExternes, acteur: planActeurs })
      .from(planAccesExternes)
      .innerJoin(planActeurs, eq(planActeurs.id, planAccesExternes.acteurId))
      .where(
        and(eq(planAccesExternes.instanceId, instance.id), eq(planAccesExternes.planId, planId)),
      )
      .orderBy(asc(planAccesExternes.createdAt));
    return lignes.map(({ a, acteur }) => ({
      id: a.id,
      acteurId: a.acteurId,
      personne: acteur.libelle,
      profil: acteur.profil,
      expireLe: a.expireLe.toISOString(),
      revoqueLe: a.revoqueLe?.toISOString() ?? null,
      expire: a.expireLe <= maintenant,
      publieLe: a.publieLe?.toISOString() ?? null,
      etat: a.etat,
      erreur: a.erreur,
      canal: a.canal,
      refClient: a.refClient,
    }));
  });
}

type Travail = {
  acces: PlanAccesExterne;
  libelle: string;
  enLigne: boolean;
  contenu: unknown;
  hash: string | null;
};

// Ce qu'il faut faire d'un accès : calculé en lecture seule, avant tout envoi.
async function preparer(
  tx: Tx,
  instance: Instance,
  acces: PlanAccesExterne,
  maintenant: Date,
): Promise<Travail> {
  const complet = await chargerPlan(tx, instance.id, acces.planId);
  const acteur = complet.acteurs.find((x) => x.id === acces.acteurId);
  const enLigne =
    !acces.revoqueLe &&
    acces.expireLe > maintenant &&
    complet.plan.nature === 'formel' &&
    PUBLIABLES.includes(complet.plan.statut) &&
    acteur?.camp === 'client' &&
    !!acteur.profil;
  if (!enLigne || !acteur) {
    return { acces, libelle: acteur?.libelle ?? '', enLigne: false, contenu: null, hash: null };
  }
  const contenu = contenuPourActeur(complet, acteur.id, {
    indicateurs: await indicateursDuPlan(tx, acces.planId, aujourdhuiParis(maintenant)),
    propositions: await propositionsDeAcces(tx, acces.id),
    ouvertures: await ouverturesDeActeur(tx, acces.planId, acteur.id),
  });
  return {
    acces,
    libelle: acteur.libelle,
    enLigne: true,
    contenu,
    hash: empreinte(JSON.stringify(contenu)),
  };
}

export type ResultatPublication = { publies: number; effaces: number; aBlanc: number };

async function noter(
  db: Executor,
  instance: Instance,
  accesId: string,
  valeurs: Partial<typeof planAccesExternes.$inferInsert>,
) {
  await withInstance(db, instance.id, (tx) =>
    tx
      .update(planAccesExternes)
      .set({ ...valeurs, updatedAt: new Date() })
      .where(eq(planAccesExternes.id, accesId)),
  );
}

// Le plan d'une personne dans le CRM du client : mêmes états, mêmes empreintes que sur le site, mais
// les messages partent par la boîte d'envoi du relais, dans la transaction qui note l'état. Le plan
// et la boîte restent ainsi d'accord, même si l'OS s'arrête entre deux passes.
async function publierParRelais(
  db: Executor,
  instance: Instance,
  w: Travail,
  reel: boolean,
  maintenant: Date,
  bilan: ResultatPublication,
): Promise<void> {
  const { acces } = w;
  await withInstance(db, instance.id, async (tx) => {
    const maj = (valeurs: Partial<typeof planAccesExternes.$inferInsert>) =>
      tx
        .update(planAccesExternes)
        .set({ ...valeurs, updatedAt: new Date() })
        .where(eq(planAccesExternes.id, acces.id));
    const [liaison] = acces.partenaireId
      ? await tx
          .select()
          .from(partenaires)
          .where(
            and(eq(partenaires.id, acces.partenaireId), eq(partenaires.instanceId, instance.id)),
          )
      : [];
    if (!liaison || liaison.statut !== 'active' || !acces.refClient) {
      if (w.enLigne || acces.etat === 'publie') {
        await maj({ erreur: 'La connexion au CRM du client est coupée : rien n’a été envoyé.' });
      }
      return;
    }
    const depose = (corps: Message) =>
      deposer({
        stockage: stockageTx(tx),
        connexion: liaison.connexionId,
        type: 'message',
        corps,
      });

    if (!w.enLigne) {
      // Rien à retirer tant qu'aucune copie n'est chez le client.
      if (acces.etat !== 'publie' || !reel) return;
      await depose(messageRetrait({ planId: acces.planId, refClient: acces.refClient }));
      await maj({ etat: 'jamais', contenuHash: null, erreur: null });
      bilan.effaces++;
      return;
    }
    const aJour = reel ? acces.etat === 'publie' : acces.etat !== 'jamais';
    if (aJour && acces.contenuHash === w.hash) {
      if (acces.erreur) await maj({ erreur: null });
      return;
    }
    if (!reel) {
      await maj({ etat: 'a_blanc', contenuHash: w.hash, erreur: null });
      bilan.aBlanc++;
      return;
    }
    for (const corps of messagesInstantane({
      planId: acces.planId,
      refClient: acces.refClient,
      publieLe: maintenant.toISOString(),
      empreinte: w.hash!,
      contenu: w.contenu as ContenuPartage,
    })) {
      await depose(corps);
    }
    await maj({ etat: 'publie', contenuHash: w.hash, publieLe: maintenant, erreur: null });
    bilan.publies++;
  });
}

// Dépose chaque page à jour sur le site, retire celles qui ne doivent plus y être. À blanc tant que les
// deux verrous (serveur et espace) ne sont pas ouverts : on calcule, on note, on n'envoie rien.
export async function publierInstance(
  db: Executor,
  instance: Instance,
  deps: SiteDeps,
  maintenant: Date,
  surErreur: (erreur: unknown) => void = () => {},
  seulementPlan?: string,
): Promise<ResultatPublication> {
  const http = deps.fetch ?? fetch;
  const site = deps.url && deps.token ? { url: deps.url, token: deps.token } : null;
  const racine = site ? `${base(site.url)}/api/plan/acces` : '';
  const entetes = {
    authorization: `Bearer ${site?.token ?? ''}`,
    'content-type': 'application/json',
  };
  const reel = canWriteReal(instance, deps.realWrites);
  const bilan: ResultatPublication = { publies: 0, effaces: 0, aBlanc: 0 };

  const travaux = await withInstance(db, instance.id, async (tx) => {
    const lignes = await tx
      .select()
      .from(planAccesExternes)
      .where(
        seulementPlan
          ? and(
              eq(planAccesExternes.instanceId, instance.id),
              eq(planAccesExternes.planId, seulementPlan),
            )
          : eq(planAccesExternes.instanceId, instance.id),
      )
      .orderBy(asc(planAccesExternes.createdAt));
    const out: Travail[] = [];
    for (const a of lignes) out.push(await preparer(tx, instance, a, maintenant));
    return out;
  });

  for (const w of travaux) {
    const { acces } = w;
    try {
      if (acces.canal === 'relais') {
        await publierParRelais(db, instance, w, reel, maintenant, bilan);
        continue;
      }
      // Les pages du site attendent que le site soit relié.
      if (!site) continue;
      if (!w.enLigne) {
        // Rien à retirer tant qu'aucune copie n'est sur le site.
        if (acces.etat !== 'publie') continue;
        if (!reel) continue;
        const res = await http(`${racine}/${acces.id}`, { method: 'DELETE', headers: entetes });
        if (!res.ok) throw new Error(`Site : retrait refusé (${res.status})`);
        await noter(db, instance, acces.id, { etat: 'jamais', contenuHash: null, erreur: null });
        bilan.effaces++;
        continue;
      }
      const aJour = reel ? acces.etat === 'publie' : acces.etat !== 'jamais';
      if (aJour && acces.contenuHash === w.hash) continue;
      if (!reel) {
        await noter(db, instance, acces.id, { etat: 'a_blanc', contenuHash: w.hash, erreur: null });
        bilan.aBlanc++;
        continue;
      }
      const res = await http(`${racine}/${acces.id}`, {
        method: 'PUT',
        headers: entetes,
        body: JSON.stringify({
          jetonHash: acces.jetonHash,
          expireLe: acces.expireLe.toISOString(),
          libelle: w.libelle,
          publieLe: maintenant.toISOString(),
          contenu: w.contenu,
        }),
      });
      if (!res.ok) throw new Error(`Site : dépôt refusé (${res.status})`);
      await noter(db, instance, acces.id, {
        etat: 'publie',
        contenuHash: w.hash,
        publieLe: maintenant,
        erreur: null,
      });
      bilan.publies++;
    } catch (e) {
      surErreur(e);
      await noter(db, instance, acces.id, {
        erreur: e instanceof Error ? e.message : 'Erreur inconnue',
      });
    }
  }
  return bilan;
}

export async function publierTous(
  db: Executor,
  deps: SiteDeps,
  maintenant: Date = new Date(),
  surErreur: (erreur: unknown) => void = () => {},
): Promise<ResultatPublication> {
  const total: ResultatPublication = { publies: 0, effaces: 0, aBlanc: 0 };
  for (const instance of (await listInstances(db)).filter(planActionActif)) {
    try {
      const r = await publierInstance(db, instance, deps, maintenant, surErreur);
      total.publies += r.publies;
      total.effaces += r.effaces;
      total.aBlanc += r.aBlanc;
    } catch (e) {
      surErreur(e);
    }
  }
  return total;
}
