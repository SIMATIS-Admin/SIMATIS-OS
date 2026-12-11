# Plan d'action, livraison 3a : le cycle de vie — plan d'exécution

> Exécution inline (superpowers:executing-plans). Spec : `docs/superpowers/specs/2026-12-10-plan-action-design.md` (« Cycle de vie », lot 3). Lot 3 découpé en trois PR : **3a** cycle de vie (ici), 3b brouillon par Claude, 3c conversation de modification.

**But :** un plan commercial fictif, rédigé dans « Mon activité », est envoyé (figé), puis copié à la signature dans l'espace du mandat en plan formel ; validé, le plan formel produit une v1 qui sert de référence.

## Global Constraints
- Dépôt public : données fictives uniquement. Pas de migration manuelle : `npm run db:generate`.
- Dates en « AAAA-MM-JJ ». Messages d'erreur en français, montrables tels quels (classe `PlanInvalide`).
- Le plan formel est une **copie** : le plan commercial reste tel qu'envoyé.

## Décisions (rulings)
- Statuts : `brouillon → valide → envoye` (commercial, `envoye` = figé) ; `brouillon → valide → actif → clos` (formel). `valide → brouillon` permis tant que rien n'est figé. Un plan commercial n'est jamais `actif` ni `clos` ; un plan formel n'est jamais `envoye`.
- Plan commercial `envoye` : aucune écriture (plan, éléments, décalage) sauf la note privée.
- Version = instantané JSON du plan sans notes privées. Créée au passage à `envoye` (commercial) ou à la première validation (formel) ; Marc peut en figer d'autres (formel `valide`/`actif`). La référence est la dernière version.
- Copie : acteurs sans lien contact (autre espace), sans notes privées, statut `brouillon`, `origine_plan_id` = plan commercial ; un seul plan formel par plan commercial ; démarrage donné = tout le plan se décale d'autant.
- Le plan commercial source se retrouve par l'entreprise d'origine du mandat (`config.origine.entrepriseId`) dans l'espace `propre`.

## Tâches
1. **Schéma et règles** — `STATUTS_PLAN` + `envoye` ; colonne `plans_action.origine_plan_id` ; table `plan_versions` (id, instance, plan_id cascade, numero, libelle, contenu jsonb ; unique plan+numero ; RLS) ; migration ; règles de transition dans `updatePlan`, garde « figé » dans `elements.ts` et `decalage.ts`. Tests : transitions permises/refusées par nature, écritures refusées sur plan envoyé (plan, élément, décalage).
2. **Versions** — `src/plan-action/versions.ts` : `listerVersions`, `figerVersion` ; instantané automatique à la validation/à l'envoi ; routes `GET/POST /api/i/:slug/plans-action/:id/versions`. Tests : v1 auto, v2 manuelle, refus sur brouillon/clos/commercial non envoyé, sans notes privées.
3. **Copie vers le plan formel** — `src/plan-action/copie.ts` : `planscommerciauxDisponibles(db, instance)` et `creerPlanFormel(db, instance, {planCommercialId, demarrage?})` ; routes `GET …/plans-action/commerciaux` et `POST …/plans-action/depuis-commercial`. Tests : copie fidèle (ids recalés, décalage, sans notes ni contacts), refus (pas un mandat, plan non envoyé, autre entreprise, déjà copié), isolation des instances.
4. **Écrans** — `web/src/api.ts` ; `PlanVue` : options de statut par nature, plan figé en lecture seule (+ bandeau), panneau Versions avec « Figer une nouvelle version » ; accueil (`PlanAction.tsx`) : « Depuis le plan commercial » dans un mandat ; export PDF d'un plan commercial en graduation M1, M2…
5. **Vérification globale**, essai navigateur, PR, CI, merge, déploiement, second cerveau, mémoire.
