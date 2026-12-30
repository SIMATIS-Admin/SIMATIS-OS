import { and, desc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { agendaPrincipal } from './ecrivain.js';
import { agendaEvenements, agendas, type Agenda, type LigneEvenement } from './schema.js';

type Vu = Pick<LigneEvenement, 'uid' | 'fin' | 'organisateur'>;

// L'import dans un nouveau compte donne aux événements une nouvelle identité. Leurs invités, eux,
// connaissent celle de Google : l'OS la retrouve dans ce qu'il garde de l'ancien agenda. Null quand
// l'événement n'en vient pas, ou qu'il est déjà dans l'agenda principal.
export async function chezGoogle(tx: Tx, e: Pick<Vu, 'uid'>, agenda: Agenda) {
  if (agenda.fournisseur !== 'infomaniak' || agenda.sorte !== 'moi' || agenda.principal)
    return null;
  const copie = alias(agendaEvenements, 'copie');
  const [ancien] = await tx
    .select({ uid: agendaEvenements.uid, organisateur: agendaEvenements.organisateur })
    .from(agendaEvenements)
    .innerJoin(agendas, eq(agendas.id, agendaEvenements.agendaId))
    .where(
      and(
        eq(agendaEvenements.instanceId, currentInstance),
        eq(agendas.fournisseur, 'google'),
        // Toute la série : ses dates les plus lointaines ont pu naître après l'import.
        inArray(
          agendaEvenements.eventId,
          tx
            .select({ eventId: copie.eventId })
            .from(copie)
            .where(
              and(
                eq(copie.instanceId, currentInstance),
                eq(copie.agendaId, agenda.id),
                eq(copie.uid, e.uid),
              ),
            ),
        ),
      ),
    )
    .orderBy(desc(agendaEvenements.updatedAt), desc(agendaEvenements.debut))
    .limit(1);
  return ancien ?? null;
}

// Où peut aller un ancien rendez-vous que Marc organise, et sous quelle identité ; null sinon.
export async function aConvertir(
  tx: Tx,
  e: Vu,
  agenda: Agenda,
  moi: string[],
  maintenant: Date,
): Promise<{ uid: string; principal: Agenda } | null> {
  if (e.fin <= maintenant || agenda.droits !== 'modification') return null;
  const origine = await chezGoogle(tx, e, agenda);
  if (!origine) return null;
  const lui = (origine.organisateur ?? e.organisateur)?.toLowerCase();
  // Google donne pour organisateur l'agenda lui-même quand ce n'est pas le principal.
  if (lui && !moi.includes(lui) && !lui.endsWith('.calendar.google.com')) return null;
  const principal = await agendaPrincipal(tx);
  return principal?.principal && principal.fournisseur === 'infomaniak'
    ? { uid: origine.uid, principal }
    : null;
}
