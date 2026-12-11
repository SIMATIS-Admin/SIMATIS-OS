# Plan d'action, lot 4d : l'écart avec la référence et les dates du contrat

**Goal :** voir sur le Gantt, d'un coup d'œil, ce qui a bougé depuis la version de référence (barres fantômes et liste des écarts), et poser les dates d'un contrat pour voir ce qui les dépasse.

**Spec :** `docs/superpowers/specs/2026-12-10-plan-action-design.md` (« référence en fantôme (écart visible) » ; « référence externe (dates d'un contrat) »). Dernier volet du lot 4 (suivi).

## Règles retenues (rulings, à corriger si besoin)

- La **référence** est la dernière version figée (comme dans `versions.ts`). Sans version figée, ou si elle est identique au plan, le Gantt n'affiche rien de plus et le dit.
- **Écart** d'une action = jours calendaires entre sa date de fin dans la référence et sa date de fin actuelle (positif = repoussée). Le début est comparé aussi pour l'affichage du fantôme. Une action absente de la référence est « ajoutée », une action de la référence absente du plan est « retirée » (comptée, pas dessinée).
- Les écarts se calculent côté écran à partir du plan et du contenu de la version (déjà au même format) : pas de nouvelle route pour cela.
- **Dates du contrat** : une table à part (`plan_dates_contrat`), parce que ces dates ne bougent pas quand on décale le plan et ne font pas partie des versions. Chaque date a un libellé, un jour et, facultativement, l'action qu'elle borne.
- **Dépassement** : une action liée dont la fin dépasse la date du contrat et qui n'est ni faite ni abandonnée est signalée « dépasse de n j ».
- Ajouter, modifier ou supprimer une date du contrat est tracé à l'historique d'un plan validé ou actif, comme les autres éléments.
- Le PDF exporté ne montre ni fantômes ni dates du contrat (il sert au client ; le lot « version client » décidera).

## Interfaces

- Table `plan_dates_contrat` : `planId`, `date`, `libelle`, `actionId` (set null).
- `src/plan-action/contrat.ts` : `listerDatesContrat`, `ajouterDateContrat`, `modifierDateContrat`, `supprimerDateContrat`.
- Routes : `GET|POST …/plans-action/:id/contrat`, `PATCH|DELETE …/contrat/:dateId`.
- Écran : `gantt/ecart.ts` (`ecartReference`, `depassementsContrat`), fantômes et repères du contrat dans `GanttVue`, bouton « Écart avec la référence » dans `BarreGantt`, bloc « Dates du contrat » sous le Gantt.

## Tâches (test d'abord)

1. Schéma, migration, `contrat.ts` et ses tests (CRUD, action d'un autre plan refusée, isolation des espaces, historique sur plan validé).
2. Routes et leurs tests.
3. `ecart.ts` et ses tests (écart, ajoutée, retirée, dépassement, action faite ignorée).
4. Gantt (fantômes, repères) et bloc « Dates du contrat » : tests d'écran.
5. Vérification complète, essai navigateur.

## Review Focus

- Un plan sans version figée (brouillon) : pas d'erreur, pas de fantôme.
- Une date de contrat sans action liée : repère seul, jamais de dépassement.
- Une action sans dates (non placée) : ni fantôme ni écart.
- Une action supprimée après avoir été liée à une date : la date garde son jour et perd le rattachement.
