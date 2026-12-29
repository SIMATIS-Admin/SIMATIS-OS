import { and, asc, desc, eq, gt, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { Evenement } from '../connecteurs/google/google.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { jourDe } from '../pilotage/realisees.js';
import { agendaEvenements, agendas } from './schema.js';

// Une journée entière est une date : minuit en heure universelle, comme partout dans l'OS.
const enDate = (d: Date) => new Date(`${jourDe(d)}T00:00:00Z`);

// Les événements entre deux instants, au format que l'OS lit depuis toujours.
// `pilote` : son temps. Les copies de rendez-vous créés dans l'OS y sont, les invitations déclinées non.
export async function lireEvenements(
  tx: Tx,
  {
    du,
    au,
    agendas: lesquels,
    pilote = false,
  }: { du: Date; au: Date; agendas: 'suivis' | 'affiches'; pilote?: boolean },
): Promise<Evenement[]> {
  const e = agendaEvenements;
  const lignes = await tx
    .select({ e, cle: agendas.cle, principal: agendas.principal })
    .from(e)
    .innerJoin(agendas, eq(agendas.id, e.agendaId))
    .where(
      and(
        eq(e.instanceId, currentInstance),
        isNull(e.supprimeLe),
        isNull(agendas.supprimeLe),
        eq(lesquels === 'suivis' ? agendas.suivi : agendas.affiche, true),
        gt(e.fin, du),
        lt(e.debut, au),
        pilote ? or(isNull(e.maReponse), ne(e.maReponse, 'non')) : isNull(e.idOs),
      ),
    )
    .orderBy(asc(e.debut), desc(agendas.principal), asc(sql`lower(${agendas.nom})`));
  const vus = new Set<string>();
  return lignes.flatMap(({ e: l, cle, principal }) => {
    const meme = `${l.uid}\n${l.occurrence}`;
    if (vus.has(meme)) return [];
    vus.add(meme);
    return [
      {
        id: l.eventId,
        debut: l.journee ? enDate(l.debut) : l.debut,
        fin: l.journee ? enDate(l.fin) : l.fin,
        titre: l.titre || '(sans titre)',
        lieu: l.lieu,
        participants: l.invites.map((i) => i.adresse),
        journee: l.journee,
        agenda: principal ? 'primary' : cle,
        couleur: l.couleur,
        lien: l.lien,
        recurrent: l.occurrence !== '',
        visio: l.lienVisio !== null,
      },
    ];
  });
}
