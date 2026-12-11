# Montant proposé et obligatoire (livraison 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (inline, choisi par Marc) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Toute affaire créée à la main ou depuis le Radar porte un montant que le pilote a validé : l'OS propose le panier moyen (ou l'abonnement moyen), Marc valide ou modifie.

**Architecture:** Une fonction serveur `montantPropose` et sa route `GET …/pipeline/montant-propose`. Les routes de création exigent un `montant`. Côté web, un petit hook `useMontantPropose` pré-remplit le champ ; il sert au formulaire « Nouvelle affaire », à une fenêtre « Valider / Modifier » au passage Radar → Pipeline, et au formulaire d'ajout au Radar.

**Tech Stack:** TypeScript, Drizzle, Fastify, Vitest (`setupTestApp`), React.

**Spec:** `docs/superpowers/specs/2026-12-10-liens-auto-prenom-nom-design.md` (livraison 2).

## Global Constraints

- Aucune migration. La colonne `opportunites.montant` reste nullable ; les affaires déjà là (copiées de HubSpot) sans montant ne bougent pas.
- Montant proposé : moyenne des affaires **gagnées** de l'instance au même `modeFacturation` ; à défaut, moyenne de **toutes** les affaires ayant un montant ; à défaut, `null` (champ vide, Marc le remplit). Arrondi à l'entier. Un montant `null` ou `0` n'entre pas dans la moyenne.
- Montant obligatoire = entier ≥ 0 exigé par les routes `POST /api/i/:slug/opportunites`, `POST /api/i/:slug/contacts/:id/affaire` et `POST /api/i/:slug/radar/entrees`. `createOpportunite` (fonction) garde `montant?: number | null` : les appels internes et les tests existants ne changent pas.
- Dépôt public : données fictives uniquement ; aucun nom de client.
- Travail dans le worktree `~/Simatis-OS-worktrees/montant-propose` (branche `feature/montant-propose`) ; `git branch --show-current` avec chaque commit.

## Review Focus

- Instance sans aucune affaire : aucune proposition, le champ est vide et la validation reste bloquée tant qu'il est vide.
- Moyenne arrondie (ex. 10 000 et 15 001 → 12 501), jamais de décimale envoyée.
- Un abonnement récurrent n'est pas proposé avec la moyenne des ventes uniques (même mode d'abord).
- Marc modifie le montant proposé : c'est sa valeur qui part, pas la proposition.
- Création refusée côté serveur sans montant (400), même si l'écran est contourné.

---

### Task 1: `montantPropose` et sa route

**Files:**
- Create: `src/crm/montant-propose.ts`
- Modify: `src/api/routes.ts` (route GET près de `/api/i/:slug/pipeline`)
- Test: `src/crm/montant-propose.test.ts`

**Interfaces:**
- Produces: `montantPropose(tx: Tx, mode: 'spot' | 'recurrent'): Promise<number | null>` ; route `GET /api/i/:slug/pipeline/montant-propose?mode=spot|recurrent` → `{ montant: number | null }` (mode absent ou inconnu → 400).

- [ ] **Step 1: Write the failing tests** (`setupTestApp`, instances `inst` et `autre`, affaires insérées avec `t.owner.db`, appels dans `withInstance(t.app.db, inst.id, tx => …)`) : « moyenne des gagnées au même mode » (spot 10 000 et 15 001 gagnées, récurrent 500 gagnée → `spot` = 12501, `recurrent` = 500) ; « à défaut de gagnée du même mode, moyenne de toutes les affaires avec montant » ; « ignore montants null et 0 » ; « renvoie null sans affaire » ; « ignore les affaires d'une autre instance ». Test de route : `GET …/pipeline/montant-propose?mode=spot` renvoie `{ montant }`, `mode=autre` renvoie 400.
- [ ] **Step 2: Run** `npx vitest run src/crm/montant-propose.test.ts` — Expected: FAIL (module absent).
- [ ] **Step 3: Implement** `montantPropose` (deux requêtes `avg(montant)` filtrées par `currentInstance`, `montant > 0`, puis `clos = 'gagne'` et `modeFacturation = mode`, repli sur toutes les affaires) et la route.
- [ ] **Step 4: Run** le même test — Expected: PASS.
- [ ] **Step 5: Commit** `git add src/crm/montant-propose.ts src/crm/montant-propose.test.ts src/api/routes.ts` ; message « Montant proposé d'une affaire ».

### Task 2: Les routes de création exigent un montant

**Files:**
- Modify: `src/api/routes.ts` (`nouvelleOppSchema` ligne ~1965 : `montant: z.number().int().min(0)` obligatoire ; `POST …/contacts/:id/affaire` ; `entreeRadarSchema`)
- Modify: `src/crm/affaire-contact.ts` (`creerAffairePourContact(db, instance, contactId, saisie: { montant: number; modeFacturation?: 'spot' | 'recurrent' }, deps)`)
- Modify: `src/crm/ajout-radar.ts` (`EntreeRadar.montant: number`, passé à `createOpportunite`)
- Test: `src/crm/affaire-contact.test.ts`, `src/crm/ajout-radar.test.ts`, test de route dans le fichier qui teste `/opportunites` (`src/crm/pipeline.test.ts`)

**Interfaces:**
- Consumes: aucune de la tâche 1.
- Produces: `creerAffairePourContact(db, instance, contactId, saisie, deps)` ; corps `POST …/contacts/:id/affaire` = `{ montant: number, modeFacturation?: 'spot' | 'recurrent' }` ; `EntreeRadar` et corps `radar/entrees` gagnent `montant` obligatoire.

- [ ] **Step 1: Write the failing tests** : `creerAffairePourContact` avec `{ montant: 4200, modeFacturation: 'recurrent' }` crée l'affaire à ce montant et ce mode (mettre à jour les appels existants du fichier de test avec un montant) ; `ajouterAuRadar` avec `montant: 1800` crée l'affaire à 1 800 ; route `POST /opportunites` sans `montant` → 400, avec `montant: 0` → 200 ; route `POST /contacts/:id/affaire` sans corps ou sans `montant` → 400 ; route `radar/entrees` sans `montant` → 400.
- [ ] **Step 2: Run** `npx vitest run src/crm/affaire-contact.test.ts src/crm/ajout-radar.test.ts src/crm/pipeline.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** les trois changements de signature et de schéma ; corriger les appels existants (`grep -rn "creerAffairePourContact\|ajouterAuRadar(" src`).
- [ ] **Step 4: Run** `npx vitest run src/crm src/api` et `npx tsc --noEmit` — Expected: PASS.
- [ ] **Step 5: Commit** message « Création d'affaire : montant obligatoire côté serveur ».

### Task 3: Web : champ pré-rempli, fenêtre Valider / Modifier

**Files:**
- Modify: `web/src/api.ts` (`fetchMontantPropose`, `creerAffaireContact(slug, contactId, saisie)`, `EntreeRadarInput.montant`)
- Create: `web/src/pages/montant.tsx` (`useMontantPropose` et `FenetreMontant`)
- Modify: `web/src/pages/Pipeline.tsx` (`NouvelleAffaire` : montant pré-rempli et obligatoire)
- Modify: `web/src/pages/Radar.tsx` (bouton « Créer l'affaire » ouvre `FenetreMontant`)
- Modify: `web/src/pages/radar/AjoutRadar.tsx` (champ « Montant estimé », pré-rempli, obligatoire)
- Test: `web/src/pages/montant.test.tsx`, `web/src/pages/Radar.test.tsx`, `web/src/pages/radar/AjoutRadar.test.tsx` (ou le fichier existant qui le teste), `web/src/pages/Pipeline.test.tsx` (existant)

**Interfaces:**
- Consumes: route de la tâche 1 et corps de la tâche 2.
- Produces: `fetchMontantPropose(slug: string, mode: 'spot' | 'recurrent'): Promise<number | null>` ; `useMontantPropose(slug: string, mode: 'spot' | 'recurrent'): { montant: string; setMontant: (v: string) => void }` (chaîne vide tant que rien n'est proposé ; la proposition ne remplace jamais une valeur que l'utilisateur a déjà tapée) ; `FenetreMontant({ slug, titre, onValider(saisie: { montant: number; modeFacturation: 'spot' | 'recurrent' }): Promise<void>, onClose })` : texte « Montant estimé », choix de facturation (Spot / Récurrent, spot par défaut), boutons « Valider » (désactivé tant que le montant est vide) et « Annuler ».

- [ ] **Step 1: Write the failing tests** : hook et fenêtre (proposition affichée dans le champ ; vide quand `null` et « Valider » désactivé ; modification puis « Valider » envoie la valeur tapée ; changer le mode redemande la proposition seulement si le champ n'a pas été touché) ; Radar : « Créer l'affaire » ouvre la fenêtre et « Valider » poste `{ montant, modeFacturation }` sur `…/contacts/<id>/affaire` ; AjoutRadar : champ pré-rempli, envoi bloqué sans montant, `montant` dans le corps ; Pipeline : « Créer » désactivé sans montant, le montant pré-rempli part dans `createOpportunite`.
- [ ] **Step 2: Run** `npx vitest run web/src/pages/montant.test.tsx web/src/pages/Radar.test.tsx web/src/pages/Pipeline.test.tsx` (+ le test de l'ajout au Radar) — Expected: FAIL.
- [ ] **Step 3: Implement** le hook, la fenêtre et les trois branchements ; le champ de `NouvelleAffaire` utilise le hook avec le mode choisi.
- [ ] **Step 4: Run** les mêmes tests puis `npx vitest run web` — Expected: PASS.
- [ ] **Step 5: Commit** message « Montant proposé : fenêtre Valider / Modifier et champs pré-remplis ».

### Task 4: Vérification et livraison

- [ ] **Step 1:** `npm ci` dans le worktree ; `npm run verify` — Expected: vert (les trois tests sans rapport qui expirent sous charge se relancent seuls).
- [ ] **Step 2:** `git fetch`, `git rebase origin/main`, `npm run verify`, push, PR (relire `git diff` : aucune donnée réelle), revue, CI verte, merge dans `main`.
- [ ] **Step 3:** après le merge : `ssh simatis-mini 'cd ~/simatis-os && git pull --ff-only && docker compose up -d --build'`, vérifier que le conteneur est sain ; supprimer le worktree et la branche.
- [ ] **Step 4:** mettre à jour dans `~/Second Cerveau` l'organigramme, la feuille de route, la structure et `log.md` (`git pull --rebase --autostash`, `git add` explicite, commit, push), puis la mémoire du chantier. Expliquer à Marc comment essayer.
