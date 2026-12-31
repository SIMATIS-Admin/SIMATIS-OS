import { and, asc, desc, eq, gt, isNull, lt, ne, notExists, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { zoned } from '../connecteurs/google/creneaux.js';
import type { Tx } from '../db.js';
import { rendezVous as fiches } from '../crm/schema.js';
import { currentInstance } from '../db/columns.js';
import { enTexte } from '../mail/en-texte.js';
import { decaler, jourDe } from '../pilotage/realisees.js';
import { SOURCE_RDV_LIBRE } from '../visio/enregistrement.js';
import { horsAgenda } from './ecran.js';
import { PARIS } from './fuseau.js';
import { visibleDe } from './gestes.js';
import { agendaEvenements, agendas } from './schema.js';

export type AgendaPeriode = {
  agendas: { nom: string; retireLe: string | null; enPanne: boolean }[];
  rendezVous: {
    // Heure de Paris ; pour une journée entière, des dates, la fin étant comprise.
    debut: string;
    fin: string;
    journee: boolean;
    titre: string;
    lieu: string | null;
    description: string | null;
    visio: boolean;
    agenda: string;
  }[];
};

const DESCRIPTION_MAX = 500;
const resume = (description: string | null): string | null => {
  const texte = enTexte(description ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return texte.length > DESCRIPTION_MAX ? `${texte.slice(0, DESCRIPTION_MAX - 1)}…` : texte || null;
};
export const aParis = (d: Date) => d.toLocaleString('sv-SE', { timeZone: PARIS }).slice(0, 16);

// Ce que Marc avait, ou a, à son agenda sur une période (jours compris). Contrairement aux autres
// lectures, un agenda retiré compte jusqu'à son retrait : le mois où un compte ferme, les rendez-vous
// déjà tenus ne sont plus que là.
export async function lirePeriode(
  tx: Tx,
  { du, au }: { du: string; au: string },
): Promise<AgendaPeriode> {
  const [e, a] = [agendaEvenements, agendas];
  const [connu, actuel] = [alias(agendaEvenements, 'connu'), alias(agendas, 'actuel')];
  const compte = and(
    eq(a.instanceId, currentInstance),
    eq(a.suivi, true),
    // Les jours fériés ne sont pas des rendez-vous.
    ne(a.genre, 'feries'),
  );
  // Supprimé, déplacé ou décliné dans un agenda actuel : l'ancienne copie, elle, n'en sait rien.
  const inconnuDesActuels = notExists(
    tx
      .select({ un: sql`1` })
      .from(connu)
      .innerJoin(actuel, eq(actuel.id, connu.agendaId))
      .where(
        and(
          eq(connu.instanceId, currentInstance),
          eq(actuel.suivi, true),
          isNull(actuel.supprimeLe),
          or(
            eq(connu.eventId, e.eventId),
            and(eq(connu.uid, e.uid), eq(connu.occurrence, e.occurrence)),
          ),
        ),
      ),
  );
  const [debut, fin] = [zoned(du, '00:00', PARIS), zoned(decaler(au, 1), '00:00', PARIS)];
  const lignes = await tx
    .select({ e, a })
    .from(e)
    .innerJoin(a, eq(a.id, e.agendaId))
    .where(
      and(
        eq(e.instanceId, currentInstance),
        compte,
        isNull(e.supprimeLe),
        or(isNull(e.maReponse), ne(e.maReponse, 'non')),
        gt(e.fin, debut),
        lt(e.debut, fin),
        or(isNull(a.supprimeLe), inconnuDesActuels),
      ),
    )
    // De deux copies du même rendez-vous, la première compte : les agendas actuels (sans date de
    // retrait), le principal en tête, ceux des autres ensuite.
    .orderBy(
      desc(a.supprimeLe),
      desc(a.principal),
      asc(sql`${a.sorte} = 'relie'`),
      asc(sql`lower(${a.nom})`),
    );
  const dansLOs = await tx
    .select()
    .from(fiches)
    .where(
      and(
        horsAgenda(tx),
        ne(fiches.source, SOURCE_RDV_LIBRE),
        gt(fiches.fin, debut),
        lt(fiches.debut, fin),
      ),
    );

  const actuels = await tx
    .select()
    .from(a)
    .where(and(compte, isNull(a.supprimeLe)));
  const lus = new Map(actuels.map((x) => [x.id, x]));
  const nomDe = (x: (typeof actuels)[number]) => x.nomChoisi ?? x.nom;
  const vus = new Set<string>();
  const trouves = lignes.flatMap(({ e: l, a: agenda }) => {
    const meme = `${l.uid}\n${l.occurrence}`;
    if (vus.has(meme) || vus.has(l.eventId)) return [];
    lus.set(agenda.id, agenda);
    // Après le retrait, l'ancienne copie ne sait plus ce qui a eu lieu : l'agenda est cité, sans plus.
    if (agenda.supprimeLe && l.debut >= agenda.supprimeLe) return [];
    vus.add(meme).add(l.eventId);
    return [{ ...l, agenda: nomDe(agenda) }];
  });
  const rendezVous = [
    ...trouves,
    ...dansLOs.map((r) => ({ ...visibleDe(r), agenda: 'SIMATIS OS' })),
  ]
    .sort((x, y) => x.debut.getTime() - y.debut.getTime())
    .map((l) => ({
      debut: l.journee ? jourDe(l.debut) : aParis(l.debut),
      fin: l.journee ? jourDe(new Date(l.fin.getTime() - 1)) : aParis(l.fin),
      journee: l.journee,
      titre: l.titre || '(sans titre)',
      lieu: l.lieu,
      description: resume(l.description),
      visio: l.lienVisio !== null,
      agenda: l.agenda,
    }));
  return {
    agendas: [...lus.values()]
      .map((x) => ({
        nom: nomDe(x),
        retireLe: x.supprimeLe && jourDe(x.supprimeLe),
        enPanne: !x.supprimeLe && x.erreur !== null,
      }))
      .sort((x, y) => x.nom.localeCompare(y.nom, 'fr')),
    rendezVous,
  };
}
