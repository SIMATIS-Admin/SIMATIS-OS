# Inbox, livraison 2 : routine de tri, paquets et acquittement

**But :** une routine Claude propose une décision par entrée ouverte ; Marc acquitte par paquet, et peut annuler.

**Conception :** `docs/superpowers/specs/2026-12-22-inbox-tri-assistant-design.md` (sections « Le tri »).

**Architecture :** la proposition est stockée sur l'entrée (`sujets.tri`, jsonb). La routine `tri` (skill `trier-inbox`) lit par `entrees_a_trier` et écrit par `proposer_tri`, rien d'autre. L'écran lit les paquets (`GET inbox/tri`) et acquitte, écarte ou annule par lot ; dans Mon activité, chaque entrée est modifiée dans son propre espace.

## Contraintes

- Dépôt public : données fictives seulement dans les tests et la skill.
- Rien n'est envoyé. Rien n'est appliqué sans acquittement, sauf la priorité de ce qui reste à traiter.
- Un choix de Marc n'est jamais écrasé : modifier, remettre à traiter ou sortir d'un paquet marque l'entrée `ecarte`.
- Plafond de 200 entrées par espace et par passage.
- Une migration (colonne `tri`) ; aucune nouvelle table.

## Points de vigilance

- Entrée traitée par Marc entre la proposition et l'acquittement : refusée, pas d'erreur.
- Création de tâche simulée (écritures réelles fermées) : l'entrée reste à traiter et le dit.
- `doublon` vers une entrée absente, fermée ou elle-même : proposition ignorée.
- Annulation d'une tâche HubSpot ou déjà modifiée : la tâche reste, l'entrée revient.
- Mon activité : acquittement d'entrées de plusieurs espaces en un appel.

## Tâches

### 1. Stockage et service (`src/inbox/schema.ts`, `src/inbox/tri.ts`, `src/inbox/tri.test.ts`, migration)

- `DECISIONS_TRI = ['classer','tache','repondre','doublon','a_voir']`, type `TriSujet` : `{ etat: 'ecarte'; le }` ou `{ etat: 'propose' | 'acquitte'; decision; raison; proposeLe; doublonDe; echeance }`.
- `entreesATrier(tx)` : entrées `a_traiter`, hors `a_valider`, sans tri (ou modifiées depuis la proposition), 200 au plus, avec `doublonProbableDe` calculé par le code (même contact ou même origine, même titre normalisé).
- `proposerTri(tx, propositions, maintenant)` → `{ enregistrees, ignorees: { id, raison }[] }`.
- `triEnAttente(db, instance)` → `{ proposeLe, total, enCours, paquets }`.
- `acquitterTri(db, instance, ids, deps)`, `ecarterTri(db, instance, ids)`, `annulerTri(db, instance, ids)`, `lancerTri(db, instance)`.
- `modifierSujet`, `remettreATraiter` et le lot (`modifier`, `a_traiter`) posent `tri = { etat: 'ecarte' }`.

### 2. Routine (`src/routines/schema.ts`, `params.ts`, `planification.ts`, `src/inbox/outils-mcp.ts`, `src/runner/runner.ts`, `runner/skills/trier-inbox/SKILL.md`)

- Clé `tri`, réglage `declenchement` : « Après chaque routine Inbox » (défaut) ou « À la demande seulement ».
- Planification : une fois après la routine Inbox terminée du jour, s'il y a des entrées à trier.
- Exécuteur : `SKILL_TRI`, `OUTILS_TRI` (liste fermée), sans fichiers ni web.
- Tests : outils MCP, planification, arguments de l'exécuteur, skill alignée sur la routine.

### 3. API (`src/api/routes.ts`, `src/inbox/tri.routes.test.ts`)

`GET inbox/tri`, `POST inbox/tri/acquitter`, `/ecarter`, `/annuler` (corps `{ ids }`, 1 à 200), `POST inbox/tri/lancer`.

### 4. Écran (`web/src/api.ts`, `web/src/pages/inbox/Tri.tsx`, `Tri.test.tsx`, `web/src/pages/Inbox.tsx`, `styles.css`)

Bandeau « Tri du JJ/MM · n entrées », paquets dépliables, lignes cochées d'avance avec leur raison, « Acquitter » (les lignes décochées sortent du tri), « Masquer » pour les paquets sans effet, message avec « Annuler », bouton « Trier maintenant ».

### 5. Vérification et livraison

`npm run verify`, essai dans le navigateur sur une base jetable, PR, CI, merge, déploiement, skill copiée sur le poste et exécuteur relancé, second cerveau.
