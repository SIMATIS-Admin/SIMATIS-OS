import { and, eq } from 'drizzle-orm';
import { entreprises } from '../crm/schema.js';
import type { Executor } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { ajouterElement } from './elements.js';
import type { PlanAction } from './schema.js';
import { createPlan, verifier } from './service.js';

const NOM_ENTREPRISE = 'Entreprise Fictive (exemple)';

// Dates en « AAAA-MM-JJ », calculées en UTC : aucune heure ne compte dans un planning.
const jourDe = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const lundiDe = (d: Date) => {
  const midi = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return jourDe(midi - ((d.getUTCDay() + 6) % 7) * 864e5);
};
// Premier jour du mois `n` du plan (0 = le mois du démarrage) et son dernier jour (veille du suivant).
const debutMois = (depart: string, n: number) => {
  const [y, m, j] = depart.split('-').map(Number) as [number, number, number];
  return jourDe(Date.UTC(y, m - 1 + n, j));
};
const finMois = (depart: string, n: number) => jourDe(Date.parse(debutMois(depart, n + 1)) - 864e5);

// Un plan entièrement fictif pour essayer le module sans risque. Il passe par les mêmes fonctions que
// l'écran : les règles du plan s'appliquent donc à l'exemple.
export async function creerPlanExemple(
  db: Executor,
  instance: Instance,
  aujourdhui = new Date(),
): Promise<PlanAction> {
  verifier(instance);
  const depart = lundiDe(aujourdhui);
  const commercial = instance.type === 'propre';
  const entrepriseId = commercial ? await entrepriseExemple(db, instance) : undefined;
  const plan = await createPlan(db, instance, {
    titre: "Plan d'action — exemple fictif",
    nature: commercial ? 'commercial' : 'formel',
    entrepriseId,
    sourceType: 'autre',
    sourceRef: 'Exemple fictif',
    demarrage: depart,
  });
  const ajouter = (genre: Parameters<typeof ajouterElement>[3], valeurs: object) =>
    ajouterElement(db, instance, plan.id, genre, valeurs).then((r) => r.id);

  await ajouter('phases', {
    libelle: 'Semestre 1 : installer',
    debut: depart,
    fin: finMois(depart, 5),
  });
  await ajouter('phases', {
    libelle: 'Semestre 2 : amplifier',
    debut: debutMois(depart, 6),
    fin: finMois(depart, 11),
  });

  const consultant = await ajouter('acteurs', { camp: 'simatis', libelle: 'Consultant SIMATIS' });
  const dirigeant = await ajouter('acteurs', {
    camp: 'client',
    libelle: 'Dirigeant Fictif',
    profil: 'dirigeant',
  });
  const ventes = await ajouter('acteurs', {
    camp: 'client',
    libelle: 'Responsable Fictif des ventes',
    domaine: 'Ventes',
    profil: 'membre',
  });
  await ajouter('acteurs', { camp: 'tiers', libelle: 'Prestataire fictif', domaine: 'Outil' });

  const responsable = (
    actionId: string,
    acteurId: string,
    role: 'R' | 'A',
    du?: string,
    au?: string,
  ) => ajouter('responsabilites', { actionId, acteurId, role, du, au });

  // Chaque ligne : titre, début (mois), fin (mois), statut, responsable (null : ajouté à la main), décideur.
  type Ligne = [string, number, number, 'a_venir' | 'en_cours' | 'faite', string | null, string?];
  const actions = async (chantierId: string, lignes: Ligne[], extra: object[] = []) => {
    const ids: string[] = [];
    for (const [i, [titre, m1, m2, statut, r, a]] of lignes.entries()) {
      const id = await ajouter('actions', {
        chantierId,
        titre,
        debut: debutMois(depart, m1),
        fin: finMois(depart, m2),
        statut,
        livrable: 'Livrable fictif',
        ...extra[i],
      });
      if (r) await responsable(id, r, 'R');
      if (a) await responsable(id, a, 'A');
      ids.push(id);
    }
    return ids;
  };

  const outil = await ajouter('chantiers', { titre: "L'outil", priorite: 'Priorité 1' });
  await actions(outil, [
    ['Mettre en service la version bêta', 0, 0, 'faite', consultant, dirigeant],
    ['Régler le scoring et les relances', 1, 2, 'en_cours', consultant, dirigeant],
    ['Construire le tableau de bord', 3, 3, 'a_venir', consultant, dirigeant],
  ]);

  const chiffres = await ajouter('chantiers', { titre: 'Les chiffres', priorite: 'Priorité 2' });
  const [, hebdo] = await actions(
    chiffres,
    [
      ['Mesurer le point de départ', 0, 0, 'faite', consultant],
      ['Point hebdomadaire de dix minutes', 0, 11, 'en_cours', null],
      ['Bilans trimestriels', 2, 11, 'a_venir', consultant, dirigeant],
    ],
    [{}, { continue: true }],
  );
  // Passage de relais sur une même action : le consultant mène, puis l'équipe tient.
  await ajouter('responsabilites', {
    actionId: hebdo!,
    acteurId: consultant,
    role: 'R',
    du: depart,
    au: finMois(depart, 1),
  });
  await ajouter('responsabilites', {
    actionId: hebdo!,
    acteurId: ventes,
    role: 'R',
    du: debutMois(depart, 2),
  });
  await responsable(hebdo!, consultant, 'A');

  const methode = await ajouter('chantiers', { titre: 'La méthode', priorite: 'Priorité 3' });
  const [qualification] = await actions(methode, [
    ['Qualification notée', 1, 2, 'en_cours', consultant, dirigeant],
    ['Argumentaire et kit produit', 2, 3, 'a_venir', ventes, consultant],
    ['Modèles de devis', 3, 4, 'a_venir', ventes, consultant],
  ]);
  for (const titre of ['Écrire la grille de notes', 'Former l’équipe à la grille']) {
    await ajouter('actions', {
      parentId: qualification!,
      titre,
      debut: debutMois(depart, 1),
      fin: finMois(depart, 2),
    });
  }

  await ajouter('jalons', {
    date: finMois(depart, 2),
    libelle: 'Revue du trimestre',
    type: 'revue',
  });
  await ajouter('jalons', { date: finMois(depart, 5), libelle: 'Bilan du mois 6', type: 'bilan' });
  await ajouter('jalons', {
    date: finMois(depart, 5),
    libelle: 'Décision sur la suite',
    type: 'decision',
  });
  return plan;
}

// L'entreprise fictive est créée une fois : rejouer l'exemple ne multiplie pas les fiches.
async function entrepriseExemple(db: Executor, instance: Instance): Promise<string> {
  return withInstance(db, instance.id, async (tx) => {
    const [existante] = await tx
      .select({ id: entreprises.id })
      .from(entreprises)
      .where(and(eq(entreprises.instanceId, instance.id), eq(entreprises.nom, NOM_ENTREPRISE)));
    if (existante) return existante.id;
    const [creee] = await tx
      .insert(entreprises)
      .values({ instanceId: instance.id, nom: NOM_ENTREPRISE })
      .returning({ id: entreprises.id });
    return creee!.id;
  });
}
