// Ce qui s'est accumulé, rangé en trois décisions : les relances à froid, les contacts trop nombreux
// pour un seul jour, et le reste à regarder. Fonctions pures : le serveur refait le tri au moment du
// geste, il doit donc tomber sur le même résultat que l'écran.
import { decaler, jourDe } from '../pilotage/realisees.js';
import { estRelanceFroide } from '../prospection/taches-froides.js';
import { PARAMS_DEFAUT } from '../routines/params.js';
import type { TacheCandidate } from './selection.js';

const FUSEAU = 'Europe/Paris';
const RETARD_JOURS = 7;
const AGE_JOURS = 30;

export type ContactsARelancer = {
  slug: string;
  personnes: { id: string; taches: TacheCandidate[] }[];
  // Relances qu'un jour peut porter, et ce qu'il en reste ce jour-là.
  max: number;
  places: number;
  // Claude les prépare ; sinon le pilote les écrit.
  claude: boolean;
};
export type Tri = {
  froides: TacheCandidate[];
  contacts: ContactsARelancer[];
  aRegarder: TacheCandidate[];
};

// `taches` : les tâches ouvertes échues au plus tard ce jour. `relances` : les espaces où Claude
// prépare les relances.
export function trier(
  taches: TacheCandidate[],
  relances: Record<string, { max: number }>,
  jour: string,
): Tri {
  const tri: Tri = { froides: [], contacts: [], aRegarder: [] };
  const pretes = new Map<string, Set<string>>();
  const parEspace = new Map<string, Map<string, TacheCandidate[]>>();
  const limiteRetard = decaler(jour, -RETARD_JOURS);
  const limiteAge = decaler(jour, -AGE_JOURS);

  for (const t of taches) {
    if (t.type === 'reunion' || t.type === 'dejeuner') continue;
    // Déjà rédigée : elle attend sa relecture dans « À valider ».
    if (t.relance === 'prete') {
      const deja = pretes.get(t.slug) ?? new Set();
      pretes.set(t.slug, deja.add(t.personneId ?? t.id));
      continue;
    }
    if (estRelanceFroide(t.titre)) {
      tri.froides.push(t);
      continue;
    }
    if (t.campagneId) continue;
    const echeance = t.echeance ? jourDe(t.echeance, FUSEAU) : jour;
    if (t.avecHeure && echeance === jour) continue;
    // Un « Envoyer le devis » ne se repousse pas en lot.
    const aRelancer = relances[t.slug]
      ? t.relance === 'attendue'
      : t.type === 'email' && /relanc/i.test(t.titre);
    if (aRelancer && t.personneId) {
      const personnes = parEspace.get(t.slug) ?? new Map<string, TacheCandidate[]>();
      personnes.set(t.personneId, [...(personnes.get(t.personneId) ?? []), t]);
      parEspace.set(t.slug, personnes);
      continue;
    }
    // Notée il y a longtemps pour ce jour-ci, une tâche n'est pas ancienne ; déjà repoussée, si.
    const traine = t.echeanceChoisie && jourDe(t.creeeLe, FUSEAU) < limiteAge;
    if (echeance < limiteRetard || traine) tri.aRegarder.push(t);
  }

  for (const [slug, personnes] of parEspace) {
    const max = relances[slug]?.max ?? PARAMS_DEFAUT.quotidienne.aRelire;
    const places = Math.max(0, max - (pretes.get(slug)?.size ?? 0));
    if (personnes.size <= places) continue;
    tri.contacts.push({
      slug,
      personnes: [...personnes].map(([id, l]) => ({ id, taches: l })),
      max,
      places,
      claude: slug in relances,
    });
  }
  return tri;
}

export const combien = ({ froides, contacts, aRegarder }: Tri) =>
  froides.length + aRegarder.length + contacts.reduce((n, c) => n + c.personnes.length, 0);

// Le jour de chaque élément, dans l'ordre reçu : `max` par jour, moins ce qu'il porte déjà. Ce qui ne
// tient nulle part va au dernier jour.
export function etaler<T>({
  elements,
  max,
  pris,
  jours,
}: {
  elements: T[];
  max: number;
  pris: Map<string, number>;
  jours: string[];
}): Map<T, string> {
  const places = new Map<T, string>();
  const dernier = jours.at(-1);
  if (!dernier) return places;
  const reste = [...elements];
  for (const jour of jours)
    for (const e of reste.splice(0, Math.max(0, max - (pris.get(jour) ?? 0)))) places.set(e, jour);
  for (const e of reste) places.set(e, dernier);
  return places;
}
