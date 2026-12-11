import type {
  CampPlan,
  DateContratPlan,
  PlanActeurLigne,
  PlanActionDetail,
  PlanChantierLigne,
  PlanComplet,
  PlanJalonLigne,
  PlanResponsabiliteLigne,
} from '../../../api.js';

// Le Gantt compte en jours entiers, en UTC : aucune heure ni fuseau ne doit décaler une barre.
const JOUR_MS = 864e5;
export const jourIndex = (date: string): number =>
  Math.floor(Date.parse(`${date}T00:00:00Z`) / JOUR_MS);
export const jourDate = (index: number): string =>
  new Date(index * JOUR_MS).toISOString().slice(0, 10);

export type Zoom = 'mois' | 'semaine';
export const PX_PAR_JOUR: Record<Zoom, number> = { mois: 4, semaine: 16 };

const MOIS = [
  'janv.',
  'févr.',
  'mars',
  'avr.',
  'mai',
  'juin',
  'juil.',
  'août',
  'sept.',
  'oct.',
  'nov.',
  'déc.',
];
const premierDuMois = (index: number, decalage = 0) => {
  const d = new Date(index * JOUR_MS);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + decalage, 1) / JOUR_MS;
};
const dernierDuMois = (index: number) => premierDuMois(index, 1) - 1;
const TERMINEES = ['faite', 'abandonnee'];

export type Bornes = { debut: number; fin: number };

// Du premier jour du mois de la date la plus ancienne au dernier jour du mois de la plus récente,
// sur trois mois au moins pour qu'un plan court reste lisible. `repli` sert à un plan sans date ;
// `extra` ajoute des dates qui doivent rester visibles (référence, contrat).
export function bornes(c: PlanComplet, repli?: string, extra: string[] = []): Bornes {
  const dates = [
    ...c.actions.flatMap((a) => [a.debut, a.fin]),
    ...c.phases.flatMap((p) => [p.debut, p.fin]),
    ...c.jalons.map((j) => j.date),
    c.plan.demarrage,
    ...extra,
  ].filter((d): d is string => !!d);
  const indices = dates.map(jourIndex);
  if (indices.length === 0) indices.push(jourIndex(repli ?? new Date().toISOString().slice(0, 10)));
  const debut = premierDuMois(Math.min(...indices));
  const fin = Math.max(dernierDuMois(Math.max(...indices)), dernierDuMois(premierDuMois(debut, 2)));
  return { debut, fin };
}

export type Graduations = {
  mois: { debut: number; fin: number; libelle: string }[];
  semaines: { debut: number; libelle: string }[];
};

// En mode relatif, le mois du démarrage est M1 ; les mois d'avant gardent leur date.
export function graduations(
  b: Bornes,
  zoom: Zoom,
  demarrage: string | null,
  relatif: boolean,
): Graduations {
  const mois: Graduations['mois'] = [];
  const depart = demarrage ? premierDuMois(jourIndex(demarrage)) : null;
  for (let m = premierDuMois(b.debut); m <= b.fin; m = premierDuMois(m, 1)) {
    const d = new Date(m * JOUR_MS);
    const date = `${MOIS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
    let libelle = date;
    if (relatif && depart !== null) {
      const dd = new Date(depart * JOUR_MS);
      const n =
        (d.getUTCFullYear() - dd.getUTCFullYear()) * 12 + d.getUTCMonth() - dd.getUTCMonth() + 1;
      if (n >= 1) libelle = `M${n}`;
    }
    mois.push({ debut: Math.max(m, b.debut), fin: Math.min(dernierDuMois(m), b.fin), libelle });
  }
  const semaines: Graduations['semaines'] = [];
  if (zoom === 'semaine') {
    // 1er janvier 1970 était un jeudi : (index + 4) % 7 donne le jour de la semaine (0 = dimanche).
    const lundi = b.debut + ((1 - ((b.debut + 4) % 7) + 7) % 7);
    for (let s = lundi; s <= b.fin; s += 7) {
      const j = jourDate(s);
      semaines.push({ debut: s, libelle: `${j.slice(8, 10)}/${j.slice(5, 7)}` });
    }
  }
  return { mois, semaines };
}

export type Segment = { debut: number; fin: number; camp: CampPlan | null; acteur: string | null };

// Une barre se découpe selon le responsable (R) du moment : chaque période de relais donne un segment
// de la couleur du camp de cet acteur ; un jour sans R reste neutre. Les rôles A, C et I ne colorent pas.
export function segmentsAction(
  a: PlanActionDetail,
  responsabilites: PlanResponsabiliteLigne[],
  acteurs: PlanActeurLigne[],
): Segment[] {
  if (!a.debut || !a.fin) return [];
  const d = jourIndex(a.debut);
  const f = jourIndex(a.fin);
  const rs = responsabilites
    .filter((r) => r.actionId === a.id && r.role === 'R')
    .map((r) => ({
      acteurId: r.acteurId,
      du: r.du ? jourIndex(r.du) : -Infinity,
      au: r.au ? jourIndex(r.au) : Infinity,
    }))
    .sort((x, y) => x.du - y.du);
  const coupures = new Set<number>([d, f + 1]);
  for (const r of rs) for (const p of [r.du, r.au + 1]) if (p > d && p <= f) coupures.add(p);
  const bornesDeSegment = [...coupures].sort((x, y) => x - y);
  const segments: Segment[] = [];
  for (let i = 0; i < bornesDeSegment.length - 1; i++) {
    const debut = bornesDeSegment[i]!;
    const fin = bornesDeSegment[i + 1]! - 1;
    const r = rs.find((x) => x.du <= debut && debut <= x.au);
    const acteur = r ? acteurs.find((x) => x.id === r.acteurId) : undefined;
    const suite: Segment = {
      debut,
      fin,
      camp: acteur?.camp ?? null,
      acteur: acteur?.libelle ?? null,
    };
    const dernier = segments.at(-1);
    if (dernier && dernier.camp === suite.camp && dernier.acteur === suite.acteur)
      dernier.fin = fin;
    else segments.push(suite);
  }
  return segments;
}

// Calculé, jamais saisi : la fin est passée et l'action n'est ni faite ni abandonnée.
export const enRetard = (a: PlanActionDetail, aujourdhui: string): boolean =>
  !!a.fin && a.fin < aujourdhui && !a.continue && !TERMINEES.includes(a.statut);

// Les nouvelles dates d'une barre glissée de `delta` jours, sans jamais mettre la fin avant le début.
export function glisser(
  mode: 'deplacer' | 'debut' | 'fin',
  debut: string,
  fin: string,
  delta: number,
): { debut: string; fin: string } {
  const d = jourIndex(debut);
  const f = jourIndex(fin);
  if (mode === 'deplacer') return { debut: jourDate(d + delta), fin: jourDate(f + delta) };
  if (mode === 'debut') return { debut: jourDate(Math.min(d + delta, f)), fin };
  return { debut, fin: jourDate(Math.max(f + delta, d)) };
}

export type LigneGantt =
  | { type: 'chantier'; chantier: PlanChantierLigne; replie: boolean; nbActions: number }
  | { type: 'action'; action: PlanActionDetail; niveau: 1 | 2 }
  | { type: 'titre-jalons' }
  | { type: 'jalon'; jalon: PlanJalonLigne }
  | { type: 'titre-contrat' }
  | { type: 'contrat'; date: DateContratPlan };

// Les lignes du diagramme, de haut en bas : chantiers (avec leurs actions et sous-actions sauf s'ils
// sont repliés), puis les jalons par date, puis les dates du contrat.
export function lignesGantt(
  c: PlanComplet,
  replies: ReadonlySet<string>,
  contrat: DateContratPlan[] = [],
): LigneGantt[] {
  const lignes: LigneGantt[] = [];
  for (const chantier of [...c.chantiers].sort((a, b) => a.numero - b.numero)) {
    const siennes = c.actions.filter((a) => a.chantierId === chantier.id);
    const replie = replies.has(chantier.id);
    lignes.push({ type: 'chantier', chantier, replie, nbActions: siennes.length });
    if (replie) continue;
    for (const racine of siennes.filter((a) => !a.parentId)) {
      lignes.push({ type: 'action', action: racine, niveau: 1 });
      for (const sous of siennes.filter((a) => a.parentId === racine.id))
        lignes.push({ type: 'action', action: sous, niveau: 2 });
    }
  }
  if (c.jalons.length > 0) {
    lignes.push({ type: 'titre-jalons' });
    for (const jalon of [...c.jalons].sort((a, b) => a.date.localeCompare(b.date)))
      lignes.push({ type: 'jalon', jalon });
  }
  if (contrat.length > 0) {
    lignes.push({ type: 'titre-contrat' });
    for (const date of [...contrat].sort((a, b) => a.date.localeCompare(b.date)))
      lignes.push({ type: 'contrat', date });
  }
  return lignes;
}
