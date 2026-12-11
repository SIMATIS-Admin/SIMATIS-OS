import { z } from 'zod';
import type { Executor, Tx } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { ajouterElement, modifierElement, supprimerElement } from './elements.js';
import { jour } from './saisie.js';
import { ROLES_RACI, STATUTS_ACTION, TYPES_JALON } from './schema.js';
import { chargerPlan, PlanInvalide, type PlanComplet, verifier } from './service.js';

const refAction = z
  .string()
  .regex(/^\d+\.\d+(\.\d+)?$/, 'Référence d’action attendue (par exemple 2.1)');
const texte = (max: number) => z.string().trim().min(1).max(max);
const numeroChantier = z.number().int().min(1).max(999);

// Ce que Claude peut proposer : un jeu fermé de changements, désignant les éléments par leur référence.
// Rien d'autre n'existe : pas de suppression de chantier, pas de changement de statut du plan.
export const operationSchema = z.discriminatedUnion('op', [
  z
    .object({
      op: z.literal('decaler'),
      action: refAction.optional(),
      chantier: numeroChantier.optional(),
      mois: z.number().int().min(-24).max(24).optional(),
      jours: z.number().int().min(-366).max(366).optional(),
    })
    .refine((o) => (o.action === undefined) !== (o.chantier === undefined), {
      message: 'Désignez une action ou un chantier, pas les deux',
    })
    .refine((o) => (o.mois ?? 0) !== 0 || (o.jours ?? 0) !== 0, {
      message: 'Indiquez de combien décaler',
    }),
  z.object({ op: z.literal('ajouter_chantier'), titre: texte(200) }),
  z
    .object({
      op: z.literal('ajouter_action'),
      chantier: numeroChantier.optional(),
      parent: refAction.optional(),
      titre: texte(200),
      livrable: texte(500).optional(),
      debut: jour.optional(),
      fin: jour.optional(),
      continue: z.boolean().optional(),
    })
    .refine((o) => (o.chantier === undefined) !== (o.parent === undefined), {
      message: 'Désignez un chantier ou une action parente, pas les deux',
    }),
  z
    .object({
      op: z.literal('modifier_action'),
      ref: refAction,
      titre: texte(200).optional(),
      livrable: texte(500).optional(),
      debut: jour.optional(),
      fin: jour.optional(),
      continue: z.boolean().optional(),
      statut: z.enum(STATUTS_ACTION).optional(),
    })
    .refine(
      (o) => Object.entries(o).some(([k, v]) => k !== 'op' && k !== 'ref' && v !== undefined),
      { message: 'Rien à modifier' },
    ),
  z.object({ op: z.literal('supprimer_action'), ref: refAction }),
  z.object({
    op: z.literal('ajouter_jalon'),
    libelle: texte(200),
    date: jour,
    type: z.enum(TYPES_JALON).optional(),
    action: refAction.optional(),
  }),
  z.object({ op: z.literal('supprimer_jalon'), libelle: texte(200), date: jour.optional() }),
  z.object({
    op: z.literal('assigner'),
    action: refAction,
    acteur: texte(200),
    role: z.enum(ROLES_RACI),
  }),
]);
export type Operation = z.input<typeof operationSchema>;
type Op = z.output<typeof operationSchema>;

const JOUR = 864e5;
const jourDe = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// Un jour décalé de `mois` mois (même quantième, ramené au dernier jour d'un mois plus court), puis de
// `jours` jours.
export function decalerDate(date: string, mois: number, jours: number): string {
  const [a, m, j] = date.split('-').map(Number) as [number, number, number];
  const dernier = new Date(Date.UTC(a, m - 1 + mois + 1, 0)).getUTCDate();
  return jourDe(Date.UTC(a, m - 1 + mois, Math.min(j, dernier)) + jours * JOUR);
}

const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 && mot !== 'mois' ? 's' : ''}`;
const duree = (mois: number, jours: number) => {
  const m = Math.abs(mois);
  const j = Math.abs(jours);
  return [m ? pluriel(m, 'mois') : '', j ? pluriel(j, 'jour') : ''].filter(Boolean).join(' et ');
};

const trouverAction = (c: PlanComplet, ref: string) => {
  const a = c.actions.find((x) => x.ref === ref);
  if (!a) throw new PlanInvalide(`Action ${ref} introuvable dans le plan.`);
  return a;
};
const trouverChantier = (c: PlanComplet, numero: number) => {
  const ch = c.chantiers.find((x) => x.numero === numero);
  if (!ch) throw new PlanInvalide(`Chantier ${numero} introuvable dans le plan.`);
  return ch;
};

// Le changement en français, avec les titres du plan : c'est ce que Marc lit avant d'appliquer.
export function decrire(o: Op, c: PlanComplet): string {
  const titreAction = (ref: string) => {
    const a = c.actions.find((x) => x.ref === ref);
    return a ? `${ref} « ${a.titre} »` : ref;
  };
  switch (o.op) {
    case 'decaler': {
      const mois = o.mois ?? 0;
      const jours = o.jours ?? 0;
      const sens = mois < 0 || (mois === 0 && jours < 0) ? 'plus tôt' : 'plus tard';
      const cible = o.action
        ? `l’action ${titreAction(o.action)}`
        : `le chantier ${o.chantier} « ${c.chantiers.find((x) => x.numero === o.chantier)?.titre ?? '?'} »`;
      return `Décaler ${cible} de ${duree(mois, jours)} ${sens}`;
    }
    case 'ajouter_chantier':
      return `Ajouter le chantier « ${o.titre} »`;
    case 'ajouter_action':
      return o.parent
        ? `Ajouter la sous-action « ${o.titre} » sous l’action ${titreAction(o.parent)}`
        : `Ajouter l’action « ${o.titre} » au chantier ${o.chantier}`;
    case 'modifier_action':
      return `Modifier l’action ${titreAction(o.ref)}`;
    case 'supprimer_action':
      return `Supprimer l’action ${titreAction(o.ref)}`;
    case 'ajouter_jalon':
      return `Ajouter le jalon « ${o.libelle} » le ${o.date}`;
    case 'supprimer_jalon':
      return `Supprimer le jalon « ${o.libelle} »`;
    case 'assigner':
      return `Confier l’action ${titreAction(o.action)} à ${o.acteur} (${o.role})`;
  }
}

// Les références d'une proposition doivent exister maintenant dans le plan (sauf celles que la
// proposition crée elle-même, qu'on ne peut pas prévoir : on s'en tient aux opérations qui ne créent rien).
export function referencesInconnues(ops: Op[], c: PlanComplet): string[] {
  const inconnues: string[] = [];
  const action = (ref: string | undefined) => {
    if (ref && !c.actions.some((a) => a.ref === ref)) inconnues.push(`action ${ref}`);
  };
  for (const o of ops) {
    if (o.op === 'decaler') {
      action(o.action);
      if (o.chantier && !c.chantiers.some((x) => x.numero === o.chantier))
        inconnues.push(`chantier ${o.chantier}`);
    } else if (o.op === 'modifier_action' || o.op === 'supprimer_action') action(o.ref);
  }
  return inconnues;
}

const STATUTS = {
  a_venir: 'à venir',
  en_cours: 'en cours',
  faite: 'faite',
  bloquee: 'bloquée',
  abandonnee: 'abandonnée',
};

// Le plan en texte, pour que Claude le lise : références, dates, responsables, jalons.
export function rendrePlanTexte(c: PlanComplet): string {
  const L: string[] = [];
  L.push(
    `Plan « ${c.plan.titre} » (${c.plan.nature}, ${c.plan.statut}). Démarrage : ${c.plan.demarrage ?? 'non fixé'}.`,
  );
  L.push(`Acteurs : ${c.acteurs.map((a) => `${a.libelle} (${a.camp})`).join(', ') || 'aucun'}`);
  const qui = (actionId: string) =>
    c.responsabilites
      .filter((r) => r.actionId === actionId)
      .map((r) => `${r.role} : ${c.acteurs.find((a) => a.id === r.acteurId)?.libelle ?? '?'}`)
      .join(' ; ');
  const ligne = (a: PlanComplet['actions'][number], retrait: string) =>
    `${retrait}${a.ref} | ${a.titre} | ${a.debut ?? '?'} → ${a.continue ? 'continue' : (a.fin ?? '?')} | ${
      a.statut === 'a_venir' ? 'a_venir' : (STATUTS[a.statut as keyof typeof STATUTS] ?? a.statut)
    } | ${qui(a.id)}${a.livrable ? ` | livrable : ${a.livrable}` : ''}`;
  for (const ch of [...c.chantiers].sort((x, y) => x.numero - y.numero)) {
    L.push('', `Chantier ${ch.numero} — ${ch.titre}`);
    for (const a of c.actions.filter((x) => x.chantierId === ch.id && !x.parentId)) {
      L.push(ligne(a, '  '));
      for (const s of c.actions.filter((x) => x.parentId === a.id)) L.push(ligne(s, '    '));
    }
  }
  if (c.jalons.length > 0) {
    L.push('', 'Jalons :');
    for (const j of [...c.jalons].sort((x, y) => x.date.localeCompare(y.date))) {
      const a = j.actionId ? c.actions.find((x) => x.id === j.actionId) : undefined;
      L.push(`${j.date} — ${j.libelle} (${j.type})${a ? ` [action ${a.ref}]` : ''}`);
    }
  }
  return L.join('\n');
}

const TERMINEES = ['faite', 'abandonnee'];

async function appliquerUne(
  tx: Tx,
  instance: Instance,
  planId: string,
  o: Op,
  raison?: string,
): Promise<void> {
  const pourquoi = { raison };
  const c = await chargerPlan(tx, instance.id, planId);
  switch (o.op) {
    case 'decaler': {
      const racine = o.action ? trouverAction(c, o.action) : null;
      const chantier = o.chantier ? trouverChantier(c, o.chantier) : null;
      const cibles = c.actions.filter(
        (a) =>
          (racine
            ? a.id === racine.id || a.parentId === racine.id
            : a.chantierId === chantier!.id) && !TERMINEES.includes(a.statut),
      );
      if (cibles.length === 0)
        throw new PlanInvalide('Rien à décaler : tout est déjà fait ou abandonné.');
      const mois = o.mois ?? 0;
      const jours = o.jours ?? 0;
      for (const a of cibles) {
        const patch: Record<string, string> = {};
        if (a.debut) patch.debut = decalerDate(a.debut, mois, jours);
        if (a.fin) patch.fin = decalerDate(a.fin, mois, jours);
        if (Object.keys(patch).length > 0)
          await modifierElement(tx, instance, planId, 'actions', a.id, patch, pourquoi);
      }
      const ids = new Set(cibles.map((a) => a.id));
      for (const j of c.jalons.filter((x) => x.actionId && ids.has(x.actionId)))
        await modifierElement(
          tx,
          instance,
          planId,
          'jalons',
          j.id,
          {
            date: decalerDate(j.date, mois, jours),
          },
          pourquoi,
        );
      return;
    }
    case 'ajouter_chantier':
      await ajouterElement(tx, instance, planId, 'chantiers', { titre: o.titre }, pourquoi);
      return;
    case 'ajouter_action': {
      const lien = o.parent
        ? { parentId: trouverAction(c, o.parent).id }
        : { chantierId: trouverChantier(c, o.chantier!).id };
      await ajouterElement(
        tx,
        instance,
        planId,
        'actions',
        {
          ...lien,
          titre: o.titre,
          ...(o.livrable ? { livrable: o.livrable } : {}),
          ...(o.debut ? { debut: o.debut } : {}),
          ...(o.fin ? { fin: o.fin } : {}),
          ...(o.continue !== undefined ? { continue: o.continue } : {}),
        },
        pourquoi,
      );
      return;
    }
    case 'modifier_action': {
      const { ref, ...patch } = { ...o, op: undefined };
      await modifierElement(
        tx,
        instance,
        planId,
        'actions',
        trouverAction(c, ref).id,
        patch,
        pourquoi,
      );
      return;
    }
    case 'supprimer_action': {
      const a = trouverAction(c, o.ref);
      if (c.actions.some((x) => x.parentId === a.id))
        throw new PlanInvalide(`L’action ${o.ref} a des sous-actions : supprimez-les d’abord.`);
      await supprimerElement(tx, instance, planId, 'actions', a.id, pourquoi);
      return;
    }
    case 'ajouter_jalon':
      await ajouterElement(
        tx,
        instance,
        planId,
        'jalons',
        {
          libelle: o.libelle,
          date: o.date,
          ...(o.type ? { type: o.type } : {}),
          ...(o.action ? { actionId: trouverAction(c, o.action).id } : {}),
        },
        pourquoi,
      );
      return;
    case 'supprimer_jalon': {
      const trouves = c.jalons.filter(
        (j) =>
          j.libelle.toLowerCase() === o.libelle.toLowerCase() && (!o.date || j.date === o.date),
      );
      if (trouves.length === 0) throw new PlanInvalide(`Jalon « ${o.libelle} » introuvable.`);
      if (trouves.length > 1)
        throw new PlanInvalide(`Plusieurs jalons « ${o.libelle} » : précisez la date.`);
      await supprimerElement(tx, instance, planId, 'jalons', trouves[0]!.id, pourquoi);
      return;
    }
    case 'assigner': {
      const acteur = c.acteurs.find((a) => a.libelle.toLowerCase() === o.acteur.toLowerCase());
      if (!acteur) throw new PlanInvalide(`Acteur « ${o.acteur} » introuvable dans le plan.`);
      await ajouterElement(
        tx,
        instance,
        planId,
        'responsabilites',
        {
          actionId: trouverAction(c, o.action).id,
          acteurId: acteur.id,
          role: o.role,
        },
        pourquoi,
      );
      return;
    }
  }
}

// Applique les changements choisis, dans l'ordre, en une seule transaction : le premier qui échoue
// annule tout, le plan n'est jamais à moitié modifié.
export async function appliquerOperations(
  db: Executor,
  instance: Instance,
  planId: string,
  ops: Op[],
  raison?: string,
): Promise<void> {
  verifier(instance);
  await withInstance(db, instance.id, async (tx) => {
    for (const o of ops) await appliquerUne(tx, instance, planId, o, raison);
  });
}
