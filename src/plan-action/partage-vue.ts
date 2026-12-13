import type { IndicateurVue } from './indicateurs.js';
import type { PlanComplet } from './service.js';

export class ActeurNonPartageable extends Error {
  constructor() {
    super(
      'Seule une personne du client, avec un profil (dirigeant ou membre), peut recevoir le plan',
    );
  }
}

export type PropositionClientVue = {
  actionId: string;
  nouvelleFin: string;
  motif: string;
  etat: 'en_attente' | 'acceptee' | 'ecartee';
};

// Une partie du plan que Marc ouvre à un membre en plus de la sienne. Un chantier ou une action ouvre
// ce qu'elle contient ; les indicateurs et l'avancement global s'ouvrent d'un bloc (niveau sans effet).
export type OuverturePartage = {
  cible: 'chantier' | 'action' | 'indicateurs' | 'avancement';
  cibleId: string | null;
  niveau: 'apercu' | 'detail';
};

export type ContenuPartage = {
  plan: { titre: string; statut: string; demarrage: string | null };
  personne: { libelle: string; profil: 'dirigeant' | 'membre' };
  chantiers: { id: string; numero: number; titre: string }[];
  actions: {
    id: string;
    chantierId: string;
    parentId: string | null;
    ref: string;
    titre: string;
    livrable: string | null;
    debut: string | null;
    fin: string | null;
    continue: boolean;
    statut: string;
    avancement: number | null;
    roles: string[];
    // Seule la personne responsable (R) signale l'avancement de l'action.
    signalable: boolean;
    // « apercu » : partie ouverte en simple aperçu (titre, dates, statut) ; absent : détail.
    niveau?: 'apercu';
  }[];
  responsabilites: { actionId: string; acteur: string; role: string }[];
  jalons: {
    date: string;
    libelle: string;
    type: string;
    actionId: string | null;
    atteintLe: string | null;
  }[];
  // Le dirigeant seul voit les indicateurs.
  indicateurs: {
    libelle: string;
    unite: string;
    valeur: number | null;
    cible: number | null;
    tendance: string | null;
    favorable: boolean | null;
    progression: number | null;
  }[];
  // Les propositions de cette personne et la décision de Marc.
  propositions: PropositionClientVue[];
  // Actions principales faites sur le total (hors abandonnées) : le dirigeant, ou un membre à qui
  // Marc a ouvert l'avancement global.
  avancementGlobal?: { faites: number; total: number };
};

export type ExtrasPartage = {
  indicateurs?: IndicateurVue[];
  propositions?: PropositionClientVue[];
  ouvertures?: OuverturePartage[];
};

// Ce qu'une personne du client reçoit : calculé ici, avant tout envoi, pour que ce qu'elle ne doit pas
// voir ne quitte jamais l'OS. Aucune note privée : les champs sont recopiés un à un, jamais étalés.
export function contenuPourActeur(
  complet: PlanComplet,
  acteurId: string,
  extras: ExtrasPartage = {},
): ContenuPartage {
  const acteur = complet.acteurs.find((a) => a.id === acteurId);
  if (!acteur || acteur.camp !== 'client' || !acteur.profil) throw new ActeurNonPartageable();
  const dirigeant = acteur.profil === 'dirigeant';

  const rolesDe = (actionId: string) =>
    complet.responsabilites
      .filter((r) => r.actionId === actionId && r.acteurId === acteurId)
      .map((r) => r.role);

  // Ce qui est ouvert à un membre en plus de sa partie : action par action, le niveau le plus large.
  const ouvertures = dirigeant ? [] : (extras.ouvertures ?? []);
  const niveauOuvert = new Map<string, 'apercu' | 'detail'>();
  const ouvrirAction = (id: string, niveau: 'apercu' | 'detail') => {
    if (niveauOuvert.get(id) !== 'detail') niveauOuvert.set(id, niveau);
  };
  for (const o of ouvertures) {
    for (const a of complet.actions) {
      const dansLaCible =
        (o.cible === 'chantier' && a.chantierId === o.cibleId) ||
        (o.cible === 'action' && (a.id === o.cibleId || a.parentId === o.cibleId));
      if (!dansLaCible) continue;
      // Les sous-actions ne s'ouvrent qu'en détail.
      if (a.parentId !== null && o.niveau !== 'detail') continue;
      ouvrirAction(a.id, o.niveau);
    }
  }

  const actions = complet.actions
    .map((a) => ({ a, roles: rolesDe(a.id) }))
    .filter(({ a, roles }) => dirigeant || roles.length > 0 || niveauOuvert.has(a.id))
    .map(({ a, roles }) => ({
      a,
      roles,
      // Sa propre partie est toujours en détail.
      apercu: roles.length === 0 && !dirigeant && niveauOuvert.get(a.id) === 'apercu',
    }));
  const idsActions = new Set(actions.map(({ a }) => a.id));
  const idsApercu = new Set(actions.filter(({ apercu }) => apercu).map(({ a }) => a.id));
  const idsChantiers = new Set(actions.map(({ a }) => a.chantierId));
  const nom = new Map(complet.acteurs.map((x) => [x.id, x.libelle]));

  return {
    plan: {
      titre: complet.plan.titre,
      statut: complet.plan.statut,
      demarrage: complet.plan.demarrage,
    },
    personne: { libelle: acteur.libelle, profil: acteur.profil },
    chantiers: complet.chantiers
      .filter((c) => dirigeant || idsChantiers.has(c.id))
      .map((c) => ({ id: c.id, numero: c.numero, titre: c.titre })),
    actions: actions.map(({ a, roles, apercu }) => ({
      id: a.id,
      chantierId: a.chantierId,
      parentId: a.parentId,
      ref: a.ref,
      titre: a.titre,
      livrable: apercu ? null : (a.livrable ?? null),
      debut: a.debut ?? null,
      fin: a.fin ?? null,
      continue: a.continue,
      statut: a.statut,
      avancement: apercu ? null : (a.avancement ?? null),
      roles,
      signalable: roles.includes('R'),
      ...(apercu ? { niveau: 'apercu' as const } : {}),
    })),
    responsabilites: complet.responsabilites
      .filter((r) => idsActions.has(r.actionId) && !idsApercu.has(r.actionId))
      .map((r) => ({
        actionId: r.actionId,
        acteur: nom.get(r.acteurId) ?? '',
        role: r.role,
      })),
    jalons: complet.jalons
      // Un membre voit les jalons de ses actions seulement ; le dirigeant, tous.
      .filter((j) => dirigeant || (j.actionId !== null && idsActions.has(j.actionId)))
      .map((j) => ({
        date: j.date,
        libelle: j.libelle,
        type: j.type,
        actionId: j.actionId ?? null,
        atteintLe: j.atteintLe ?? null,
      })),
    indicateurs:
      dirigeant || ouvertures.some((o) => o.cible === 'indicateurs')
        ? (extras.indicateurs ?? []).map((i) => ({
            libelle: i.libelle,
            unite: i.unite,
            valeur: i.derniere?.valeur ?? null,
            cible: i.cible ?? null,
            tendance: i.tendance,
            favorable: i.favorable,
            progression: i.progression,
          }))
        : [],
    propositions: extras.propositions ?? [],
    ...(dirigeant || ouvertures.some((o) => o.cible === 'avancement')
      ? { avancementGlobal: avancementGlobal(complet) }
      : {}),
  };
}

function avancementGlobal(complet: PlanComplet): { faites: number; total: number } {
  const principales = complet.actions.filter(
    (a) => a.parentId === null && a.statut !== 'abandonnee',
  );
  return {
    faites: principales.filter((a) => a.statut === 'faite').length,
    total: principales.length,
  };
}
