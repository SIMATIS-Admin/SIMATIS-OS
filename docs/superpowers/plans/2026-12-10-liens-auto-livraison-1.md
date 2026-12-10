# Liens automatiques (livraison 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Une affaire créée sur une entreprise reprend le contact de cette entreprise ; une tâche créée sur une fiche se rattache seule aux deux autres (contact, entreprise, affaire) ; l'affaire d'une tâche se retire ou se change à la main.

**Architecture:** Un nouveau module `src/crm/liens-auto.ts` calcule les liens manquants (fonctions lisant la base, sans écriture). `createOpportunite` et `createTache` les appellent avant d'écrire, donc avant l'envoi éventuel à HubSpot. `updateTache` accepte en plus `opportuniteId` ; l'éditeur de tâche du web expose ce lien à la modification.

**Tech Stack:** TypeScript, Drizzle, Fastify, Vitest (base Postgres de test via `setupTestApp`), React.

**Spec:** `docs/superpowers/specs/2026-12-10-liens-auto-prenom-nom-design.md` (livraison 1). Livraisons 2 et 3 : plans à part.

## Global Constraints

- Aucune migration, aucun changement du format d'échange `crm/1`.
- Un lien déjà fourni n'est jamais remplacé ; seuls les liens vides (`null` ou absents) sont complétés.
- Complétion à la **création** seulement : les tâches et affaires existantes ne sont pas modifiées.
- Un lien retiré à la main après coup n'est jamais recréé (`updateTache` pose déjà `lienChoisi`).
- Écritures vers HubSpot : dry-run par défaut, double verrou inchangé (les liens complétés partent dans le même appel `createInCrm`).
- Tests et exemples avec données fictives uniquement (dépôt public).
- Travail dans le worktree `~/Simatis-OS-worktrees/liens-auto-prenom-nom` (branche `feature/liens-auto-prenom-nom`) ; `git branch --show-current` dans chaque commande de commit.

## Review Focus

- Entreprise sans aucun contact : l'affaire se crée quand même, sans contact (pas d'erreur).
- Contact sans entreprise : la tâche se crée, entreprise et affaire restent vides.
- Affaire déjà gagnée ou perdue : jamais choisie comme affaire par défaut.
- Contacts ou affaires d'une autre instance : jamais retenus (cloisonnement).
- Lien retiré à la main (`opportuniteId: null`) puis nouvelle modification de la tâche : le lien reste retiré.

---

### Task 1: Module `liens-auto.ts`

**Files:**
- Create: `src/crm/liens-auto.ts`
- Test: `src/crm/liens-auto.test.ts`

**Interfaces:**
- Produces:
  - `contactParDefaut(tx: Tx, entrepriseId: string): Promise<string | null>` : id du contact de l'entreprise (lié par `contacts.entrepriseId` ou par `contactEntreprises`) dont l'échange le plus récent est le plus récent, l'échange étant le plus grand de `activites.at` (par `contactId`) et de `contactEchangesMail.dernierEnvoi` / `dernierRecu` ; à égalité ou sans échange, le contact créé le plus récemment ; `null` sans contact.
  - `affaireOuverte(tx: Tx, liens: { contactId?: string | null; entrepriseId?: string | null }): Promise<string | null>` : affaire non close (`clos is null`) la plus récemment créée liée au contact (`opportunites.contactId` ou `affaireContacts`) ; à défaut, la plus récente de l'entreprise (`opportunites.entrepriseId` ou `affaireEntreprises`) ; `null` sinon.
  - `type LiensTache = { contactId: string | null; entrepriseId: string | null; opportuniteId: string | null }`
  - `completerLiensTache(tx: Tx, liens: Partial<LiensTache>): Promise<LiensTache>` : règles du tableau ci-dessous.

| Fournis | Complétés |
| --- | --- |
| contact | entreprise = `contacts.entrepriseId` ; affaire = `affaireOuverte({contactId, entrepriseId})` |
| contact + entreprise | affaire = `affaireOuverte({contactId, entrepriseId})` |
| affaire | contact = `opportunites.contactId` ; entreprise = `opportunites.entrepriseId` |
| entreprise | affaire = `affaireOuverte({entrepriseId})` ; le contact reste vide |
| plusieurs | seuls les vides sont complétés, jamais de remplacement |
| aucun | tout reste `null` |

Tout se lit sous `currentInstance` (les tables sont filtrées par instance comme dans `src/crm/liens.ts`).

- [ ] **Step 1: Write the failing tests** dans `src/crm/liens-auto.test.ts` (même montage que `src/crm/affaire-contact.test.ts` : `setupTestApp`, deux instances `inst` et `autre`, données insérées avec `t.owner.db`, appels dans `withInstance(t.app.db, inst.id, tx => …)`). Cas, avec ces assertions :
  - `contactParDefaut` : « prend le contact échangé le plus récemment » (deux contacts, une `activites` plus récente sur B → B) ; « compte le dernier mail » (`contactEchangesMail.dernierRecu` de A plus récent que l'activité de B → A) ; « à défaut d'échange, le plus récemment créé » ; « renvoie null sans contact » ; « ignore les contacts d'une autre instance ».
  - `affaireOuverte` : préfère l'affaire du contact à celle de l'entreprise ; ignore une affaire `clos: 'gagne'` ; prend la plus récente parmi plusieurs ouvertes ; renvoie `null` sans affaire.
  - `completerLiensTache` : une assertion `toEqual` par ligne du tableau ci-dessus, plus « ne remplace pas un lien fourni » (contact A + affaire de B → inchangé).
- [ ] **Step 2: Run** `npx vitest run src/crm/liens-auto.test.ts` — Expected: FAIL (module absent).
- [ ] **Step 3: Implement** les trois fonctions dans `src/crm/liens-auto.ts`. Approche : requêtes Drizzle simples ; l'« échange le plus récent » d'un contact se calcule par sous-requêtes `max`, puis `greatest(...)` côté SQL, `nulls last`, départage par `contacts.createdAt desc`.
- [ ] **Step 4: Run** le même test — Expected: PASS.
- [ ] **Step 5: Commit** `git add src/crm/liens-auto.ts src/crm/liens-auto.test.ts` ; message « Liens automatiques : calcul des liens manquants ».

### Task 2: Affaire créée sur une entreprise → contact par défaut

**Files:**
- Modify: `src/crm/pipeline.ts` (`createOpportunite`, vers la ligne 450)
- Test: `src/crm/liens-auto.test.ts` (nouveau `describe('createOpportunite')`)

**Interfaces:**
- Consumes: `contactParDefaut` (Task 1).
- Produces: aucune signature ne change ; `createOpportunite` renvoie la même ligne, avec `contactId` complété.

- [ ] **Step 1: Write the failing tests** : « relie le contact de l'entreprise quand aucun n'est précisé » (appel `createOpportunite(t.app.db, inst, { titre, etape: ETAPES_NATIVES[0]!.id, entrepriseId }, deps)` ; `row.contactId` = contact attendu, et une ligne `affaireContacts` principale existe pour lui) ; « garde le contact précisé » (contact B fourni alors que A est plus récent → B) ; « crée l'affaire sans contact si l'entreprise n'en a pas » (`contactId` `null`, pas d'erreur) ; « aucun contact d'une autre instance ».
- [ ] **Step 2: Run** `npx vitest run src/crm/liens-auto.test.ts -t createOpportunite` — Expected: FAIL.
- [ ] **Step 3: Modify `createOpportunite`** : après la vérification des liens et avant `createInCrm`, si `input.contactId` est vide et `input.entrepriseId` fourni, remplacer `input` par une copie avec `contactId: await contactParDefaut(tx, input.entrepriseId)`. Le contact part ainsi dans l'appel HubSpot éventuel ; `assurerLiensPrincipaux` (déjà appelé) crée le lien.
- [ ] **Step 4: Run** `npx vitest run src/crm` — Expected: PASS (dont `pipeline.test.ts` et `affaire-contact.test.ts`, inchangés).
- [ ] **Step 5: Commit** `git add src/crm/pipeline.ts src/crm/liens-auto.test.ts` ; message « Affaire : contact de l'entreprise relié par défaut ».

### Task 3: Tâche créée → liens complétés ; affaire modifiable

**Files:**
- Modify: `src/crm/taches.ts` (`createTache` ligne ~224 ; `updateTache` ligne ~328 et son `lien`)
- Modify: `src/api/routes.ts` (`tachePatchSchema`, ligne ~503 : ajouter `opportuniteId: z.uuid().nullable().optional()`)
- Test: `src/crm/taches-liens.test.ts` (nouveau ; instance simple sans HubSpot, `deps = { secretsDir: '/nonexistent', realWrites: false }`, vérifications par `t.owner.pool.query('select contact_id, entreprise_id, opportunite_id, lien_choisi from taches where id = $1', …)`)

**Interfaces:**
- Consumes: `completerLiensTache`, `type LiensTache` (Task 1).
- Produces: `updateTache(db, instance, id, patch)` accepte `patch.opportuniteId?: string | null` (même sémantique que `contactId` : `null` retire, pose `lienChoisi`).

- [ ] **Step 1: Write the failing tests** : 
  - création avec `contactId` seul → entreprise du contact et affaire ouverte du contact posées ;
  - création avec `opportuniteId` seul → contact et entreprise de l'affaire ;
  - création sans lien → les trois restent `null` ;
  - contact sans entreprise → entreprise et affaire `null`, la tâche est créée ;
  - affaire du contact `clos: 'perdu'` → pas posée ;
  - `updateTache(…, { opportuniteId: null })` sur la tâche créée → `opportunite_id` `null`, `lien_choisi` vrai ; un second `updateTache(…, { titre: 'autre' })` ne remet pas l'affaire ;
  - `updateTache(…, { opportuniteId: autreAffaireDansAutreInstance })` → rejeté (`TacheInvalide`, cloisonnement via `verifierLiens`).
- [ ] **Step 2: Run** `npx vitest run src/crm/taches-liens.test.ts` — Expected: FAIL.
- [ ] **Step 3: Modify `createTache`** : après `verifierLiens(tx, input)`, calculer `const liens = await completerLiensTache(tx, input)` ; utiliser `liens` (et non `input`) dans l'appel `createInCrm` et dans l'`insert`. **Modify `updateTache`** : `patch.opportuniteId` entre dans `verifierLiens`, dans `lien` (donc `lienChoisi`), dans le `set` (`opportuniteId: patch.opportuniteId`) et dans les données HubSpot seulement s'il est non vide (comme les deux autres liens). **Modify `tachePatchSchema`** comme indiqué.
- [ ] **Step 4: Run** `npx vitest run src/crm/taches-liens.test.ts src/crm/taches.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `git add src/crm/taches.ts src/api/routes.ts src/crm/taches-liens.test.ts` ; message « Tâche : liens complétés à la création, affaire modifiable ».

### Task 4: Éditeur de tâche : l'affaire se change et se retire

**Files:**
- Modify: `web/src/pages/taches/Edition.tsx` (états ligne ~146, `submit` ligne ~190, champ ligne ~315)
- Test: `web/src/pages/Taches.test.tsx` (nouveau cas, mêmes simulations d'API que les cas voisins)

**Interfaces:**
- Consumes: `updateTache(slug, id, { opportuniteId })` (Task 3), `fetchOpportunitesRecherche` (déjà utilisé).

- [ ] **Step 1: Write the failing test** : ouvrir une tâche existante portant l'affaire « Affaire Arpin » (`tache.opportunite`, comme dans le fichier) ; le champ « Affaire » est pré-rempli ; le vider puis enregistrer envoie `opportuniteId: null` dans le `PATCH` ; sans changement de l'affaire, `opportuniteId` n'est pas envoyé.
- [ ] **Step 2: Run** `npx vitest run web/src/pages/Taches.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Modify** : `affaireInitiale = tache?.opportunite ?? null` (`{ id, nom: titre }`) comme valeur de départ de l'état `affaire` ; le composant `Lien` « Affaire » s'affiche aussi à la modification ; à la modification, `submit` ajoute `opportuniteId: affaire?.id ?? null` seulement si `affaire?.id !== affaireInitiale?.id`, comme pour les deux autres liens.
- [ ] **Step 4: Run** `npx vitest run web/src/pages/Taches.test.tsx` — Expected: PASS.
- [ ] **Step 5: Commit** `git add web/src/pages/taches/Edition.tsx web/src/pages/Taches.test.tsx` ; message « Éditeur de tâche : affaire modifiable ».

### Task 5: Vérification, livraison

**Files:** aucun nouveau (documentation du second cerveau hors dépôt).

- [ ] **Step 1:** dans le worktree, `npm ci` ; lier `.env` et `secrets/` du dossier principal (jamais copiés dans git) ; `npm run verify` — Expected: tout vert.
- [ ] **Step 2:** vérifier dans le navigateur (serveur de dev en tâche de fond suivie, arrêté ensuite) sur l'instance de démonstration : créer une affaire depuis une entreprise qui a un contact ; créer une tâche depuis un contact ; retirer l'affaire d'une tâche et enregistrer.
- [ ] **Step 3:** `git fetch`, `git rebase origin/main`, `npm run verify`, `git push -u origin feature/liens-auto-prenom-nom`, ouvrir la PR (aucune donnée réelle dans le diff : relire `git diff --staged` avant chaque commit), revue de code soi-même, CI verte, merge dans `main` (Marc n'a pas à relire).
- [ ] **Step 4:** après le merge, reconstruire sur le serveur : `ssh simatis-mini 'cd ~/simatis-os && git pull --ff-only && docker compose up -d --build'` (vérifier avant que sources et image active n'ont pas changé pendant la construction) ; supprimer le worktree et la branche locale seulement si la livraison 2 ne s'y poursuit pas.
- [ ] **Step 5:** mettre à jour dans `~/Second Cerveau` les trois notes de la règle « Second cerveau à jour » (`organigramme`, `feuille-de-route`, `structure`), `log.md`, puis `git pull --rebase`, `git add` explicite, commit, `git push`. Expliquer à Marc, pas à pas, comment essayer.
