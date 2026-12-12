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
};

export type ExtrasPartage = {
  indicateurs?: IndicateurVue[];
  propositions?: PropositionClientVue[];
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

  const actions = complet.actions
    .map((a) => ({ a, roles: rolesDe(a.id) }))
    .filter(({ roles }) => dirigeant || roles.length > 0);
  const idsActions = new Set(actions.map(({ a }) => a.id));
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
    actions: actions.map(({ a, roles }) => ({
      id: a.id,
      chantierId: a.chantierId,
      parentId: a.parentId,
      ref: a.ref,
      titre: a.titre,
      livrable: a.livrable ?? null,
      debut: a.debut ?? null,
      fin: a.fin ?? null,
      continue: a.continue,
      statut: a.statut,
      avancement: a.avancement ?? null,
      roles,
      signalable: roles.includes('R'),
    })),
    responsabilites: complet.responsabilites
      .filter((r) => idsActions.has(r.actionId))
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
    indicateurs: dirigeant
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
  };
}
