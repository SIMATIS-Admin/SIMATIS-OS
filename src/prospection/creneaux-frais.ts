import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { creneauxLibres } from '../connecteurs/google/creneaux.js';
import { freeBusy } from '../connecteurs/google/google.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import {
  creneauPasse,
  libelleCreneau,
  REFUS_CRENEAU,
  remplacerCreneaux,
} from '../mail/creneaux-cites.js';
import type { McpDeps, ToolCtx } from '../mcp/tools.js';
import { propositions } from '../propositions/schema.js';
import { connexion, google } from '../routines/outils-mcp.js';
import { attribuerCreneaux } from './redaction.js';
import { prospectionBrouillons, prospectionCampagnes } from './schema.js';
import { relierTachesFroides } from './taches-froides.js';

const FUSEAU = 'Europe/Paris';

export async function reserveDeCreneaux(
  ctx: ToolCtx,
  maintenant = new Date(),
): Promise<{ libelles: string[]; avertissement: string | null }> {
  let agenda;
  try {
    agenda = await connexion(ctx, 'agenda');
  } catch (e) {
    return { libelles: [], avertissement: e instanceof Error ? e.message : String(e) };
  }
  const calendriers = Array.isArray(agenda.reglages.calendriers)
    ? (agenda.reglages.calendriers as string[])
    : ['primary'];
  const occupe =
    agenda.fournisseur === 'fake'
      ? []
      : await freeBusy(
          await google(ctx),
          maintenant,
          new Date(maintenant.getTime() + 45 * 864e5),
          calendriers,
        );
  const creneaux = creneauxLibres(
    occupe,
    {
      // Une semaine de jours ouvrés au-delà d'une semaine : les créneaux tombent dans la fenêtre « 1 à 2 semaines ».
      nombre: 6,
      delaiJours: 5,
      plages: [
        ['09:30', '12:00'],
        ['14:00', '17:00'],
      ],
      tamponMin: typeof agenda.reglages.tamponMin === 'number' ? agenda.reglages.tamponMin : 15,
      jours: 'ouvres',
      fuseau: FUSEAU,
    },
    maintenant,
  );
  return { libelles: creneaux.map(libelleCreneau), avertissement: null };
}

type Attente = { id: string; corps: string };

// Un mail préparé qui attend trop longtemps propose des dates passées : ses créneaux sont repris dans
// l'agenda, le reste du texte ne change pas. Rend le nombre de mails mis à jour.
export async function renouvelerCreneaux(
  deps: McpDeps,
  instance: Instance,
  maintenant = new Date(),
): Promise<number> {
  const perimes = <T extends Attente>(lignes: T[]) =>
    lignes.filter((l) => creneauPasse(l.corps, maintenant) !== null);

  const { campagne, routine } = await withInstance(deps.db, instance.id, async (tx) => ({
    campagne: perimes(
      (
        await tx
          .select({ id: prospectionBrouillons.id, corps: prospectionBrouillons.corps })
          .from(prospectionBrouillons)
          .innerJoin(
            prospectionCampagnes,
            eq(prospectionCampagnes.id, prospectionBrouillons.campagneId),
          )
          .where(
            and(
              eq(prospectionBrouillons.instanceId, currentInstance),
              eq(prospectionCampagnes.statut, 'relecture'),
              inArray(prospectionBrouillons.etat, ['pret', 'a_verifier']),
              isNotNull(prospectionBrouillons.corps),
            ),
          )
      ).map((b) => ({ id: b.id, corps: b.corps ?? '' })),
    ),
    routine: perimes(
      await tx
        .select({ id: propositions.id, corps: sql<string>`${propositions.contenu}->>'corps'` })
        .from(propositions)
        .where(
          and(
            eq(propositions.instanceId, currentInstance),
            eq(propositions.type, 'email.brouillon'),
            eq(propositions.statut, 'proposee'),
          ),
        ),
    ),
  }));
  const total = campagne.length + routine.length;
  if (total === 0) return 0;

  const { libelles } = await withInstance(deps.db, instance.id, (tx) =>
    reserveDeCreneaux({ instance, tx, acteur: 'os', deps }, maintenant),
  );
  if (libelles.length === 0) return 0;
  const parMail = attribuerCreneaux(libelles, total);
  const nouveau = (m: Attente, rang: number) =>
    remplacerCreneaux(m.corps, parMail[rang] ?? [], maintenant);

  return withInstance(deps.db, instance.id, async (tx) => {
    let faits = 0;
    // Marc a pu relire, écarter ou envoyer un mail pendant la lecture de l'agenda : seul un texte
    // resté le même, et toujours en attente, est remplacé.
    for (const [i, m] of campagne.entries()) {
      const r = await tx
        .update(prospectionBrouillons)
        .set({
          corps: nouveau(m, i),
          note: sql`case when ${prospectionBrouillons.note} like ${`${REFUS_CRENEAU}%`} then null else ${prospectionBrouillons.note} end`,
          updatedAt: maintenant,
        })
        .where(
          and(
            eq(prospectionBrouillons.id, m.id),
            eq(prospectionBrouillons.corps, m.corps),
            inArray(prospectionBrouillons.etat, ['pret', 'a_verifier']),
          ),
        )
        .returning({ id: prospectionBrouillons.id });
      faits += r.length;
    }
    for (const [i, m] of routine.entries()) {
      const corps = nouveau(m, campagne.length + i);
      const r = await tx
        .update(propositions)
        .set({
          contenu: sql`jsonb_set(${propositions.contenu}, '{corps}', to_jsonb(${corps}::text))`,
          updatedAt: maintenant,
        })
        .where(
          and(
            eq(propositions.id, m.id),
            eq(propositions.statut, 'proposee'),
            sql`${propositions.contenu}->>'corps' = ${m.corps}`,
          ),
        )
        .returning({ id: propositions.id });
      faits += r.length;
    }
    return faits;
  });
}

// Passage régulier (src/app.ts) : chaque mail en attente reste relié à sa tâche et prêt à partir.
export async function entretenirMailsEnAttente(
  deps: McpDeps,
  instances: Instance[],
  signaler: (erreur: unknown, slug: string) => void = () => undefined,
): Promise<void> {
  for (const instance of instances) {
    try {
      await withInstance(deps.db, instance.id, (tx) => relierTachesFroides(tx));
      await renouvelerCreneaux(deps, instance);
    } catch (erreur) {
      signaler(erreur, instance.slug);
    }
  }
}
