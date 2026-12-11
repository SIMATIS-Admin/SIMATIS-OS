# Plan d'action, livraison 3b : le premier jet — plan d'exécution

> Exécution inline. Spec : `docs/superpowers/specs/2026-12-10-plan-action-design.md` (« Naissance d'un plan »). Lot 3 : 3a cycle de vie (livré, PR #513), **3b premier jet** (ici), 3c conversation de modification.

**But :** un plan vide reçoit un premier jet, soit repris de l'export de l'atelier stratégique, soit rédigé par Claude depuis le diagnostic de l'entreprise ou des notes. Marc le retravaille ensuite dans le tableau, le Gantt ou (3c) en conversation.

## Global Constraints
- Dépôt public : données fictives. Migration par `npm run db:generate`. Confidentialité : le contenu envoyé à Claude ne sort jamais dans le dépôt.
- Le premier jet ne s'écrit que dans un plan **vide** (aucun chantier, aucune action) et non figé : jamais d'écrasement du travail de Marc.
- Claude sans outil : il rend un JSON validé par le serveur (modèle : « préparer le périmètre d'un devis », `src/runner/devis-preparation.ts`). L'exécuteur ne tourne que si le pilote a engagé Claude.

## Décisions (rulings)
- Le premier jet décrit les dates en **mois** (`debutMois` 1…, `dureeMois`) à partir du démarrage du plan : plus fiable que des dates écrites par Claude. Sans démarrage, il est posé au premier du mois suivant, non confirmé.
- Une seule couche de sous-actions, comme le reste du plan. Responsables désignés par le nom d'un acteur proposé ; un nom inconnu est ignoré.
- Export de l'atelier : un chantier par `bloc`, une action par tâche (fin = échéance, pas de début), un acteur par `responsable` (camp client si le nom évoque le client ou le dirigeant, sinon SIMATIS), indicateur repris dans le livrable.
- Sources du premier jet par Claude : `diagnostic` (dernier diagnostic de l'entreprise du plan commercial : contexte, préconisations, plan d'action de la revue, extrait du rapport) ou `notes` (texte collé : discussions, transcriptions, contrat).
- État de la demande dans `plans_action.brouillon` (jsonb) : `demandee` puis effacée au succès ; `echec` avec message conservé jusqu'à nouvelle demande.

## Tâches
1. **Cœur** — migration (`plans_action.brouillon`), `src/plan-action/brouillon.ts` : `propositionPlanSchema`, `appliquerProposition(tx, instance, planId, proposition)`, `propositionDepuisAtelier(json)`, `importerAtelier(db, instance, planId, json)`. Tests : application complète (acteurs, chantiers numérotés, actions réf. 1.1, sous-actions 1.1.1, responsabilités, jalons, dates par mois, démarrage par défaut), refus d'un plan non vide ou figé, mapping atelier, JSON atelier invalide.
2. **Demande et retour** — `demanderBrouillon`, `brouillonsAPreparer`, `poserBrouillon`, `annulerBrouillon` ; routes `POST/DELETE …/plans-action/:id/brouillon`, `POST …/import-atelier`, runner `GET /api/runner/plan-brouillons`, `POST …/:id`. Tests : demande refusée (plan non vide, sans diagnostic, sans texte), contexte construit, retour valide qui remplit le plan, retour invalide ou plan devenu non vide → échec conservé, isolation des espaces.
3. **Exécuteur** — `src/runner/plan-brouillon.ts` (prompt, lecture tolérante du JSON, passage) + passe périodique dans `runner.ts`. Tests : prompt (données jamais prises pour des consignes), JSON entouré de ```json, échec, réessai espacé.
4. **Écrans** — `PlanVue` : plan vide → panneau « Premier jet » (export de l'atelier collé, Claude depuis le diagnostic, Claude depuis des notes), état « Claude rédige… » avec relecture automatique, message d'échec avec nouvel essai. Tests de l'écran.
5. Vérification globale, essai navigateur (import atelier fictif ; demande Claude avec retour simulé par l'API runner), PR, CI, merge, déploiement, second cerveau, mémoire.
