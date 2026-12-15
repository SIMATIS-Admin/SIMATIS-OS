import { and, eq, isNull, lte } from 'drizzle-orm';
import { evenements, type Evenement, type GoogleOptions } from '../connecteurs/google/google.js';
import { parseReglages } from '../connecteurs/hubspot/reglages.js';
import { connexions } from '../connexions/schema.js';
import { writeVia, type ConnexionDeps } from '../connexions/service.js';
import { opportunites, taches } from '../crm/schema.js';
import { CrmIndisponible } from '../crm/service.js';
import { copieEnLectureSeule, MESSAGE_LECTURE_SEULE } from '../crm/source.js';
import type { Executor } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { logEvent } from '../journal/service.js';
import { avancerActionDeTache } from '../plan-action/taches.js';
import { loadInstanceSecrets } from '../secrets.js';
import { zoned } from '../connecteurs/google/creneaux.js';
import {
  compterRdvTenus,
  compterRealisees,
  decaler,
  jourDe,
  rdvDuJour,
  situation,
} from './realisees.js';

const FUSEAU = 'Europe/Paris';

// Meetings between two instants, from the instance's agenda (empty when it is not connected).
export async function rendezVous(
  instance: Instance,
  agenda: { fournisseur: string; reglages: Record<string, unknown> } | undefined,
  deps: ConnexionDeps,
  debut: Date,
  fin: Date,
  options: GoogleOptions = {},
): Promise<{ rdv: Evenement[]; etat: 'ok' | 'non_configure' | 'erreur'; erreur?: string }> {
  if (agenda?.fournisseur !== 'google-agenda') return { rdv: [], etat: 'non_configure' };
  try {
    const calendriers = Array.isArray(agenda.reglages.calendriers)
      ? (agenda.reglages.calendriers as string[])
      : ['primary'];
    const rdv = await evenements(
      { instance, secrets: await loadInstanceSecrets(deps.secretsDir, instance.slug) },
      debut,
      fin,
      calendriers,
      options,
    );
    return { rdv, etat: 'ok' };
  } catch (error) {
    return {
      rdv: [],
      etat: 'erreur',
      erreur: error instanceof Error ? error.message : String(error),
    };
  }
}

// "Your day": counts of open tasks overdue and due today (Paris days), today's meetings,
// and the recent activity (tasks done, meetings held).
export async function getBrief(
  db: Executor,
  instance: Instance,
  deps: ConnexionDeps,
  maintenant = new Date(),
) {
  const data = await withInstance(db, instance.id, async (tx) => {
    const finJour = zoned(decaler(jourDe(maintenant, FUSEAU), 1), '00:00', FUSEAU);
    const ouvertes = await tx
      .select({ canal: taches.canal, echeance: taches.echeance })
      .from(taches)
      .where(
        and(
          eq(taches.instanceId, currentInstance),
          isNull(taches.faitAt),
          lte(taches.echeance, finJour),
        ),
      );
    const faites = await tx
      .select({ canal: taches.canal, faitAt: taches.faitAt })
      .from(taches)
      .where(eq(taches.instanceId, currentInstance));
    const conn = await tx
      .select({
        kind: connexions.kind,
        fournisseur: connexions.fournisseur,
        reglages: connexions.reglages,
      })
      .from(connexions)
      .where(eq(connexions.instanceId, currentInstance));
    return { ouvertes, faites, conn };
  });

  const retard = data.ouvertes.filter(
    (t) => situation(t.echeance, maintenant, FUSEAU) === 'retard',
  ).length;
  const jour = { email: 0, appel: 0, autre: 0, total: 0 };
  for (const t of data.ouvertes) {
    if (situation(t.echeance, maintenant, FUSEAU) !== 'jour') continue;
    if (t.canal === 'email') jour.email += 1;
    else if (t.canal === 'appel') jour.appel += 1;
    else jour.autre += 1;
    jour.total += 1;
  }

  const crm = data.conn.find((c) => c.kind === 'crm');
  const agenda = data.conn.find((c) => c.kind === 'agenda');
  const auj = jourDe(maintenant, FUSEAU);
  // One read covers both today's meetings and the 30 days of meetings held.
  const { rdv, etat, erreur } = await rendezVous(
    instance,
    agenda,
    deps,
    zoned(decaler(auj, -29), '00:00', FUSEAU),
    zoned(decaler(auj, 1), '00:00', FUSEAU),
  );
  return {
    source: crm?.fournisseur === 'hubspot' ? 'hubspot' : 'natif',
    aFaire: { retard, jour },
    rdv: rdvDuJour(rdv, maintenant, FUSEAU),
    rdvEtat: etat,
    ...(erreur ? { rdvErreur: erreur } : {}),
    realisees: compterRealisees(data.faites, maintenant, FUSEAU),
    rdvTenus: etat === 'ok' ? compterRdvTenus(rdv, maintenant, FUSEAU) : null,
  };
}

// "Mark done": on the copy, and in the instance's CRM when the task comes from it.
export async function marquerFait(
  db: Executor,
  instance: Instance,
  id: string,
  deps: ConnexionDeps,
  maintenant = new Date(),
) {
  return withInstance(db, instance.id, async (tx) => {
    const [tache] = await tx
      .select()
      .from(taches)
      .where(and(eq(taches.instanceId, currentInstance), eq(taches.id, id)));
    if (!tache) return null;
    if (tache.faitAt) return { tache, simulation: false };
    // Cochée ici seulement, la copie d'un autre CRM se rouvrirait à la synchronisation suivante.
    if (copieEnLectureSeule(tache.source)) throw new CrmIndisponible(MESSAGE_LECTURE_SEULE);

    let simulation = false;
    if (tache.source === 'hubspot') {
      const [crm] = await tx
        .select({ reglages: connexions.reglages })
        .from(connexions)
        .where(and(eq(connexions.instanceId, currentInstance), eq(connexions.kind, 'crm')));
      if (parseReglages(crm?.reglages).sens === 'lecture') {
        throw new CrmIndisponible(
          'CRM en lecture seule : marquez la tâche faite dans HubSpot, elle remontera à la prochaine synchronisation.',
        );
      }
      try {
        const result = await writeVia(
          tx,
          instance,
          'crm',
          { op: 'task.complete', data: { tacheId: tache.id } },
          deps,
        );
        simulation = result.simulation;
      } catch (error) {
        throw new CrmIndisponible(
          `Refusé par HubSpot : ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    const [row] = await tx
      .update(taches)
      .set({ faitAt: maintenant, updatedAt: maintenant })
      .where(eq(taches.id, tache.id))
      .returning();
    await avancerActionDeTache(tx, tache);
    if (tache.opportuniteId)
      await tx
        .update(opportunites)
        .set({ derniereActivite: maintenant })
        .where(
          and(
            eq(opportunites.instanceId, currentInstance),
            eq(opportunites.id, tache.opportuniteId),
          ),
        );
    await logEvent(tx, {
      acteur: 'pilote',
      action: `Tâche marquée faite : ${tache.titre}${simulation ? ' (simulation : HubSpot inchangé)' : ''}`,
      niveau: 'L2',
    });
    return { tache: row ?? tache, simulation };
  });
}
