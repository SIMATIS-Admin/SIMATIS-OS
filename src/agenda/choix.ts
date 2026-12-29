import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { connexions, type Connexion } from '../connexions/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { logEvent } from '../journal/service.js';
import { agendas, type Agenda } from './schema.js';

export class ChoixRefuse extends Error {}

const calendriersDe = (c: Pick<Connexion, 'reglages'>): string[] =>
  Array.isArray(c.reglages.calendriers) ? (c.reglages.calendriers as string[]) : ['primary'];

async function connexionAgenda(tx: Tx): Promise<Connexion | undefined> {
  const [c] = await tx
    .select()
    .from(connexions)
    .where(and(eq(connexions.instanceId, currentInstance), eq(connexions.kind, 'agenda')));
  return c;
}

const retenir = (tx: Tx, c: Connexion, calendriers: string[]) =>
  tx
    .update(connexions)
    .set({
      reglages: sql`${connexions.reglages} || ${JSON.stringify({ calendriers })}::jsonb`,
      updatedAt: new Date(),
    })
    .where(eq(connexions.id, c.id));

async function marquer(tx: Tx, a: Agenda, suivi: boolean): Promise<void> {
  await tx
    .update(agendas)
    .set({ suivi, updatedAt: new Date() })
    .where(and(eq(agendas.instanceId, currentInstance), eq(agendas.id, a.id)));
  await logEvent(tx, {
    acteur: 'pilote',
    action: `Agenda ${suivi ? 'ajouté aux' : 'retiré des'} rendez-vous : ${a.nomChoisi ?? a.nom}`,
    niveau: 'L2',
  });
}

// Compter ou non un agenda dans les rendez-vous et les heures prises.
export async function suivreAgenda(tx: Tx, id: string, suivi: boolean): Promise<boolean> {
  const present = and(eq(agendas.instanceId, currentInstance), isNull(agendas.supprimeLe));
  const [a] = await tx
    .select()
    .from(agendas)
    .where(and(present, eq(agendas.id, id)));
  if (!a) return false;
  if (a.suivi === suivi) return true;
  if (!suivi) {
    const autres = await tx.$count(
      agendas,
      and(present, eq(agendas.suivi, true), ne(agendas.id, id)),
    );
    if (autres === 0) throw new ChoixRefuse('Gardez au moins un agenda coché.');
  }
  await marquer(tx, a, suivi);
  const c = await connexionAgenda(tx);
  // Les identifiants de Google servent aussi à lire un agenda absent de la liste du compte.
  if (c && a.fournisseur === 'google') {
    const autres = calendriersDe(c).filter((x) => x !== a.cle && !(a.principal && x === 'primary'));
    await retenir(tx, c, suivi ? [...autres, a.principal ? 'primary' : a.cle] : autres);
  }
  return true;
}

// Un agenda Google que le compte ne liste pas : son identifiant suffit pour le lire.
export async function ajouterAgendaGoogle(tx: Tx, identifiant: string): Promise<void> {
  const c = await connexionAgenda(tx);
  if (c?.fournisseur !== 'google-agenda')
    throw new ChoixRefuse('Cet ajout ne concerne que Google Agenda.');
  const [connu] = await tx
    .select()
    .from(agendas)
    .where(
      and(
        eq(agendas.instanceId, currentInstance),
        eq(agendas.fournisseur, 'google'),
        eq(agendas.cle, identifiant),
      ),
    );
  if (connu && !connu.suivi) await marquer(tx, connu, true);
  const calendriers = calendriersDe(c);
  if (!calendriers.includes(identifiant)) await retenir(tx, c, [...calendriers, identifiant]);
}

export async function confirmerPassage(tx: Tx): Promise<void> {
  const c = await connexionAgenda(tx);
  if (!c) return;
  await tx
    .update(connexions)
    .set({
      reglages: sql`${connexions.reglages} || '{"passageConfirme": true}'::jsonb`,
      updatedAt: new Date(),
    })
    .where(eq(connexions.id, c.id));
  await logEvent(tx, {
    acteur: 'pilote',
    action: 'Changement d’agenda confirmé malgré des rendez-vous absents',
    niveau: 'L2',
  });
}
