import { randomUUID } from 'node:crypto';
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

// Ce que Marc voit de cet agenda. Un nom vide rend celui du fournisseur.
export async function reglerAgenda(
  tx: Tx,
  id: string,
  { nom, couleur, affiche }: { nom?: string; couleur?: string; affiche?: boolean },
): Promise<boolean> {
  const faits = await tx
    .update(agendas)
    .set({
      ...(nom === undefined ? {} : { nomChoisi: nom || null }),
      ...(couleur === undefined ? {} : { couleurChoisie: couleur }),
      ...(affiche === undefined ? {} : { affiche }),
      updatedAt: new Date(),
    })
    .where(
      and(eq(agendas.instanceId, currentInstance), eq(agendas.id, id), isNull(agendas.supprimeLe)),
    )
    .returning({ id: agendas.id });
  return faits.length > 0;
}

// Celui des rendez-vous qu'aucun compte ne peut recevoir.
export const DANS_L_OS = 'dans-l-os';
export const seSupprime = (a: Pick<Agenda, 'fournisseur' | 'cle'>) =>
  a.fournisseur === 'lien' || (a.fournisseur === 'os' && a.cle !== DANS_L_OS);

export type NouvelAgenda =
  | { genre: 'simple' | 'salle'; nom: string; couleur?: string | undefined }
  | { genre: 'feries'; alsaceMoselle: boolean };
const FERIES = 'feries';
const FERIES_EST = 'feries-alsace-moselle';
export const estAlsaceMoselle = (a: Pick<Agenda, 'cle'>) => a.cle === FERIES_EST;

export async function creerAgendaOs(tx: Tx, demande: NouvelAgenda): Promise<string> {
  const feries = demande.genre === 'feries';
  const [a] = await tx
    .insert(agendas)
    .values({
      instanceId: currentInstance,
      sorte: 'os',
      fournisseur: 'os',
      genre: demande.genre,
      cle: feries ? (demande.alsaceMoselle ? FERIES_EST : FERIES) : randomUUID(),
      nom: feries ? 'Jours fériés' : demande.nom,
      couleur: feries ? null : (demande.couleur ?? null),
      droits: feries ? 'lecture' : 'modification',
      // Une salle prise ne prend pas l'heure de Marc.
      suivi: demande.genre === 'simple',
    })
    .onConflictDoUpdate({
      target: [agendas.instanceId, agendas.fournisseur, agendas.cle],
      set: { supprimeLe: null, affiche: true },
    })
    .returning({ id: agendas.id });
  // Un seul calendrier des jours fériés : le second remplace le premier.
  if (feries)
    await tx
      .update(agendas)
      .set({ supprimeLe: new Date() })
      .where(
        and(
          eq(agendas.instanceId, currentInstance),
          eq(agendas.fournisseur, 'os'),
          eq(agendas.genre, 'feries'),
          ne(agendas.id, a!.id),
        ),
      );
  return a!.id;
}

// `present` faux : retiré, ses rendez-vous gardés de côté pour pouvoir le remettre.
export async function garderAgenda(tx: Tx, id: string, present: boolean): Promise<boolean> {
  const [a] = await tx
    .select()
    .from(agendas)
    .where(and(eq(agendas.instanceId, currentInstance), eq(agendas.id, id)));
  if (!a || (present ? !a.supprimeLe : a.supprimeLe)) return Boolean(a && present);
  if (!seSupprime(a))
    throw new ChoixRefuse('Cet agenda ne se supprime pas d’ici. Vous pouvez le masquer.');
  await tx
    .update(agendas)
    .set({ supprimeLe: present ? null : new Date(), updatedAt: new Date() })
    .where(eq(agendas.id, a.id));
  await logEvent(tx, {
    acteur: 'pilote',
    action: `Agenda ${present ? 'remis' : 'retiré'} : ${a.nomChoisi ?? a.nom}`,
    niveau: 'L1',
  });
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
