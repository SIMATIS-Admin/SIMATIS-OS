# Plan d'action, lot 4a : retards, jalons atteints, historique

**Goal :** le plan se suit. Ce qui est en retard se voit (calculé, jamais saisi), un jalon se marque atteint, et toute modification d'un plan validé ou actif est inscrite à l'historique.

**Spec :** `docs/superpowers/specs/2026-12-10-plan-action-design.md` (cycle de vie, « Suivi », lot 4).

## Découpage du lot 4

| Livraison | Contenu | Fini quand |
| --- | --- | --- |
| **4a** (ce plan) | Retards et jalons manqués calculés, jalon « atteint », onglet Suivi, historique des modifications | un plan validé dont on décale une date montre le retard et l'entrée d'historique |
| 4b | Lien avec l'Agenda : une action dont Marc est responsable devient une tâche de l'Agenda, cocher la tâche fait avancer le plan | cocher une tâche dans l'Agenda met l'action à « faite » |
| 4c | Revues : préparation générée, compte rendu, décisions appliquées | une revue fictive se prépare et s'applique |
| 4d | Écart avec la version de référence (fantôme du Gantt) et référence externe (dates d'un contrat) | l'écart prévu / réalisé se voit |

## Règles retenues (rulings, à corriger si besoin)

- **En retard** : fin passée, action ni faite ni abandonnée, activité non continue. Une sous-action compte pour elle-même.
- **Jalon manqué** : date passée et jalon non atteint. Un jalon « atteint » porte la date où on l'a coché (`atteint_le`).
- **Historique** : seulement pour un plan validé ou actif (« modifications après validation : tracées »). Un brouillon se modifie sans bruit ; le passage à validé, à actif ou à clos est lui-même tracé.
- **Acteur** de l'historique : `marc` pour l'instant ; la colonne existe pour le client (lot 6).
- **Aujourd'hui** : le jour courant à Paris, côté serveur.

## Interfaces

- `src/plan-action/suivi.ts` : `calculerSuivi(complet: PlanComplet, aujourdhui: string): Suivi` avec `Suivi = { avancement: {faites, total, pourcentage}, retards: {ref, titre, fin, jours}[], jalonsManques: {libelle, date, jours}[], prochainsJalons: {libelle, date, type}[] }` ; `aujourdhuiParis(): string`.
- `src/plan-action/historique.ts` : `tracer(tx, planId, entree)`, `listerHistorique(db, instance, planId)`, `decrireModification(genre, avant, apres, complet)`.
- Routes : `GET /api/i/:slug/plans-action/:id/suivi`, `GET /api/i/:slug/plans-action/:id/historique`.
- Colonnes : `plan_jalons.atteint_le date`, table `plan_historique`.

## Tâches (test d'abord)

1. `suivi.ts` : tests (retard, continue, faite, abandonnée, sous-action, jalon manqué et atteint, prochains jalons, avancement) puis code.
2. Schéma et migration : `atteint_le`, `plan_historique` ; `jalonPatch` accepte `atteintLe` ; enregistrement dans `metier-tables.ts`.
3. `historique.ts` et branchement : ajout, modification, suppression d'élément, décalage, version figée, changement de statut, conversation appliquée (la demande de Marc sert de raison) ; GET de lecture ; tests dont l'isolation entre instances et le silence en brouillon.
4. Route `suivi` ; `listPlans` renvoie `nbRetards` et `prochainJalon`.
5. Web : onglet Suivi (avancement, retards, jalons manqués, prochains jalons, historique), case « atteint » sur les jalons, mention « en retard » dans le tableau, retards dans la liste des plans ; tests.
6. Vérification complète, essai navigateur.

## Review Focus

- Un plan sans date ni action : le suivi ne plante pas et renvoie des zéros.
- Une action sans date de fin n'est jamais en retard.
- Aucune note privée dans l'historique (le résumé ne cite pas `notePrivee`).
- L'historique d'une instance n'est jamais lu depuis une autre.
