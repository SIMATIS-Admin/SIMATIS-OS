// L'agenda tel que le cockpit le compte : celui de Marc, plus les rendez-vous créés dans l'OS qu'il
// n'a pas reçus (copie refusée, simulation, agenda non connecté). Le jour et la semaine lisent ici.
import { and, eq, gt, inArray, like, lt, ne } from 'drizzle-orm';
import { memesRendezVous } from '../agenda/memes.js';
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
  deps: CockpitDeps,
  { debut, fin, maintenant }: { debut: Date; fin: Date; maintenant: Date },
): Promise<
  Pick<Awaited<ReturnType<typeof rendezVous>>, 'rdv' | 'etat'> & {
    // Espace de chaque rendez-vous créé dans l'OS : sa fiche ne s'ouvre que là.
    espaces: Map<string, string>;
  }
> {
  const { rdv, etat } = await rendezVous(db, propre, deps, {
    debut,
    fin,
    maintenant,
    pilote: true,
  });
  // La copie dans l'agenda porte l'identifiant de l'OS : déplacée à la main, c'est son heure qui compte.
  const connus = new Set(rdv.map((e) => e.id));
  const copies = [...connus].filter((id) => id.startsWith('os:'));
  const espaces = new Map<string, string>();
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
      if (copies.length > 0)
        for (const { eventId } of await tx
          .select({ eventId: tableRendezVous.eventId })
          .from(tableRendezVous)
          .where(
            and(
              eq(tableRendezVous.instanceId, currentInstance),
              inArray(tableRendezVous.eventId, copies),
            ),
          ))
          espaces.set(eventId, instance.slug);
      for (const l of lignes)
        if (l.debut && l.fin && !connus.has(l.eventId)) {
          espaces.set(l.eventId, instance.slug);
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
        }
    });
  // Relié par un lien, l'agenda d'un mandat les montre sous un autre identifiant : le leur ouvre leur
  // fiche.
  const memes = await memesRendezVous(
    db,
    [propre, ...perimetre],
    deLOs.map((e) => e.id),
  );
  const doubles = new Set([...memes].flatMap(([id, tous]) => tous.filter((m) => m !== id)));
  return {
    rdv: [...rdv.filter((e) => !doubles.has(e.id)), ...deLOs].sort(
      (a, b) => a.debut.getTime() - b.debut.getTime(),
    ),
    etat,
    espaces,
  };
}
