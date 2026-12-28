import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { ConnexionDeps } from '../connexions/service.js';
import type { Executor } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { perimetre } from '../instances/service.js';
import { logEvent } from '../journal/service.js';
import type { ResultatLot } from './lot.js';
import { sujets, type Sujet, type TriSujet } from './schema.js';
import { choixDuPilote, clos, partie, rouvert, SujetRefuse } from './service.js';
import { acquitte, enTache, parEspace, propose, tacheGardee } from './tri.js';

export type LigneARanger = { id: string } & (
  | { rangement: 'tache'; titre?: string; echeance?: Date | null }
  | { rangement: 'attente'; jusqua: Date }
  // `garder` : la proposition de Claude est écartée, l'entrée reste à décider.
  | { rangement: 'sans_suite' | 'fait' | 'garder' }
);
export type ResultatRangement = ResultatLot & { lot: string };

const triAcquitte = (s: Sujet): TriSujet | null => {
  const t = propose(s.tri);
  return t ? acquitte(t) : s.tri;
};

function valeurs(s: Sujet, l: Exclude<LigneARanger, { rangement: 'tache' }>) {
  if (l.rangement === 'attente') return { revientLe: l.jusqua };
  if (l.rangement === 'garder')
    return {
      tri:
        s.tri?.etat === 'ecarte'
          ? s.tri
          : {
              etat: 'ecarte' as const,
              le: new Date().toISOString(),
              avant: propose(s.tri),
            },
    };
  return {
    ...clos(),
    tri: triAcquitte(s),
    ...(l.rangement === 'fait'
      ? { statut: 'traite' as const, issue: 'fait' as const }
      : { statut: 'sans_suite' as const }),
  };
}

// Tout ce que le pilote valide d'un même geste, une ou plusieurs entrées, porte le même `lot` :
// c'est lui que « Annuler » remet. Une ligne refusée n'empêche pas les autres.
export async function ranger(
  db: Executor,
  instance: Instance,
  lignes: LigneARanger[],
  deps: ConnexionDeps,
): Promise<ResultatRangement> {
  if (lignes.some((l) => l.rangement === 'attente' && l.jusqua.getTime() <= Date.now()))
    throw new SujetRefuse('Choisissez une date à venir.');
  const lot = randomUUID();
  const voulues = new Map(lignes.map((l) => [l.id, l]));
  const aCreer: { i: Instance; s: Sujet; l: Extract<LigneARanger, { rangement: 'tache' }> }[] = [];
  const resultat = await parEspace(
    db,
    instance,
    [...voulues.keys()],
    async (tx, i, trouvees, r) => {
      const faits: string[] = [];
      for (const s of trouvees) {
        const l = voulues.get(s.id)!;
        if (s.type === 'a_valider')
          r.refuses.push({ id: s.id, raison: 'Validez ou écartez la proposition.' });
        else if (s.statut !== 'a_traiter')
          r.refuses.push({ id: s.id, raison: 'Entrée déjà traitée.' });
        else if (l.rangement === 'tache') aCreer.push({ i, s, l });
        else {
          await tx
            .update(sujets)
            .set({ ...valeurs(s, l), lot })
            .where(eq(sujets.id, s.id));
          faits.push(s.id);
        }
      }
      r.faits.push(...faits);
      if (faits.length)
        await logEvent(tx, {
          acteur: 'pilote',
          action: `Inbox : ${faits.length} entrée(s) rangée(s)`,
          details: { sujets: faits, lot },
        });
    },
  );
  // Chaque tâche dans sa transaction : celle que le CRM refuse ne défait pas les autres.
  for (const { i, s, l } of aCreer) {
    const echeance =
      l.echeance === undefined
        ? (propose(s.tri)?.echeance ?? s.echeance?.toISOString() ?? null)
        : (l.echeance?.toISOString() ?? null);
    const raison = await enTache(db, i, s, { titre: l.titre ?? s.titre, echeance }, deps, {
      tri: triAcquitte(s),
      lot,
    });
    if (raison) resultat.refuses.push({ id: s.id, raison });
    else resultat.faits.push(s.id);
  }
  return { ...resultat, lot };
}

export type Remise = ResultatLot & { tachesGardees: number };

const enAttente = (s: Sujet) => s.revientLe !== null && s.revientLe > new Date();

// Ce que redevient la proposition de Claude : rendue avec un rangement entier, écartée quand le
// pilote rouvre une seule entrée. Datée du même instant que l'entrée, la routine ne la relit pas.
function triRendu(s: Sujet, parLot: boolean, maintenant: Date): TriSujet | null {
  if (!parLot) return s.statut === 'a_traiter' ? s.tri : choixDuPilote();
  const proposeLe = maintenant.toISOString();
  if (s.tri?.etat === 'acquitte') return { ...s.tri, etat: 'propose', proposeLe };
  const gardee = s.statut === 'a_traiter' && !enAttente(s);
  if (gardee && s.tri?.etat === 'ecarte' && s.tri.avant !== undefined)
    return s.tri.avant && { ...s.tri.avant, proposeLe };
  return s.tri;
}

// Remet à décider des entrées, ou tout un rangement. La tâche créée part avec, sauf si elle a changé
// depuis ou vit dans HubSpot : elle est alors gardée et comptée.
export async function remettre(
  db: Executor,
  instance: Instance,
  cible: { ids: string[] } | { lot: string },
): Promise<Remise> {
  const parLot = 'lot' in cible;
  const ids = parLot ? await idsDuLot(db, instance, cible.lot) : cible.ids;
  let tachesGardees = 0;
  const resultat = await parEspace(db, instance, ids, async (tx, _i, lignes, r) => {
    const faits: string[] = [];
    const maintenant = new Date();
    for (const s of lignes) {
      const ouverte = s.statut === 'a_traiter';
      const raison =
        s.type === 'a_valider' && !ouverte
          ? 'Une proposition décidée ne revient pas.'
          : partie(s)
            ? 'Un message parti ne se reprend pas.'
            : ouverte && !parLot && !enAttente(s)
              ? 'Entrée déjà à décider.'
              : null;
      if (raison) {
        r.refuses.push({ id: s.id, raison });
        continue;
      }
      await tx
        .update(sujets)
        .set({
          ...(ouverte
            ? { revientLe: null, lot: null }
            : // Décidée depuis « En attente », elle y retourne avec sa date.
              { ...rouvert(maintenant), revientLe: parLot && enAttente(s) ? s.revientLe : null }),
          tri: triRendu(s, parLot, maintenant),
          tacheId: null,
        })
        .where(eq(sujets.id, s.id));
      if (s.tacheId && (await tacheGardee(tx, s.tacheId))) tachesGardees += 1;
      faits.push(s.id);
    }
    r.faits.push(...faits);
    if (faits.length)
      await logEvent(tx, {
        acteur: 'pilote',
        action: `Inbox : ${faits.length} entrée(s) remise(s) à décider`,
        details: { sujets: faits },
      });
  });
  return { ...resultat, tachesGardees };
}

async function idsDuLot(db: Executor, instance: Instance, lot: string): Promise<string[]> {
  const parEspaces = await Promise.all(
    (await perimetre(db, instance)).map((i) =>
      withInstance(db, i.id, (tx) =>
        tx
          .select({ id: sujets.id })
          .from(sujets)
          .where(and(eq(sujets.instanceId, currentInstance), eq(sujets.lot, lot))),
      ),
    ),
  );
  return parEspaces.flat().map((s) => s.id);
}
