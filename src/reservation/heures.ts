import { and, eq, gt, inArray, isNull, lt } from 'drizzle-orm';
import { heuresPrises } from '../agenda/acces.js';
import { estAlsaceMoselle } from '../agenda/choix.js';
import { feriesEntre } from '../agenda/feries.js';
import { agendaEvenements, agendas } from '../agenda/schema.js';
import { tousLesCreneaux, type Intervalle } from '../connecteurs/google/creneaux.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { jourDe } from '../pilotage/realisees.js';
import { propositions } from '../propositions/schema.js';
import { debutDe, finDe, REGLES, type DemandeRdv } from './demande.js';

export const A_CONFIRMER = 'reservation.confirmer';
const JOUR = 86_400_000;

// Les noms que porte, dans l'agenda, le rendez-vous d'une demande : Google refuse les tirets et ajoute
// son domaine.
export const uidsDe = (id: string) => [id, `${id.replaceAll('-', '')}@google.com`];

type Periode = { du: Date; au: Date };

const ABSENCE =
  /(?<!\p{L})(?:cong[ée]s?|vacances(?!\s+scolaires)|absente?|absence|rtt|repos|off)(?!\p{L})/iu;

// Une journée entière est « disponible » d'office dans les calendriers. Pour des congés, la page
// confirmerait un rendez-vous pendant l'absence de Marc.
async function absences(tx: Tx, { du, au }: Periode): Promise<Intervalle[]> {
  const e = agendaEvenements;
  const lus = await tx
    .select({ titre: e.titre, debut: e.debut, fin: e.fin })
    .from(e)
    .innerJoin(agendas, eq(agendas.id, e.agendaId))
    .where(
      and(
        eq(e.instanceId, currentInstance),
        eq(agendas.suivi, true),
        inArray(agendas.sorte, ['moi', 'os']),
        isNull(agendas.supprimeLe),
        isNull(e.supprimeLe),
        eq(e.journee, true),
        eq(e.occupe, false),
        gt(e.fin, du),
        lt(e.debut, au),
      ),
    );
  return lus.filter(({ titre }) => ABSENCE.test(titre));
}

// Une demande suspecte garde son heure un jour, le temps que Marc tranche.
async function enAttente(tx: Tx, maintenant: Date): Promise<Intervalle[]> {
  const lues = await tx
    .select({ contenu: propositions.contenu })
    .from(propositions)
    .where(
      and(
        eq(propositions.instanceId, currentInstance),
        eq(propositions.type, A_CONFIRMER),
        eq(propositions.statut, 'proposee'),
        gt(propositions.createdAt, new Date(maintenant.getTime() - JOUR)),
      ),
    );
  return lues.map(({ contenu }) => {
    const d = contenu as DemandeRdv;
    return { debut: debutDe(d), fin: finDe(d) };
  });
}

// Un vrai chevauchement. La marge sert à proposer une heure, pas à la refuser ; une demande suspecte,
// elle, n'a encore rien pris.
export async function estPrise(tx: Tx, d: DemandeRdv): Promise<boolean> {
  const periode = { du: debutDe(d), au: finDe(d) };
  const occupees = [
    ...(await heuresPrises(tx, { ...periode, sauf: uidsDe(d.id) })),
    ...(await absences(tx, periode)),
  ];
  return occupees.length > 0;
}

// Tout ce que la page propose.
export async function heuresLibres(tx: Tx, tamponMin: number, maintenant: Date): Promise<Date[]> {
  // La marge d'un rendez-vous voisin compte aussi au bord de la période.
  const periode = {
    du: maintenant,
    au: new Date(maintenant.getTime() + (REGLES.horizonJours + 1) * JOUR),
  };
  const feries = await tx
    .select({ cle: agendas.cle })
    .from(agendas)
    .where(
      and(
        eq(agendas.instanceId, currentInstance),
        eq(agendas.genre, 'feries'),
        isNull(agendas.supprimeLe),
      ),
    );
  const fermes = feriesEntre(jourDe(periode.du), jourDe(periode.au), feries.some(estAlsaceMoselle));
  return tousLesCreneaux(
    [
      ...(await heuresPrises(tx, periode)),
      ...(await absences(tx, periode)),
      ...(await enAttente(tx, maintenant)),
    ],
    { ...REGLES, tamponMin, sauf: new Set(fermes.map((f) => f.jour)) },
    maintenant,
  );
}
