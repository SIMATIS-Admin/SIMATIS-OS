# Plan d'action, livraison 1 « Le socle » — plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ranger un plan d'action en base (format commun), le créer à la main, le relire et l'éditer dans un tableau, avec un plan d'exemple fictif.

**Architecture:** Nouveau dossier métier `src/plan-action/` sur le modèle de `src/atelier/` (schéma Drizzle avec RLS par instance, service, saisie zod, routes Fastify `/api/i/:slug/plans-action`). Les éléments du plan (phases, acteurs, chantiers, actions, responsabilités, jalons) sont des tables reliées, manipulées par un jeu générique de fonctions « élément ». Écran React `web/src/pages/PlanAction.tsx` (accueil + plan ouvert en tableau), entrée de menu activée par le module `plan-action`.

**Tech Stack:** TypeScript, Fastify 5, Drizzle ORM (PostgreSQL, RLS), zod, React, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-10-plan-action-design.md` (lot 1 du tableau « Livraisons proposées »).

## Global Constraints

- Node : la version de `.nvmrc` (24), aucune autre.
- Interface et messages en français ; code et identifiants en français, comme `src/atelier/`.
- Dépôt public : uniquement des données fictives (« Entreprise Fictive », « Dirigeant Fictif »…), aucun nom de client, montant ou contenu de méthode réel.
- Fichiers chauds (`src/db/metier-tables.ts`, `drizzle/meta/_journal.json`, `package.json`, `package-lock.json`) : vérifier `git worktree list` avant d'y toucher ; une seule session à la fois.
- Migration : générée par `npm run db:generate -- --name plan_action` ; si le numéro est déjà pris sur `origin/main` au moment du rebase, supprimer migration + snapshot, rebaser, régénérer.
- Aucune dépendance ajoutée.
- `git add` fichier par fichier, jamais `-A` ; relire `git diff --staged` avant chaque commit ; `npm run verify` vert avant chaque commit.
- Hors périmètre de ce lot : Gantt, références et versions, naissance par Claude, retards, Agenda, indicateurs, visibilité client, miroir (lots 2 à 7).

## Règles métier fixées pour ce lot (issues de la spec)

- Module `plan-action` activable sur toute instance. Plan `commercial` : instance de type `propre` uniquement, `entrepriseId` obligatoire (entreprise de l'instance). Plan `formel` : instance de type `mandat` uniquement, `entrepriseId` facultatif.
- Un seul niveau de sous-actions : une sous-action (`parentId` renseigné) ne peut pas avoir d'enfant.
- Rôles RACI : `R`, `A`, `C`, `I` ; une responsabilité peut avoir une période (`du`, `au`), toutes deux facultatives.
- Acteurs : camp `simatis` | `client` | `tiers` ; `profil` (`dirigeant` | `membre`) seulement pour le camp `client`.
- Statut d'une action : `a_venir` | `en_cours` | `faite` | `bloquee` | `abandonnee` (le retard n'est pas stocké).
- `notePrivee` (action) et `notePrivee` (plan) : champs privés, jamais envoyés au client (utile dès le lot 6, déjà nommés ainsi).

## Review Focus

1. Un plan ou un élément d'une autre instance (même avec son identifiant) : invisible, 404 — test RLS en tâche 3 et 4.
2. Une sous-action d'une sous-action : refusée avec un message clair — test en tâche 4.
3. Une fin avant le début (action, phase, responsabilité) : refusée — test en tâche 4.
4. Une responsabilité, une action ou un jalon qui pointe vers un élément d'un autre plan : refusé — test en tâche 4.
5. Supprimer un chantier qui contient des actions : refusé ; supprimer une action supprime ses sous-actions et responsabilités — test en tâche 4.

---

### Task 1: Schéma, migration et registre des tables

**Files:**
- Create: `src/plan-action/schema.ts`
- Create: `src/plan-action/schema.test.ts`
- Modify: `src/db/metier-tables.ts` (import + 7 tables dans `METIER_TABLES`)
- Create: `drizzle/0127_plan_action.sql` + snapshot (générés)

**Interfaces:**
- Produces (exports de `src/plan-action/schema.ts`) :
  - `plansAction` (`plans_action`) : `id`, `...metierColumns()`, `nature: 'commercial' | 'formel'`, `entrepriseId: uuid | null` (→ `entreprises.id`), `titre: text`, `sourceType: 'diagnostic' | 'atelier' | 'discussions' | 'autre'` (défaut `'autre'`), `sourceRef: text | null`, `demarrage: date (mode 'string') | null`, `demarrageConfirme: boolean` (défaut `false`), `statut: 'brouillon' | 'valide' | 'actif' | 'clos'` (défaut `'brouillon'`), `notePrivee: text | null`.
  - `planPhases` : `id`, `...metierColumns()`, `planId` (→ `plans_action.id`, `onDelete: 'cascade'`), `libelle`, `debut: date`, `fin: date`, `ordre: integer` (défaut 0).
  - `planActeurs` : `id`, `...metierColumns()`, `planId` (cascade), `camp: 'simatis' | 'client' | 'tiers'`, `contactId: uuid | null` (→ `contacts.id`), `libelle: text`, `domaine: text | null`, `profil: 'dirigeant' | 'membre' | null`.
  - `planChantiers` : `id`, `...metierColumns()`, `planId` (cascade), `numero: integer`, `titre`, `priorite: text | null`, `couleur: text | null`, `ordre: integer`.
  - `planActions` : `id`, `...metierColumns()`, `planId` (cascade), `chantierId` (→ `plan_chantiers.id`), `parentId: uuid | null` (→ `plan_actions.id`, cascade), `ref: text`, `titre`, `livrable: text | null`, `debut: date | null`, `fin: date | null`, `continue: boolean` (défaut `false`), `statut` (énum ci-dessus, défaut `'a_venir'`), `avancement: integer | null`, `notePrivee: text | null`, `ordre: integer`.
  - `planResponsabilites` : `id`, `...metierColumns()`, `actionId` (cascade), `acteurId` (→ `plan_acteurs.id`, cascade), `role: 'R' | 'A' | 'C' | 'I'`, `du: date | null`, `au: date | null`.
  - `planJalons` : `id`, `...metierColumns()`, `planId` (cascade), `date: date`, `libelle`, `type: 'jalon' | 'revue' | 'bilan' | 'decision'` (défaut `'jalon'`), `actionId: uuid | null` (→ `plan_actions.id`, `onDelete: 'set null'`), `description: text | null`.
  - Chaque table : index `<table>_instance_idx` sur `instance_id` et `instanceIsolation('<table>')` ; index sur `plan_id` (ou `action_id`).
  - Types inférés : `PlanAction`, `PlanPhase`, `PlanActeur`, `PlanChantier`, `PlanActionLigne` (pour `planActions`), `PlanResponsabilite`, `PlanJalon`.

- [ ] **Step 1: Écrire le test d'isolation**

`src/plan-action/schema.test.ts`, sur le modèle de `src/atelier/service.test.ts` (`setupTestApp`, `createInstance`) :
`it('une ligne de plans_action d’une instance est invisible depuis une autre (RLS)')` — insère un plan pour l'instance A avec `t.owner.db`, puis lit `plans_action` dans `withInstance(t.app.db, B.id, …)` : `expect(lignes).toHaveLength(0)` ; dans A : `toHaveLength(1)`.
`it('supprimer un plan supprime ses chantiers, actions et responsabilités')` — insère plan, chantier, action, acteur, responsabilité ; `delete` du plan ; les quatre tables sont vides.

- [ ] **Step 2: Lancer le test, constater l'échec**

Run: `npx vitest run src/plan-action/schema.test.ts`
Expected: FAIL (module `./schema.js` introuvable).

- [ ] **Step 3: Écrire `src/plan-action/schema.ts`, l'ajouter à `METIER_TABLES`, générer la migration**

Run: `npm run db:generate -- --name plan_action`
Expected: un fichier `drizzle/0127_plan_action.sql` (ou le numéro suivant libre) avec les 7 `CREATE TABLE`, les politiques RLS et les clés étrangères.

- [ ] **Step 4: Lancer les tests, constater le succès**

Run: `npx vitest run src/plan-action/schema.test.ts src/db/migrations-check.test.ts`
Expected: PASS (le contrôle des migrations accepte le nouveau numéro).

- [ ] **Step 5: Commit**

```bash
git add src/plan-action/schema.ts src/plan-action/schema.test.ts src/db/metier-tables.ts drizzle/0127_plan_action.sql drizzle/meta/0127_snapshot.json drizzle/meta/_journal.json
git commit -m "Plan d'action : tables du format commun"
```

---

### Task 2: Références automatiques des actions

**Files:**
- Create: `src/plan-action/refs.ts`
- Test: `src/plan-action/refs.test.ts`

**Interfaces:**
- Produces: `refSuivante(base: string, existantes: string[]): string` — `base` est le numéro du chantier (`'2'`) pour une action, ou la réf. du parent (`'2.3'`) pour une sous-action ; renvoie `base + '.' + (plus grand suffixe entier direct existant + 1)`.

- [ ] **Step 1: Écrire les tests**

```ts
expect(refSuivante('2', [])).toBe('2.1');
expect(refSuivante('2', ['2.1', '2.2', '2.10'])).toBe('2.11');
expect(refSuivante('2', ['2.1', '2.1.1', '3.4'])).toBe('2.2'); // ignore sous-actions et autres chantiers
expect(refSuivante('2.3', ['2.3.1'])).toBe('2.3.2');
expect(refSuivante('2', ['2.a', '2.1'])).toBe('2.2'); // une réf. saisie à la main non numérique est ignorée
```

- [ ] **Step 2: Lancer, constater l'échec** — Run: `npx vitest run src/plan-action/refs.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implémenter `refSuivante`** dans `src/plan-action/refs.ts`.
- [ ] **Step 4: Lancer, constater le succès** — même commande — Expected: PASS.
- [ ] **Step 5: Commit** — `git add src/plan-action/refs.ts src/plan-action/refs.test.ts` puis `git commit -m "Plan d'action : références automatiques"`.

---

### Task 3: Service des plans (créer, lister, lire, modifier, supprimer)

**Files:**
- Create: `src/plan-action/saisie.ts` (schémas zod)
- Create: `src/plan-action/service.ts`
- Test: `src/plan-action/service.test.ts`

**Interfaces:**
- Consumes: tables et types de la tâche 1.
- Produces (`src/plan-action/service.ts`) :
  - `planActionActif(instance: Instance): boolean` — `(instance.config.modules ?? []).includes('plan-action')`.
  - Erreurs : `PlanIndisponible`, `PlanIntrouvable` (message « Plan d'action introuvable dans cet espace »), `EntrepriseIntrouvable`, `PlanInvalide` (message lisible par Marc).
  - `type PlanListe = Omit<PlanAction, 'notePrivee'> & { entrepriseNom: string | null; nbChantiers: number; nbActions: number }`
  - `type PlanComplet = { plan: PlanAction; phases: PlanPhase[]; acteurs: PlanActeur[]; chantiers: PlanChantier[]; actions: PlanActionLigne[]; responsabilites: PlanResponsabilite[]; jalons: PlanJalon[] }` (listes triées par `ordre` puis `createdAt` ; jalons par `date`).
  - `listPlans(db: Executor, instance: Instance): Promise<PlanListe[]>` (tri `updatedAt` décroissant)
  - `createPlan(db, instance, input: CreationPlan): Promise<PlanAction>`
  - `getPlanComplet(db, instance, id: string): Promise<PlanComplet>`
  - `updatePlan(db, instance, id, patch: PatchPlan): Promise<PlanAction>` (met `updatedAt` à jour)
  - `deletePlan(db, instance, id): Promise<void>`
  - `toucherPlan(tx: Tx, planId: string): Promise<void>` — met `updatedAt` du plan à maintenant (utilisé par la tâche 4).
- Produces (`src/plan-action/saisie.ts`) : `creationPlanSchema` (`titre` 1–200, `nature`, `entrepriseId?`, `sourceType?`, `sourceRef?` ≤ 500, `demarrage?` `YYYY-MM-DD`), `patchPlanSchema` (mêmes champs sauf `nature` et `entrepriseId`, tous facultatifs, + `demarrageConfirme`, `statut`, `notePrivee` ≤ 10 000) ; types `CreationPlan`, `PatchPlan`.

- [ ] **Step 1: Écrire les tests** (modèle : `src/atelier/service.test.ts` ; instances `propre` avec module, `propre` sans module, `mandat` avec module, `propre` d'une autre « entreprise »)

- `refuse une instance sans le module plan-action` → `rejects.toBeInstanceOf(PlanIndisponible)`.
- `crée un plan commercial rattaché à une entreprise de l'instance propre` → `nature: 'commercial'`, `statut: 'brouillon'`, `entrepriseId` égal.
- `refuse un plan commercial sans entreprise, ou avec l'entreprise d'une autre instance` → `PlanInvalide` puis `EntrepriseIntrouvable`.
- `refuse un plan commercial dans un mandat et un plan formel dans l'instance propre` → `PlanInvalide`.
- `crée un plan formel dans un mandat sans entreprise`.
- `getPlanComplet renvoie le plan et des listes vides` → `{ phases: [], acteurs: [], chantiers: [], actions: [], responsabilites: [], jalons: [] }`.
- `un plan d'une autre instance est introuvable` (lecture, modification, suppression) → `PlanIntrouvable`.
- `listPlans ne renvoie pas la note privée` → `expect(l[0]).not.toHaveProperty('notePrivee')`.

- [ ] **Step 2: Lancer, constater l'échec** — Run: `npx vitest run src/plan-action/service.test.ts` — Expected: FAIL.
- [ ] **Step 3: Écrire `saisie.ts` et `service.ts`** — chaque fonction passe par `withInstance(db, instance.id, …)` et filtre aussi `instanceId = instance.id` (comme `src/atelier/service.ts`) ; `deletePlan` repose sur les cascades de la tâche 1.
- [ ] **Step 4: Lancer, constater le succès** — même commande — Expected: PASS.
- [ ] **Step 5: Commit** — `git add src/plan-action/saisie.ts src/plan-action/service.ts src/plan-action/service.test.ts` puis `git commit -m "Plan d'action : service des plans"`.

---

### Task 4: Service des éléments du plan

**Files:**
- Modify: `src/plan-action/saisie.ts` (schémas par genre)
- Create: `src/plan-action/elements.ts`
- Test: `src/plan-action/elements.test.ts`

**Interfaces:**
- Consumes: `getPlanComplet`, `toucherPlan`, erreurs (tâche 3) ; `refSuivante` (tâche 2).
- Produces:
  - `type GenreElement = 'phases' | 'acteurs' | 'chantiers' | 'actions' | 'responsabilites' | 'jalons'` et `GENRES: readonly GenreElement[]` (dans `saisie.ts`).
  - `schemasElement: Record<GenreElement, { creation: z.ZodType; patch: z.ZodType }>` (dans `saisie.ts`). Champs saisissables = colonnes de la tâche 1 sans `id`, `planId`, colonnes métier ; dates `YYYY-MM-DD` ; textes ≤ 500 sauf `notePrivee`, `description` ≤ 10 000 ; `avancement` entier 0–100 ; `ref` facultative à la création.
  - `ajouterElement(db, instance, planId: string, genre: GenreElement, valeurs: unknown): Promise<{ id: string }>`
  - `modifierElement(db, instance, planId, genre, elementId: string, patch: unknown): Promise<{ id: string }>`
  - `supprimerElement(db, instance, planId, genre, elementId): Promise<void>`
  - `ElementIntrouvable` (404) ; refus de règle = `PlanInvalide` (400) de la tâche 3.
- Règles (toutes vérifiées dans la même transaction) :
  - le plan existe dans l'instance, sinon `PlanIntrouvable` ;
  - `chantierId`, `parentId`, `actionId`, `acteurId` appartiennent au même plan, sinon `PlanInvalide` ;
  - `parentId` d'une action désigne une action sans parent, sinon `PlanInvalide` « Une sous-action ne peut pas avoir de sous-action » ; une sous-action prend le `chantierId` de son parent ;
  - `ref` absente : `refSuivante(String(chantier.numero) ou parent.ref, refs des actions du plan)` ;
  - `numero` absent d'un nouveau chantier : plus grand numéro du plan + 1 ;
  - fin avant début (`debut`/`fin` des actions et phases, `du`/`au` des responsabilités) : `PlanInvalide` « La fin précède le début » — vérifié aussi sur la valeur fusionnée en modification ;
  - `contactId` d'un acteur : contact de l'instance, sinon `PlanInvalide` ; `profil` renseigné hors camp `client` : `PlanInvalide` ;
  - supprimer un chantier qui a des actions : `PlanInvalide` « Le chantier contient des actions » ; supprimer une action : cascade (sous-actions, responsabilités ; jalons liés gardés, `actionId` à `null`) ;
  - chaque écriture appelle `toucherPlan`.

- [ ] **Step 1: Écrire les tests** (un plan formel fictif dans un mandat ; chaque test nommé comme la règle)

- `ajoute un chantier numéroté 1 puis 2` ; `ajoute une action réf. 1.1 puis 1.2 dans le chantier 1` ; `ajoute une sous-action 1.1.1 qui prend le chantier de son parent`.
- `refuse une sous-action de sous-action` → message « Une sous-action ne peut pas avoir de sous-action ».
- `refuse une fin avant le début` (création d'action, modification d'une phase qui ne change que `fin`, responsabilité `du`/`au`).
- `refuse un chantier, un parent, un acteur ou une action d'un autre plan`.
- `refuse un profil pour un acteur SIMATIS` ; `refuse le contact d'une autre instance`.
- `refuse de supprimer un chantier non vide` ; `supprimer une action supprime sous-actions et responsabilités et garde le jalon lié sans action`.
- `un élément d'un plan d'une autre instance est introuvable` → `PlanIntrouvable`.
- `une modification met à jour updatedAt du plan`.

- [ ] **Step 2: Lancer, constater l'échec** — Run: `npx vitest run src/plan-action/elements.test.ts` — Expected: FAIL.
- [ ] **Step 3: Écrire `elements.ts` et compléter `saisie.ts`** — une table de correspondance `genre → table Drizzle` ; validation zod du genre puis règles ci-dessus.
- [ ] **Step 4: Lancer, constater le succès** — même commande — Expected: PASS.
- [ ] **Step 5: Commit** — `git add src/plan-action/saisie.ts src/plan-action/elements.ts src/plan-action/elements.test.ts` puis `git commit -m "Plan d'action : éléments du plan et leurs règles"`.

---

### Task 5: Routes HTTP

**Files:**
- Create: `src/plan-action/routes.ts`
- Test: `src/plan-action/routes.test.ts`
- Modify: `src/app.ts` (import + `registerPlanActionRoutes(app, { db })` à côté de `registerAtelierRoutes`)

**Interfaces:**
- Consumes: service des tâches 3 et 4.
- Produces: `registerPlanActionRoutes(app: FastifyInstance, deps: { db: Database }): void`, routes :
  - `GET /api/i/:slug/plans-action` → `PlanListe[]`
  - `POST /api/i/:slug/plans-action` → `PlanAction` (201 non requis : 200 comme l'atelier)
  - `GET|PATCH|DELETE /api/i/:slug/plans-action/:id` → `PlanComplet` | `PlanAction` | `{ ok: true }`
  - `POST /api/i/:slug/plans-action/:id/:genre` → `{ id }`
  - `PATCH|DELETE /api/i/:slug/plans-action/:id/:genre/:elementId` → `{ id }` | `{ ok: true }`
  - Codes : instance inconnue 404 ; `PlanIndisponible` 403 ; `PlanIntrouvable`/`ElementIntrouvable` 404 ; `PlanInvalide`/`EntrepriseIntrouvable`/zod 400 ; `:id` ou `:elementId` non UUID 404 ; `:genre` inconnu 404.

- [ ] **Step 1: Écrire les tests** (modèle : `src/atelier/routes.test.ts`, `Fastify().inject`)
  - `GET renvoie 403 sans le module` ; `POST crée un plan formel puis GET le liste` ; `POST d'une action avec une fin avant le début renvoie 400 et le message` ; `GET d'un identifiant non UUID renvoie 404` ; `POST sur un genre inconnu renvoie 404` ; `DELETE du plan renvoie ok et le plan disparaît`.
- [ ] **Step 2: Lancer, constater l'échec** — Run: `npx vitest run src/plan-action/routes.test.ts` — Expected: FAIL.
- [ ] **Step 3: Écrire `routes.ts`** (helper `surInstance` repris de `src/atelier/routes.ts`) **et l'enregistrer dans `src/app.ts`**.
- [ ] **Step 4: Lancer, constater le succès** — Run: `npx vitest run src/plan-action` — Expected: PASS.
- [ ] **Step 5: Commit** — `git add src/plan-action/routes.ts src/plan-action/routes.test.ts src/app.ts` puis `git commit -m "Plan d'action : routes"`.

---

### Task 6: Plan d'exemple fictif

**Files:**
- Create: `src/plan-action/exemple.ts`
- Test: `src/plan-action/exemple.test.ts`
- Modify: `src/plan-action/routes.ts` (`POST /api/i/:slug/plans-action/exemple`, déclarée avant `:id`)

**Interfaces:**
- Consumes: `createPlan`, `ajouterElement` (tâches 3 et 4).
- Produces: `creerPlanExemple(db: Executor, instance: Instance, aujourdhui?: Date): Promise<PlanAction>` — passe uniquement par `createPlan` et `ajouterElement` (les règles s'appliquent donc à l'exemple). Contenu fixé, dates calculées à partir du lundi de la semaine en cours :
  - titre « Plan d'action — exemple fictif » ; dans un mandat : `formel` ; dans l'instance propre : `commercial` rattaché à une entreprise créée « Entreprise Fictive (exemple) » ; `demarrage` = ce lundi, `demarrageConfirme: false` ;
  - 2 phases (« Semestre 1 : installer », « Semestre 2 : amplifier », 6 mois chacune) ;
  - 4 acteurs : « Consultant SIMATIS » (`simatis`), « Dirigeant Fictif » (`client`, `dirigeant`), « Responsable Fictif des ventes » (`client`, `membre`, domaine « Ventes »), « Prestataire fictif » (`tiers`) ;
  - 3 chantiers (« L'outil », « Les chiffres », « La méthode ») avec 3 actions chacun, dont une `continue` (« Point hebdomadaire »), une `faite`, une `en_cours`, et 2 sous-actions sous la première action du chantier 3 ;
  - pour chaque action, un `R` ; sur une action, un passage de relais : `R` consultant du mois 1 au mois 2, puis `R` responsable des ventes à partir du mois 3, `A` consultant sans période ;
  - 3 jalons : revue au mois 3 (`revue`), bilan au mois 6 (`bilan`), décision au mois 6 (`decision`).

- [ ] **Step 1: Écrire les tests**
  - `crée un plan formel complet dans un mandat` → `getPlanComplet` : `chantiers` 3, `actions` 11, `acteurs` 4, `jalons` 3, `phases` 2.
  - `crée un plan commercial et son entreprise fictive dans l'instance propre`.
  - `aucune valeur n'évoque un client réel` → `JSON.stringify(complet)` ne contient que des libellés listés ci-dessus (vérifier la présence de « Fictif » dans chaque acteur client).
  - route : `POST …/plans-action/exemple renvoie le plan`.
- [ ] **Step 2: Lancer, constater l'échec** — Run: `npx vitest run src/plan-action/exemple.test.ts` — Expected: FAIL.
- [ ] **Step 3: Écrire `exemple.ts` et la route.**
- [ ] **Step 4: Lancer, constater le succès** — Run: `npx vitest run src/plan-action` — Expected: PASS.
- [ ] **Step 5: Commit** — `git add src/plan-action/exemple.ts src/plan-action/exemple.test.ts src/plan-action/routes.ts` puis `git commit -m "Plan d'action : plan d'exemple fictif"`.

---

### Task 7: Écran d'accueil et entrée de menu

**Files:**
- Modify: `web/src/api.ts` (types et appels)
- Create: `web/src/pages/PlanAction.tsx`
- Test: `web/src/pages/PlanAction.test.tsx`
- Modify: `web/src/nav.ts` (entrée + `BUILT`), `web/src/nav.test.ts` si la liste y est vérifiée, `web/src/App.tsx` (import paresseux + `case 'plan-action'`, titre comme `atelier`)

**Interfaces:**
- Produces (`web/src/api.ts`) : types `PlanListe`, `PlanComplet` (miroirs des types serveur, dates en `string`), `GenreElement` ; fonctions `fetchPlans(slug)`, `fetchPlan(slug, id)`, `creerPlan(slug, input)`, `creerPlanExemple(slug)`, `modifierPlan(slug, id, patch)`, `supprimerPlan(slug, id)`, `ajouterElementPlan(slug, id, genre, valeurs)`, `modifierElementPlan(slug, id, genre, elementId, patch)`, `supprimerElementPlan(slug, id, genre, elementId)` — via `getJson`/`sendJson` et `inst(slug, 'plans-action…')`.
- Produces (`web/src/pages/PlanAction.tsx`) : `PlanAction({ slug, ouvrir, onTitre }: { slug: string; ouvrir?: string; onTitre: (t: string | null) => void })`, qui affiche l'accueil ou `PlanVue` (tâche 8, importé de `./plan-action/PlanVue.js`).
- Menu : `{ ...item('plan-action', "Plan d'action", 'list', 'plan-action'), beta: true }` dans « Piloter l'activité », juste après « Atelier stratégique » ; `'plan-action'` ajouté à `BUILT`.
- Accueil : en-tête « Plan d'action » + pastille Bêta, boutons « + Nouveau plan » et « Créer un exemple » ; une ligne par plan : titre, « Plan commercial » / « Plan formel », entreprise, nombre de chantiers et d'actions, statut (« Brouillon », « Validé », « Actif », « Clos »), date de modification, « Ouvrir », suppression avec confirmation (« Supprimer ce plan et tout son contenu ? »). État vide : « Aucun plan d'action pour l'instant. » La modale « Nouveau plan » demande le titre, et l'entreprise seulement dans l'instance propre (liste `fetchEntreprises`) ; la nature se déduit du type d'instance.

- [ ] **Step 1: Écrire les tests** (modèle : `web/src/pages/Atelier.test.tsx`, `vi.mock('../api.js')`, `PlanVue` simulé)
  - `affiche « Aucun plan d'action pour l'instant. » sans plan` ; `liste un plan avec sa nature et son statut` ; `« Créer un exemple » appelle creerPlanExemple puis ouvre le plan` ; `« Nouveau plan » crée un plan avec le titre saisi` ; `la suppression demande confirmation`.
- [ ] **Step 2: Lancer, constater l'échec** — Run: `npx vitest run web/src/pages/PlanAction.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Écrire `api.ts`, `PlanAction.tsx`, l'entrée de menu et le `case` d'`App.tsx`.**
- [ ] **Step 4: Lancer, constater le succès** — Run: `npx vitest run web/src/pages/PlanAction.test.tsx web/src/nav.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** — fichiers listés ci-dessus, `git commit -m "Plan d'action : accueil et menu"`.

---

### Task 8: Plan ouvert, tableau éditable

**Files:**
- Create: `web/src/pages/plan-action/PlanVue.tsx`, `web/src/pages/plan-action/TableauActions.tsx`, `web/src/pages/plan-action/Responsables.tsx`, `web/src/pages/plan-action/Acteurs.tsx`, `web/src/pages/plan-action/PhasesJalons.tsx`
- Create: `web/src/pages/plan-action/libelles.ts` (libellés des statuts, rôles, camps, natures)
- Test: `web/src/pages/plan-action/PlanVue.test.tsx`, `web/src/pages/plan-action/TableauActions.test.tsx`
- Modify: `web/src/interface.css` ou un nouveau `web/src/plan-action.css` importé par `PlanVue` (styles de la charte existante uniquement)

**Interfaces:**
- Consumes: fonctions et types `api.ts` (tâche 7).
- Produces: `PlanVue({ slug, id, onRetour, onTitre })`.
- Comportement :
  - en-tête : titre éditable, nature, entreprise, démarrage (date + case « confirmé »), statut (liste), bouton « ← Plans d'action » ; `onTitre(plan.titre)` ;
  - bloc **Acteurs** : tableau (libellé, camp, profil si client, domaine, contact lié facultatif), ajout, suppression ;
  - bloc **Phases** et **Jalons** : listes éditables (libellé, dates, type de jalon, action liée) ;
  - bloc **Actions** par chantier : ligne de chantier (numéro, titre, priorité éditables ; « + Action »), puis une ligne par action — réf., action, responsables, début, fin, « continue », livrable, statut — et ses sous-actions indentées sous elle (« + Sous-action » sur une action sans parent seulement) ; « + Chantier » en bas ;
  - **Responsables** : cellule qui affiche les rôles en abrégé (« R : Consultant SIMATIS · A : Dirigeant Fictif ») ; un clic ouvre un petit panneau : une ligne par responsabilité (acteur, rôle, du, au), ajout, suppression ;
  - édition en ligne : un champ est envoyé (`modifierElementPlan`) quand il perd le focus et que sa valeur a changé ; en cas de refus (400), la valeur précédente revient et le message du serveur s'affiche au-dessus du tableau ; après chaque ajout ou suppression, le plan est relu (`fetchPlan`) ;
  - la note privée (plan, action) est éditable et marquée « Privé — jamais partagé avec le client ».

- [ ] **Step 1: Écrire les tests**
  - `PlanVue affiche chantiers, actions et sous-actions dans l'ordre, sous-actions indentées` (classe ou attribut de niveau vérifiable).
  - `TableauActions : modifier le titre d'une action puis quitter le champ appelle modifierElementPlan(slug, planId, 'actions', actionId, { titre })`.
  - `TableauActions : un refus du serveur remet l'ancienne valeur et affiche le message` (mock rejetant une `ApiError` « La fin précède le début »).
  - `« + Sous-action » n'est pas proposé sur une sous-action`.
  - `la cellule Responsables affiche « R : Consultant SIMATIS »`.
- [ ] **Step 2: Lancer, constater l'échec** — Run: `npx vitest run web/src/pages/plan-action` — Expected: FAIL.
- [ ] **Step 3: Écrire les composants** dans le style de l'atelier (`web/src/pages/atelier/`) et de la charte (`styles.css`, `interface.css`, icônes de `web/src/icons.tsx`, aucun emoji).
- [ ] **Step 4: Lancer, constater le succès** — même commande — Expected: PASS.
- [ ] **Step 5: Commit** — fichiers listés ci-dessus, `git commit -m "Plan d'action : plan ouvert et tableau éditable"`.

---

### Task 9: Vérification complète, navigateur, livraison

**Files:** aucun nouveau (corrections éventuelles seulement).

- [ ] **Step 1: Vérification complète** — Run: `npm run verify` — Expected: format, lint, types, tests et build verts.
- [ ] **Step 2: Essai dans le navigateur** — démarrer l'OS de développement du worktree (serveur de dev suivi par l'outil, base locale de test), activer le module `plan-action` sur une instance de type `mandat` de test (`npm run admin -- instance:module --slug <slug> --module plan-action --on`), créer l'exemple, modifier une action, ajouter une sous-action et une responsabilité, provoquer le refus « La fin précède le début », supprimer une action. Capture d'écran du plan ouvert.
- [ ] **Step 3: Rebase et PR** — `git fetch && git rebase origin/main` ; renuméroter la migration si besoin (contrainte globale) ; `npm run verify` ; PR vers `main` avec la spec et ce plan, relecture de code, CI verte, merge.
- [ ] **Step 4: Après merge** — reconstruire sur `simatis-mini` (`ssh simatis-mini 'cd ~/simatis-os && git pull --ff-only && docker compose up -d --build'`), vérifier que la migration est appliquée (table `plans_action` présente) ; mettre à jour le second cerveau (organigramme : « Plan d'action » `à essayer` ; feuille de route ; journal de structure ; `log.md`) ; expliquer à Marc, pas à pas, comment essayer le module.
