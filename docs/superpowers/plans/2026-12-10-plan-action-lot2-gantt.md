# Plan d'action — livraison 2 : le Gantt

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (exécution en ligne, dans cette session).

**Goal:** Voir et retravailler un plan d'action sur un Gantt interactif, décaler tout le plan en changeant son démarrage, lire la répartition RACI, exporter le Gantt en PDF A3 paysage.

**Architecture:** Un seul ajout serveur (décalage du démarrage). Tout le reste est côté web : un module de calcul pur (échelle, segments par responsable, retard, glisser), un composant SVG fait maison (pas de bibliothèque), une vue RACI, et un export par impression du navigateur (comme `web/src/pages/diagnostics/exportPdf.ts`). Le Gantt s'ajoute au plan ouvert sous forme d'onglets Tableau / Gantt / RACI.

**Tech Stack:** Fastify + Drizzle (décalage), React + SVG, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-10-plan-action-design.md` (sections « Le format commun », « Écrans », livraison 2). Livraison 1 : `docs/superpowers/plans/2026-12-10-plan-action-lot1-socle.md`.

## Global Constraints

- Dépôt public : données fictives seulement (tests, exemple, captures).
- Texte à l'écran en français, charte actuelle, sans emoji ni effet décoratif.
- Une action modifiée par le Gantt passe par `modifierElementPlan` : les règles du serveur (fin ≥ début…) s'appliquent, un refus restaure la barre et affiche le message.
- Aucune note privée dans le Gantt ni dans l'export.
- Le retard est calculé (fin passée et statut ni faite ni abandonnée), jamais stocké.
- Couleur d'une barre = camp du responsable (R) du moment ; sans R : neutre.
- Hors périmètre (livraisons suivantes) : référence en fantôme (3), jalon « manqué » (4), indicateurs (5).

## Review Focus

1. Décaler le démarrage : une action « faite » ou « abandonnée », ses responsabilités et les jalons qui lui sont liés ne bougent pas ; le reste bouge du même nombre de jours, dans une seule transaction.
2. Un plan sans démarrage ne peut pas être décalé (message clair) ; un décalage nul ne change rien.
3. Glisser une barre au-delà du début/de la fin : bornée (fin jamais avant début), jamais d'envoi si rien n'a changé.
4. Une action sans date n'a pas de barre mais reste visible et peut être placée d'un clic.
5. Responsabilité par période : la barre se découpe et change de couleur au passage de relais ; période qui dépasse l'action : rognée.

---

### Task 1: Décaler le démarrage (serveur)

**Files:**
- Create: `src/plan-action/decalage.ts`, `src/plan-action/decalage.test.ts`
- Modify: `src/plan-action/routes.ts`, `src/plan-action/routes.test.ts`

**Interfaces:**
- Produces: `decalerPlan(db: Executor, instance: Instance, planId: string, demarrage: string): Promise<{ jours: number; plan: PlanAction }>` ; route `POST /api/i/:slug/plans-action/:id/decaler` avec corps `{ demarrage: 'AAAA-MM-JJ' }`, réponse `{ jours, plan }`.
- Consumes: `verifier`, `PlanIntrouvable`, `PlanInvalide` (`service.ts`), tables de `schema.ts`, `withInstance`.

- [ ] **Step 1: tests (service)** — `decalage.test.ts`, sur le modèle de `elements.test.ts` (instance mandat fictive, plan créé par `createPlan` + `ajouterElement`). Cas :
  - `décale phases, actions, jalons et périodes de responsabilité du nombre de jours entre l'ancien et le nouveau démarrage` (+7 jours puis −3).
  - `ne bouge ni une action faite ou abandonnée, ni ses responsabilités, ni les jalons qui lui sont liés`.
  - `un jalon sans action est décalé` ; `une action sans date reste sans date`.
  - `refuse un plan sans démarrage` (PlanInvalide, message « Le plan n'a pas de date de démarrage »).
  - `un décalage nul ne change rien` (jours = 0, `updatedAt` inchangé).
  - `introuvable pour une autre instance` (PlanIntrouvable).
  - `met à jour le démarrage et updatedAt du plan`.
- [ ] **Step 2: lancer `npx vitest run src/plan-action/decalage.test.ts`** — attendu : échec (module absent).
- [ ] **Step 3: implémenter `decalerPlan`** — une transaction `withInstance` ; jours = écart en jours entre l'ancien démarrage et `demarrage` ; décale par `update … set col = col + jours` (date + entier) pour phases (debut, fin), actions non faites/abandonnées (debut, fin), responsabilités de ces actions (du, au), jalons dont l'action est absente ou non faite/abandonnée (date) ; puis `plans_action.demarrage` et `updated_at`. Date invalide : refusée par le schéma zod de la route (`z.iso.date()`).
- [ ] **Step 4: tests de route** — dans `routes.test.ts` : `POST /decaler` répond 200 `{jours, plan}` ; 400 sans démarrage au plan ; 400 si la date est invalide ; 404 sur identifiant non UUID ; 403 sans le module.
- [ ] **Step 5: ajouter la route** (même gestion d'erreurs que les autres) ; lancer les deux fichiers de test — attendu : verts.
- [ ] **Step 6: commit** `Plan d'action : décaler le démarrage`.

### Task 2: Calcul du Gantt (fonctions pures)

**Files:**
- Create: `web/src/pages/plan-action/gantt/calcul.ts`, `web/src/pages/plan-action/gantt/calcul.test.ts`
- Modify: `web/src/api.ts` (ajouter `decalerPlan(slug, id, demarrage)` → `POST …/decaler`)

**Interfaces:**
- Produces (tous exportés depuis `calcul.ts`, dates en « AAAA-MM-JJ », indices de jour = jours depuis 1970 en UTC) :
  - `jourIndex(date: string): number`, `jourDate(index: number): string`
  - `type Zoom = 'mois' | 'semaine'`, `PX_PAR_JOUR: Record<Zoom, number>` (mois 4, semaine 16)
  - `bornes(c: PlanComplet): { debut: number; fin: number }` — du 1er du mois de la plus ancienne date (lundi en zoom semaine, calculé par l'appelant) au dernier jour du mois de la plus récente, démarrage compris ; `aujourdhui` hors bornes n'agrandit pas
  - `graduations(b, zoom, demarrage: string | null, relatif: boolean): { mois: {debut:number; fin:number; libelle:string}[]; semaines: {debut:number; libelle:string}[] }` — libellé « janv. 2027 » ou « M1 » (mois du démarrage = M1) quand `relatif`
  - `segmentsAction(a: PlanActionDetail, resp: PlanResponsabiliteLigne[], acteurs: PlanActeurLigne[]): { debut:number; fin:number; camp: CampPlan | null; acteur: string | null }[]` — découpe par période R, rognée à l'action, fusion des voisins identiques
  - `enRetard(a: PlanActionDetail, aujourdhui: string): boolean`
  - `glisser(mode: 'deplacer' | 'debut' | 'fin', debut: string, fin: string, delta: number): { debut: string; fin: string }`
  - `lignesGantt(c: PlanComplet, replies: ReadonlySet<string>): LigneGantt[]` — chantiers, actions, sous-actions sous leur parent ; les chantiers repliés n'ont pas d'actions ; puis une ligne par jalon triée par date
- [ ] **Step 1: tests** — un `it` par fonction avec valeurs exactes : `jourIndex('1970-01-02') = 1` ; bornes d'un plan de 3 actions ; graduations « M1 » et « janv. 2027 » ; segmentsAction : R consultant jusqu'au 28/02 puis R dirigeant → 2 segments de camps `simatis` puis `client`, sans R → un segment `camp: null`, période débordante rognée ; `enRetard` vrai pour fin passée + en_cours, faux pour faite, abandonnée, fin future, sans fin ; `glisser('deplacer', …, +3)` décale les deux, `glisser('debut', …, +99)` s'arrête à `fin`, `glisser('fin', …, −99)` s'arrête à `debut` ; lignesGantt : chantier replié masque ses actions, jalons en fin.
- [ ] **Step 2: lancer — attendu : échec.** Step 3: implémenter. Step 4: lancer — attendu : vert. Step 5: commit `Plan d'action : calcul du Gantt`.

### Task 3: Le composant Gantt (SVG)

**Files:**
- Create: `web/src/pages/plan-action/gantt/GanttVue.tsx`, `GanttVue.test.tsx`
- Modify: `web/src/pages/plan-action/plan-action.css` (classes `gt-*`)

**Interfaces:**
- Consumes: `calcul.ts` (Task 2), `fixture.ts` (`planFictif`, à enrichir : dates de début/fin sur les trois actions, une action `continue`, une en retard, un jalon, une responsabilité R avec période).
- Produces: `GanttVue(props: { complet: PlanComplet; aujourdhui: string; zoom: Zoom; relatif: boolean; replies: ReadonlySet<string>; onBasculer?: (chantierId: string) => void; onModifier?: (id: string, patch: { debut?: string; fin?: string }) => Promise<void> })` — sans `onModifier`, vue en lecture (export). Un seul `<svg>` : colonne des libellés (300 px), bandeau des phases, mois (et semaines), lignes de 28 px, ligne « aujourd'hui », losanges de jalons, légende des camps hors du svg.
- [ ] **Step 1: tests (RED)** :
  - une barre `rect[data-action]` par action datée, aucune pour l'action sans date, qui affiche « Cliquer pour placer » ;
  - classe `gt-camp-simatis` / `gt-camp-client` / `gt-camp-aucun` selon le R du moment, deux segments pour l'action au relais ;
  - action `continue` : classe `gt-continue` (hachurée) ; action en retard : classe `gt-retard` ; action faite : `gt-faite` ;
  - phases : un `rect[data-phase]` par phase avec son libellé ; losange `[data-jalon]` par jalon ; ligne `[data-aujourdhui]` à la bonne abscisse, absente si `aujourdhui` hors bornes ;
  - zoom `semaine` plus large que `mois` (largeur du svg) ; `relatif` affiche « M1 » ;
  - chantier replié : ses lignes disparaissent, clic sur le chantier appelle `onBasculer` ;
  - **glisser** : `pointerdown` sur le corps puis `pointermove` de +3 jours de pixels puis `pointerup` appelle `onModifier(id, { debut: +3 j, fin: +3 j })` ; poignée droite → seulement `fin` ; poignée gauche → seulement `debut` ; déplacement nul → aucun appel ; refus (promesse rejetée) → la barre reprend sa position ;
  - clic sur la ligne vide d'une action sans date appelle `onModifier(id, { debut: jour cliqué, fin: jour cliqué + 6 })` ;
  - lecture (sans `onModifier`) : pas de poignées, aucun appel.
- [ ] **Step 2: lancer — attendu : échec.** Step 3: implémenter (état local `glisse` pendant le geste, écouteurs `pointermove`/`pointerup` sur `window`). Step 4: lancer — vert. Step 5: commit `Plan d'action : le Gantt`.

### Task 4: Onglets, RACI, démarrage décalé

**Files:**
- Create: `web/src/pages/plan-action/Raci.tsx`, `Raci.test.tsx`, `gantt/BarreGantt.tsx`
- Modify: `web/src/pages/plan-action/PlanVue.tsx`, `PlanVue.test.tsx`, `plan-action.css`

**Interfaces:**
- Produces: `Raci({ complet }: { complet: PlanComplet })` — lignes = actions groupées par chantier, colonnes = acteurs (nom + camp), cellule = rôles distincts joints par « · » (étoile et infobulle s'il y a une période), dernière colonne « Contrôle » : « Pas de R », « Pas de A », « Plusieurs A » (plus d'un acteur A sans période).
- `BarreGantt` : boutons Mois/Semaine, « Dates »/« Mois M1… » (visible seulement si le plan a un démarrage), « Tout replier », « Tout déplier », « Exporter en PDF » (branché en Task 5), légende des camps.
- PlanVue : onglets `role="tab"` Tableau (par défaut) · Gantt · RACI ; `aujourdhui` = jour local ; modifier le démarrage d'un plan qui en a déjà un demande `window.confirm("Décaler toutes les dates non réalisées de N jour(s) ?")` : accepté → `decalerPlan` puis relecture ; refusé → `modifierPlan({ demarrage })` seul.
- [ ] **Step 1: tests (RED)** : Raci — cellules R/A/« R · A », étoile pour période, trois contrôles ; PlanVue — l'onglet Gantt affiche le svg, RACI affiche la matrice, retour au Tableau ; démarrage : confirmation acceptée → `decalerPlan('demo','p1','2027-01-11')`, refusée → `modifierPlan` ; un glisser appelle `modifierElementPlan('demo','p1','actions',id,{debut,fin})` puis relit le plan.
- [ ] **Step 2: échec ; Step 3: implémenter ; Step 4: vert ; Step 5: commit** `Plan d'action : onglets Gantt et RACI, démarrage décalé`.

### Task 5: Export PDF A3 paysage

**Files:**
- Create: `web/src/pages/plan-action/gantt/exportGantt.ts`, `exportGantt.test.ts`
- Modify: `gantt/BarreGantt.tsx` (bouton)

**Interfaces:**
- Produces: `htmlExportGantt(complet: PlanComplet, aujourdhui: string): string` (document HTML complet, zoom mois, tout déplié, lecture seule, `@page { size: A3 landscape; margin: 12mm }`, titre du plan, nature, démarrage, légende, date d'export) et `exporterGanttPdf(complet, aujourdhui): Promise<void>` (iframe cachée + `print()`, même schéma que `exporterResultatPdf`).
- [ ] **Step 1: tests (RED)** : contient `A3 landscape`, le titre du plan, un `rect[data-action]` par action datée, la légende ; **ne contient ni la note privée du plan ni celle d'une action** (fixture avec notes) ni `<button` ; `exporterGanttPdf` crée une iframe `srcdoc` puis l'enlève après impression (même test que `exportPdf.test.ts`, voir ce fichier).
- [ ] **Step 2: échec ; Step 3: implémenter avec `renderToStaticMarkup(<GanttVue … />)` ; Step 4: vert ; Step 5: commit** `Plan d'action : export PDF du Gantt`.
