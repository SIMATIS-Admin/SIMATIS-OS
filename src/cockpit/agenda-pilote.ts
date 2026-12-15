// L'agenda tel que le cockpit le compte : Google, plus les rendez-vous créés dans l'OS que Google
// n'a pas reçus (copie refusée, simulation, agenda non connecté). Le jour et la semaine lisent ici.
import { and, eq, gt, like, lt, ne } from 'drizzle-orm';
import type { Evenement } from '../connecteurs/google/google.js';
import { rendezVous as tableRendezVous } from '../crm/schema.js';
import type { Executor } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { rendezVous } from '../pilotage/brief.js';
import { SOURCE_RDV_LIBRE } from '../visio/enregistrement.js';
import type { CockpitDeps } from './service.js';

export async function agendaDuPilote(
  db: Executor,
  propre: Instance,
  perimetre: Instance[],
  agenda: Parameters<typeof rendezVous>[1],
  deps: CockpitDeps,
  debut: Date,
  fin: Date,
): Promise<Pick<Awaited<ReturnType<typeof rendezVous>>, 'rdv' | 'etat'>> {
  const { rdv, etat } = await rendezVous(propre, agenda, deps, debut, fin, {
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
    tempsDuPilote: true,
  });
  // La copie Google porte l'identifiant de l'OS : déplacée à la main, c'est son heure qui compte.
  const connus = new Set(rdv.map((e) => e.id));
  const deLOs: Evenement[] = [];
  for (const instance of perimetre)
    await withInstance(db, instance.id, async (tx) => {
      const lignes = await tx
        .select()
        .from(tableRendezVous)
        .where(
          and(
            eq(tableRendezVous.instanceId, currentInstance),
            like(tableRendezVous.eventId, 'os:%'),
            ne(tableRendezVous.statut, 'ignore'),
            // Un enregistrement lancé hors agenda a une fin supposée : il n'occupe pas d'heure prévue.
            ne(tableRendezVous.source, SOURCE_RDV_LIBRE),
            gt(tableRendezVous.fin, debut),
            lt(tableRendezVous.debut, fin),
          ),
        );
      for (const l of lignes)
        if (l.debut && l.fin && !connus.has(l.eventId))
          deLOs.push({
            id: l.eventId,
            titre: l.titre,
            debut: l.debut,
            fin: l.fin,
            lieu: l.lieu,
            participants: l.participants,
            journee: false,
            agenda: 'os',
            couleur: null,
            lien: null,
          });
    });
  return { rdv: [...rdv, ...deLOs].sort((a, b) => a.debut.getTime() - b.debut.getTime()), etat };
}
