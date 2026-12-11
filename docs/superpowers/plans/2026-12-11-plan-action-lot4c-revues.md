# Plan d'action, lot 4c : les revues

**Goal :** une revue se prépare (état du plan généré), se déroule (compte rendu de Marc), et ses décisions s'appliquent au plan par la conversation de modification déjà livrée.

**Spec :** `docs/superpowers/specs/2026-12-10-plan-action-design.md` (« Revues : préparation générée, compte rendu, décisions appliquées au plan »). Suite du lot 4a (suivi et historique).

## Règles retenues (rulings, à corriger si besoin)

- Les revues concernent un **plan formel validé ou actif** (pendant le suivi). Un plan commercial n'a ni suivi ni revue.
- **Préparer** une revue fige un instantané lisible : avancement, retards, jalons manqués, prochains jalons, et **ce qui a changé depuis la dernière revue** (lu dans l'historique du plan). « Propositions en attente » et « indicateurs » arriveront avec les lots 5 et 6.
- Une revue peut être rattachée à un jalon (type revue ou bilan) ; **la tenir** coche ce jalon comme atteint ce jour-là.
- **Décisions** : « Demander les changements à Claude » envoie le compte rendu dans la conversation de modification (mécanisme du lot 3c) ; Marc relit et applique. Les changements appliqués gardent cette demande comme raison dans l'historique.
- Une revue tenue n'a plus de compte rendu modifiable. On peut supprimer une revue non tenue.
- Tenir une revue est inscrit à l'historique du plan.

## Interfaces

- Table `plan_revues` : `planId`, `jalonId` (set null), `date`, `statut` (`preparee` | `tenue`), `preparation` (jsonb), `compteRendu`, `tenueLe`.
- `src/plan-action/revues.ts` : `preparerRevue(db, instance, planId, {jalonId?, date?})`, `listerRevues`, `modifierRevue(db, instance, planId, revueId, {compteRendu?, statut?})`, `supprimerRevue`, `demanderDecisions(db, instance, planId, revueId)`.
- Routes : `GET|POST …/plans-action/:id/revues`, `PATCH|DELETE …/revues/:revueId`, `POST …/revues/:revueId/decisions`.
- Écran : onglet « Revues ».

## Tâches (test d'abord)

1. Schéma, migration, `revues.ts` et ses tests (préparation avec « depuis la dernière revue », refus sur brouillon / commercial, jalon coché à la tenue, compte rendu figé une fois tenue, suppression, décisions vers la conversation).
2. Routes et leurs tests.
3. Écran : onglet Revues et ses tests.
4. Vérification complète, essai navigateur.

## Review Focus

- Préparer une revue sur un plan sans historique ni retard : tout est vide, rien ne plante.
- Une deuxième revue ne répète pas dans « depuis la dernière revue » ce que la première a déjà couvert.
- Les décisions ne partent pas si Claude répond déjà ou si le compte rendu est vide.
- Une revue d'un autre espace est introuvable.
