# Plan d'action, livraison 3c : la conversation de modification — plan d'exécution

> Exécution inline. Spec : `docs/superpowers/specs/2026-12-10-plan-action-design.md` (« Conversation : Marc demande un changement à Claude ; Claude propose le changement, Marc l'applique »). Lot 3 : 3a cycle de vie (#513), 3b premier jet (#517), **3c conversation** (ici).

**But :** depuis un plan rempli et non figé, Marc écrit un changement en français (« décale le chantier 3 d'un mois », « ajoute une revue trimestrielle »). Claude répond par un message et des changements **proposés**, lisibles ; Marc applique tout ou une partie, ou écarte. Rien ne change sans son clic.

## Global Constraints
- Dépôt public : données fictives. Migration par `npm run db:generate`.
- Claude sans outil : il rend un JSON (`{ texte, operations }`) validé par le serveur (modèle : `src/runner/plan-brouillon.ts`).
- Un changement proposé n'est jamais appliqué par l'exécuteur : seul le clic de Marc, via l'API de l'écran, passe par les fonctions du plan (`ajouterElement`, `modifierElement`, `supprimerElement`) et donc par leurs règles (plan figé refusé, dates cohérentes, profils).

## Décisions (rulings)
- Jeu **fermé** d'opérations : `decaler` (action, sous-actions et jalons liés d'une action, ou d'un chantier ; en mois et/ou jours ; les actions faites ou abandonnées ne bougent pas), `ajouter_chantier`, `ajouter_action` (dans un chantier ou sous une action), `modifier_action`, `supprimer_action` (refusée s'il reste des sous-actions), `ajouter_jalon`, `supprimer_jalon`, `assigner`. Les éléments se désignent par leur référence (« 2.1 ») ou leur numéro de chantier, jamais par identifiant.
- Application **atomique** : toutes les opérations choisies dans une seule transaction ; la première qui échoue annule tout et son message s'affiche.
- La conversation vit dans `plans_action.conversation` (jsonb : messages, demande en cours, dernière erreur), jamais dans les versions figées ni dans ce que verra le client. 30 messages gardés.
- Les références des changements proposés sont contrôlées dès le retour de Claude : une référence inconnue fait échouer la réponse (« Reformulez ») plutôt que d'afficher un changement inapplicable.
- Une seule demande à la fois par plan.

## Tâches
1. **Opérations** — migration `plans_action.conversation`, `src/plan-action/conversation-ops.ts` : `operationSchema`, `decrire(op)`, `rendrePlanTexte(complet)`, `appliquerOperations(db, instance, planId, ops)`. Tests : chaque opération, décalage (action, chantier, actions faites immobiles, jalons liés), atomicité, plan figé refusé, références inconnues.
2. **Demande, retour, application** — `src/plan-action/conversation.ts` + routes `POST …/conversation`, `POST …/conversation/:messageId/appliquer`, `…/ecarter`, `DELETE …/conversation` (annule la demande en cours) ; exécuteur `GET/POST /api/runner/plan-conversations`. Tests : demande refusée (vide, figé, déjà en cours), retour valide, retour à référence inconnue, application partielle, écart, isolation des espaces.
3. **Exécuteur** — `src/runner/plan-conversation.ts` (prompt, JSON, passage) + passe dans `runner.ts`.
4. **Écran** — `Conversation.tsx` dans `PlanVue` : fil des messages, zone de saisie, changements proposés avec cases à cocher, « Appliquer » / « Écarter », attente avec relecture régulière.
5. Vérification, essai navigateur, PR, CI, merge, déploiement, exécuteur relancé, second cerveau, mémoire.
