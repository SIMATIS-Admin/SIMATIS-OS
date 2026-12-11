import { eq, sql } from 'drizzle-orm';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import type { GenreElement } from './saisie.js';
import { planActeurs, planActions, planHistorique, plansAction } from './schema.js';

type Valeurs = Record<string, unknown>;

// Un plan validé ou actif est « la référence » : ses changements sont tracés (spec, cycle de vie).
// Un brouillon se retouche sans bruit.
const STATUTS_TRACES = ['valide', 'actif'];

const NOM_GENRE: Record<GenreElement, { un: string; ajoute: string; supprime: string }> = {
  phases: { un: 'Phase', ajoute: 'Phase ajoutée', supprime: 'Phase supprimée' },
  acteurs: { un: 'Acteur', ajoute: 'Acteur ajouté', supprime: 'Acteur supprimé' },
  chantiers: { un: 'Chantier', ajoute: 'Chantier ajouté', supprime: 'Chantier supprimé' },
  actions: { un: 'Action', ajoute: 'Action ajoutée', supprime: 'Action supprimée' },
  responsabilites: {
    un: 'Responsabilité',
    ajoute: 'Responsabilité ajoutée',
    supprime: 'Responsabilité supprimée',
  },
  jalons: { un: 'Jalon', ajoute: 'Jalon ajouté', supprime: 'Jalon supprimé' },
};

// Les champs qui comptent pour l'historique. La note privée et l'ordre d'affichage n'y figurent pas :
// la première n'a pas à voyager, le second n'est pas une décision.
const CHAMPS: Record<string, string> = {
  titre: 'titre',
  libelle: 'libellé',
  livrable: 'livrable',
  debut: 'début',
  fin: 'fin',
  date: 'date',
  du: 'du',
  au: 'au',
  continue: 'activité continue',
  statut: 'statut',
  avancement: 'avancement',
  type: 'type',
  description: 'description',
  camp: 'camp',
  domaine: 'domaine',
  profil: 'profil',
  priorite: 'priorité',
  couleur: 'couleur',
  role: 'rôle',
};
const STATUTS_LIBELLES: Record<string, string> = {
  a_venir: 'à venir',
  en_cours: 'en cours',
  faite: 'faite',
  bloquee: 'bloquée',
  abandonnee: 'abandonnée',
  brouillon: 'brouillon',
  valide: 'validé',
  envoye: 'envoyé',
  actif: 'actif',
  clos: 'clos',
};

const JOUR = /^\d{4}-\d{2}-\d{2}$/;
// « AAAA-MM-JJ » devient « JJ/MM/AAAA » : c'est ainsi que Marc lit une date.
export const jourFr = (jour: string): string =>
  JOUR.test(jour) ? jour.split('-').reverse().join('/') : jour;

const enTexte = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : JSON.stringify(v);

function valeur(champ: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return 'vide';
  if (typeof v === 'boolean') return v ? 'oui' : 'non';
  const texte = enTexte(v);
  if (champ === 'statut') return STATUTS_LIBELLES[texte] ?? texte;
  if (champ === 'avancement') return `${texte} %`;
  if (JOUR.test(texte)) return jourFr(texte);
  return texte.length > 60 ? `${texte.slice(0, 57)}…` : texte;
}

// Le nom d'un élément tel qu'on le lit dans le plan : « 1.2 « Former l'équipe » ».
export async function nomElement(tx: Tx, genre: GenreElement, ligne: Valeurs): Promise<string> {
  switch (genre) {
    case 'actions':
      return `${String(ligne.ref)} « ${String(ligne.titre)} »`;
    case 'chantiers':
      return `${String(ligne.numero)} « ${String(ligne.titre)} »`;
    case 'responsabilites': {
      const [acteur] = await tx
        .select({ libelle: planActeurs.libelle })
        .from(planActeurs)
        .where(eq(planActeurs.id, ligne.acteurId as string));
      const [action] = await tx
        .select({ ref: planActions.ref })
        .from(planActions)
        .where(eq(planActions.id, ligne.actionId as string));
      return `${String(ligne.role)} de « ${acteur?.libelle ?? '?'} » sur ${action?.ref ?? '?'}`;
    }
    default:
      return `« ${String(ligne.libelle)} »`;
  }
}

export const decrireAjout = (genre: GenreElement, nom: string): string =>
  `${NOM_GENRE[genre].ajoute} : ${nom}`;
export const decrireSuppression = (genre: GenreElement, nom: string): string =>
  `${NOM_GENRE[genre].supprime} : ${nom}`;

// Ce qui a vraiment changé entre l'état d'avant et les valeurs reçues ; rien si rien n'a changé.
export function decrireModification(
  genre: GenreElement,
  nom: string,
  avant: Valeurs,
  recu: Valeurs,
): string | null {
  const parties: string[] = [];
  for (const [champ, apres] of Object.entries(recu)) {
    if (champ === 'atteintLe') {
      if ((avant.atteintLe ?? null) === (apres ?? null)) continue;
      parties.push(apres ? `atteint le ${valeur('date', apres)}` : 'plus atteint');
      continue;
    }
    const libelle = CHAMPS[champ];
    if (!libelle || enTexte(avant[champ] ?? '') === enTexte(apres ?? '')) continue;
    parties.push(`${libelle} ${valeur(champ, avant[champ])} → ${valeur(champ, apres)}`);
  }
  return parties.length ? `${NOM_GENRE[genre].un} ${nom} : ${parties.join(' ; ')}` : null;
}

export const statutLibelle = (statut: string): string => STATUTS_LIBELLES[statut] ?? statut;

// Les changements de l'en-tête du plan (titre, démarrage) ; le statut a sa propre entrée.
export function decrirePlan(
  avant: { titre: string; demarrage: string | null; demarrageConfirme: boolean },
  patch: { titre?: string; demarrage?: string | null; demarrageConfirme?: boolean },
): string | null {
  const parties: string[] = [];
  if (patch.titre !== undefined && patch.titre.trim() !== avant.titre)
    parties.push(`titre « ${avant.titre} » → « ${patch.titre.trim()} »`);
  if (patch.demarrage !== undefined && patch.demarrage !== avant.demarrage)
    parties.push(
      `démarrage ${valeur('date', avant.demarrage)} → ${valeur('date', patch.demarrage)}`,
    );
  if (patch.demarrageConfirme !== undefined && patch.demarrageConfirme !== avant.demarrageConfirme)
    parties.push(
      `démarrage confirmé ${valeur('', avant.demarrageConfirme)} → ${valeur('', patch.demarrageConfirme)}`,
    );
  return parties.length ? `Plan : ${parties.join(' ; ')}` : null;
}

export function decrireDecalage(jours: number, ancien: string, nouveau: string): string {
  const n = Math.abs(jours);
  const duree = `${n} jour${n > 1 ? 's' : ''}`;
  return `Démarrage ${jours > 0 ? 'décalé' : 'avancé'} de ${duree} : du ${jourFr(ancien)} au ${jourFr(nouveau)}`;
}

const abreger = (texte: string | undefined, max = 200) =>
  texte && texte.length > max ? `${texte.slice(0, max - 1)}…` : texte;

type Options = { raison?: string | null | undefined; force?: boolean };

// Inscrit un changement dans l'historique du plan, si le plan est validé ou actif (ou si `force`, pour
// les changements de statut eux-mêmes). Le résumé est calculé à la demande : un brouillon n'en paie pas le coût.
export async function tracer(
  tx: Tx,
  planId: string,
  resume: () => string | null | Promise<string | null>,
  options: Options = {},
): Promise<void> {
  if (!options.force) {
    const [plan] = await tx
      .select({ statut: plansAction.statut })
      .from(plansAction)
      .where(eq(plansAction.id, planId));
    if (!plan || !STATUTS_TRACES.includes(plan.statut)) return;
  }
  const texte = await resume();
  if (!texte) return;
  await tx.insert(planHistorique).values({
    instanceId: currentInstance,
    planId,
    resume: texte,
    // Une raison longue (compte rendu de revue) se lit mieux abrégée : le texte entier reste dans la conversation.
    raison: abreger(options.raison?.trim()) || null,
    // Plusieurs changements d'une même transaction restent dans l'ordre où ils ont eu lieu.
    createdAt: sql`clock_timestamp()`,
  });
}
