// Le tri des tâches anciennes : ce que l'écran propose, et les gestes. Chaque geste refait le tri :
// seul ce qui est encore à trier bouge, et l'écran reçoit de quoi rendre leur date aux tâches.
import { and, eq, gte, isNull, sql } from 'drizzle-orm';
import { zoned } from '../connecteurs/google/creneaux.js';
import { opportunites, taches } from '../crm/schema.js';
import type { Database } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { perimetre } from '../instances/service.js';
import { decaler, jourDe } from '../pilotage/realisees.js';
import { estRelanceFroide } from '../prospection/taches-froides.js';
import { affairesAvancees } from '../routines/lot-relances.js';
import { HORIZON_JOURS, prochainJourTravaille } from './agenda.js';
import { etaler, trier, type ContactsARelancer } from './anciennes.js';
import { ficheDe, type TacheCandidate } from './selection.js';
import {
  changerTaches,
  echeanceLe,
  lectureLocale,
  lireAgenda,
  prenomDuPilote,
  rendreDates,
  travailDuPerimetre,
  type CockpitDeps,
  type DateDAvant,
  type TacheVisee,
} from './service.js';

const FUSEAU = 'Europe/Paris';

export type TriDuCockpit = {
  // Le jour que l'on prépare : aujourd'hui, ou le prochain jour travaillé pendant un congé.
  jour: string;
  // Où va une tâche que l'on garde.
  garderPour: string;
  froides: number;
  contacts: {
    espace: string;
    nom: string;
    n: number;
    parJour: number;
    // Étalés, ils tiennent en tant de jours, jusqu'à cette date.
    jours: number;
    jusquAu: string;
    claude: boolean;
  }[];
  aRegarder: {
    slug: string;
    nom: string;
    id: string;
    titre: string;
    echeance: string;
    creeeLe: string;
    fiche?: string;
  }[];
};
export type Avant = DateDAvant[];
export type Decision =
  | { decision: 'campagne' | 'etaler'; tache?: never }
  | { decision: 'garder' | 'cote'; tache: TacheVisee };

const parEcheance = (a: TacheCandidate, b: TacheCandidate) =>
  (a.echeance?.getTime() ?? 0) - (b.echeance?.getTime() ?? 0) ||
  a.creeeLe.getTime() - b.creeeLe.getTime();

// Le jour de chaque personne, comme la routine les prendrait : les affaires avancées d'abord, puis
// la tâche la plus ancienne ; un jour qui a déjà ses relances n'en reçoit que ce qui lui manque.
async function etalement(
  db: Database,
  instance: Instance,
  { personnes, max, places }: ContactsARelancer,
  { jour: premier, jours }: { jour: string; jours: string[] },
) {
  const { avancees, prevues } = await withInstance(db, instance.id, async (tx) => ({
    avancees: await affairesAvancees(tx),
    prevues: await tx
      .select({
        titre: taches.titre,
        echeance: taches.echeance,
        personne: sql<string | null>`coalesce(${taches.contactId}, ${opportunites.contactId})`,
      })
      .from(taches)
      .leftJoin(
        opportunites,
        and(
          eq(opportunites.id, taches.opportuniteId),
          eq(opportunites.instanceId, currentInstance),
        ),
      )
      .where(
        and(
          eq(taches.instanceId, currentInstance),
          isNull(taches.faitAt),
          eq(taches.canal, 'email'),
          sql`${taches.titre} ~* 'relanc'`,
          gte(taches.echeance, zoned(decaler(premier, 1), '00:00', FUSEAU)),
        ),
      ),
  }));
  const parJour = new Map<string, Set<string>>();
  for (const { titre, echeance, personne } of prevues) {
    if (!echeance || !personne || estRelanceFroide(titre)) continue;
    const jour = jourDe(echeance, FUSEAU);
    parJour.set(jour, (parJour.get(jour) ?? new Set()).add(personne));
  }
  const pris = new Map([...parJour].map(([jour, p]) => [jour, p.size]));
  pris.set(premier, max - places);
  const avancee = (p: (typeof personnes)[number]) =>
    p.taches.some((t) => t.opportuniteId !== null && avancees.has(t.opportuniteId));
  const elements = personnes
    .map((p) => ({ ...p, taches: [...p.taches].sort(parEcheance) }))
    .sort(
      (a, b) =>
        Number(avancee(b)) - Number(avancee(a)) ||
        parEcheance(a.taches[0] as TacheCandidate, b.taches[0] as TacheCandidate),
    );
  return etaler({ elements, max, pris, jours });
}

async function preparer(db: Database, propre: Instance, deps: CockpitDeps, maintenant: Date) {
  const aujourdhui = jourDe(maintenant, FUSEAU);
  const liste = await perimetre(db, propre);
  const { agenda } = await lectureLocale(db, propre, aujourdhui);
  const { rdv } = await lireAgenda(db, propre, liste, agenda, deps, aujourdhui);
  const suivant = (jour: string) => prochainJourTravaille(jour, rdv, prenomDuPilote(deps));
  // La veille d'aujourd'hui : son jour travaillé suivant est aujourd'hui, sauf congé ou week-end.
  const jour = suivant(decaler(aujourdhui, -1));
  const jours = [jour];
  const fin = decaler(aujourdhui, HORIZON_JOURS);
  for (let j = suivant(jour); j < fin; j = suivant(j)) jours.push(j);
  const travail = await travailDuPerimetre(db, liste, jour);
  return { liste, jour, jours, suivant, tri: trier(travail.taches, travail.relances, jour) };
}
type Preparation = Awaited<ReturnType<typeof preparer>>;

async function presenter(db: Database, p: Preparation): Promise<TriDuCockpit> {
  const instance = (slug: string) => p.liste.find((i) => i.slug === slug);
  const contacts: TriDuCockpit['contacts'] = [];
  for (const c of p.tri.contacts) {
    const espace = instance(c.slug);
    if (!espace) continue;
    const jours = [...new Set((await etalement(db, espace, c, p)).values())].sort();
    contacts.push({
      espace: c.slug,
      nom: espace.nom,
      n: c.personnes.length,
      parJour: c.max,
      jours: jours.length,
      jusquAu: jours.at(-1) ?? p.jour,
      claude: c.claude,
    });
  }
  return {
    jour: p.jour,
    garderPour: p.suivant(p.jour),
    froides: p.tri.froides.length,
    contacts,
    aRegarder: [...p.tri.aRegarder].sort(parEcheance).map((t) => {
      const fiche = ficheDe(t);
      return {
        slug: t.slug,
        nom: instance(t.slug)?.nom ?? t.slug,
        id: t.id,
        titre: t.titre,
        echeance: (t.echeance ?? new Date(0)).toISOString(),
        creeeLe: t.creeeLe.toISOString(),
        ...(fiche ? { fiche } : {}),
      };
    }),
  };
}

export const tachesAnciennes = async (
  db: Database,
  propre: Instance,
  deps: CockpitDeps,
  maintenant: Date,
): Promise<TriDuCockpit> => presenter(db, await preparer(db, propre, deps, maintenant));

export async function deciderAnciennes(
  db: Database,
  propre: Instance,
  deps: CockpitDeps,
  d: Decision,
  maintenant: Date,
): Promise<{ tri: TriDuCockpit; avant: Avant }> {
  const p = await preparer(db, propre, deps, maintenant);
  const lot: { tache: TacheCandidate; echeance: string | null }[] = [];
  if (d.decision === 'campagne')
    lot.push(...p.tri.froides.map((tache) => ({ tache, echeance: null })));
  else if (d.decision === 'etaler') {
    for (const c of p.tri.contacts) {
      const espace = p.liste.find((i) => i.slug === c.slug);
      if (!espace) continue;
      for (const [personne, jour] of await etalement(db, espace, c, p))
        // Ceux du premier jour y sont déjà.
        if (jour !== p.jour)
          lot.push(
            ...personne.taches.map((tache) => ({ tache, echeance: echeanceLe(jour, tache) })),
          );
    }
  } else if (d.tache) {
    const { slug, id } = d.tache;
    const tache = p.tri.aRegarder.find((t) => t.slug === slug && t.id === id);
    if (tache)
      lot.push({
        tache,
        echeance: d.decision === 'garder' ? echeanceLe(p.suivant(p.jour), tache) : null,
      });
  }
  await changerTaches(
    db,
    propre,
    deps,
    lot.map(({ tache, echeance }) => ({ slug: tache.slug, id: tache.id, patch: { echeance } })),
  );
  return {
    tri: await tachesAnciennes(db, propre, deps, maintenant),
    avant: lot.flatMap(({ tache: { slug, id, echeance, echeanceChoisie } }) =>
      echeance ? [{ slug, id, echeance: echeance.toISOString(), choisie: echeanceChoisie }] : [],
    ),
  };
}

export async function annulerAnciennes(
  db: Database,
  propre: Instance,
  deps: CockpitDeps,
  avant: Avant,
  maintenant: Date,
): Promise<TriDuCockpit> {
  await rendreDates(db, propre, deps, avant);
  return tachesAnciennes(db, propre, deps, maintenant);
}
