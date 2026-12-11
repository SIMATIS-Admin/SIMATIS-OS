# Plan d'action, lot 5 : les indicateurs

**Goal :** un plan formel suit des indicateurs qui se mettent à jour tout seuls depuis la copie du CRM de son espace, avec courbe, cible et tendance ; une saisie manuelle reste possible pour un chiffre hors CRM.

**Spec :** `docs/superpowers/specs/2026-12-10-plan-action-design.md` (« Indicateurs automatiques », « Vue indicateurs : cible, relevés, courbe, tendance », « Revues : … indicateurs »). Cockpit : son lot 3 attend ces indicateurs.

## Règles retenues (rulings, à corriger si besoin)

- Un indicateur appartient à un **plan formel** (le plan commercial n'a pas d'indicateurs, spec). On peut le définir dès le brouillon ; les relevés automatiques ne se font que sur un plan **validé ou actif**.
- **Mesures du catalogue**, calculées sur le CRM de l'espace du plan (pour un mandat, la copie tenue par le relais) :
  - sur une période (flux, rattrapables dans le passé) : rendez-vous (hors « ignorés »), opportunités créées, commandes signées (début d'engagement de l'affaire gagnée, à défaut sa dernière mise à jour, comme le cockpit), activités enregistrées ;
  - à l'instant du relevé (stock, jamais reconstitués dans le passé) : opportunités chaudes (score de qualification ≥ 12), pipeline ouvert (montants ponctuels + engagements récurrents), avancement du plan (%).
  - « Taux de réponse » est écarté : la copie ne garde que des compteurs de mails sans date de période.
- **Relevé** par période (semaine du lundi au dimanche, mois, trimestre civils, jours de Paris), conservé pour la courbe. La période en cours est mise à jour à chaque passage ; une période passée garde sa dernière valeur.
- **Manuel en exception** : un relevé saisi à la main prime sur l'automatique et n'est jamais écrasé ; le supprimer rend la main à l'automatique. Un indicateur « saisie manuelle » n'a que des relevés manuels.
- **Tout seul** : un passage toutes les heures sur les plans validés ou actifs des espaces qui ont le module, plus un bouton « Mettre à jour maintenant » et un premier relevé à la création.
- **Tendance** : dernière période terminée comparée à la précédente (écart de plus de 2 % = hausse ou baisse), lue selon le sens voulu de l'indicateur (hausse ou baisse souhaitée).
- Les indicateurs ne font pas partie des versions figées. Créer, modifier, supprimer un indicateur ou saisir un relevé manuel est tracé à l'historique d'un plan validé ou actif.
- La préparation d'une revue ajoute la dernière valeur, la cible et la tendance de chaque indicateur.

## Interfaces

- Tables `plan_indicateurs` (libellé, mesure, unité, fréquence, sens, cible, valeur de départ, début) et `plan_releves` (indicateur, début de période, valeur, origine `auto` | `manuel`) ; migration 0138.
- `src/plan-action/periodes.ts` : `debutPeriode`, `periodeSuivante`, `periodesJusqua`.
- `src/plan-action/mesures-plan.ts` : `CATALOGUE`, `mesurerPlan`.
- `src/plan-action/indicateurs.ts` : `listerIndicateurs`, `creerIndicateur`, `modifierIndicateur`, `supprimerIndicateur`, `saisirReleve`, `supprimerReleve`, `releverPlan`, `releverTous`.
- Routes : `GET|POST …/plans-action/:id/indicateurs`, `PATCH|DELETE …/indicateurs/:indId`, `POST …/indicateurs/:indId/releves`, `DELETE …/indicateurs/:indId/releves/:periode`, `POST …/indicateurs/relever`.
- Écran : onglet « Indicateurs » (plan formel), courbe SVG avec ligne de cible.

## Tâches (test d'abord)

1. Périodes (`periodes.ts`) et tests.
2. Schéma, migration, mesures du catalogue sur un CRM fictif, tests.
3. Service des indicateurs et relevés (créer, relever, manuel prioritaire, tendance de lecture), tests.
4. Routes, passage horaire, préparation de revue, tests.
5. Écran : onglet, formulaire, courbe, saisie manuelle, tests.
6. Vérification complète, essai navigateur, PR.

## Review Focus

- Un plan sans aucune donnée CRM : valeurs à 0, pas d'erreur.
- Un plan brouillon ou clos : aucun relevé automatique.
- Un indicateur créé en retard sur un plan ancien : les périodes de flux passées sont rattrapées, pas celles de stock.
- Fuseau : une activité à 23 h 30 le dernier jour du mois (Paris) compte dans ce mois.
- Cible ou valeur de départ vides : la courbe et la tendance s'affichent quand même.
