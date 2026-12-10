# Gestion : plan de rémunération, livraison 1 — plan de construction

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rémunération de gérant TNS, Trésorerie corrigée (TVA à reverser, remboursements à l'associé), et onglet « Plan » avec la cascade du mois.

**Architecture:** Moteurs purs testés sans base (`remuneration.ts`, `charges-associe.ts`, `plan.ts`), composition avec la base dans `plan-service.ts`, deux routes dans `routes.ts`, un onglet React `GestionPlan.tsx`. Le plan et la rémunération vivent dans le JSON `modele` de `gestion_reglages` : aucune migration.

**Tech Stack:** TypeScript, Fastify, Drizzle, zod, vitest, React (SVG fait main, aucune dépendance nouvelle).

**Spec:** `docs/superpowers/specs/2026-12-10-gestion-plan-remuneration-design.md` (livraison 1 seulement ; les livraisons 2 et 3 auront leur plan).

## Global Constraints

- Branche `feature/plan-remuneration`, worktree `~/Simatis-OS-worktrees/plan-remuneration` ; jamais le dossier principal. Node : `export PATH=/opt/homebrew/opt/node@24/bin:$PATH`.
- Confidentialité : **données fictives uniquement** (tests, exemples, libellés). Aucun montant, lieu, client ou barème réel dans le dépôt.
- Aucun taux supposé en base : les valeurs de départ « 45 % » et « 1 200 €/an » ne sont que des **valeurs proposées dans le formulaire**, marquées « à faire confirmer par le comptable ».
- Montants en centimes entiers ; mois au format `YYYY-MM` ; jours `YYYY-MM-DD`.
- Interface en français, **vouvoiement** (comme `GestionTresorerie.tsx`) ; libellé clé : « Arrive sur votre compte perso ».
- Pas d'impôt sur le revenu, pas d'IS, pas de projection 12 mois dans cette livraison.
- Fichiers chauds (`package.json`, `drizzle/meta/_journal.json`, `src/db/metier-tables.ts`) : ne pas y toucher.
- `npm run verify` vert avant chaque commit ; commits explicites (`git add <fichiers>`, jamais `-A`) ; message terminé par `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

- Rémunération active à 0 € : les cotisations valent le minimum annuel / 12, pas 0 (Task 1).
- Ancien réglage « salarié » en base : la lecture l'ignore sans réinitialiser les scénarios ni lever d'erreur (Task 2).
- TVA : ligne sans TVA renseignée = rien d'inventé ; mois en crédit de TVA = aucune sortie (Task 3).
- Mois avec trajets réels : les trajets types ne s'y ajoutent pas, et le cumul annuel du barème suit (Task 4).
- Aucun barème validé ou aucun véhicule : IK à 0 avec avertissement, jamais de `NaN` ni d'erreur serveur ; instance autre que « Mon activité » : 403 (Task 5).

---

### Task 1: Rémunération de gérant TNS (moteur pur)

**Files:**
- Modify: `src/gestion/remuneration.ts`, `src/gestion/remuneration.test.ts` (réécrire : l'ancien modèle salarié disparaît)

**Interfaces:**
- Produces:
  - `remunerationSchema` : `{ actif: boolean; netMensuelCents: int 0..10_000_000; tauxCotisations: number 0..100 (% du net); minimumAnnuelCents: int ≥ 0; paliers: { depuis: 'YYYY-MM'; netMensuelCents: int }[] (≤ 12, défaut []) }` ; `type Remuneration`.
  - `REMUNERATION_PAR_DEFAUT: Remuneration` = `{ actif: true, netMensuelCents: 0, tauxCotisations: 45, minimumAnnuelCents: 120_000, paliers: [] }` (proposition de formulaire, jamais appliquée seule).
  - `netDuMois(r, mois: string): number` : dernier palier dont `depuis <= mois`, sinon `netMensuelCents`.
  - `cotisationsDuMois(r, mois): number` = `max(round(net × taux / 100), round(minimumAnnuelCents / 12))`.
  - `type DecompositionRemuneration = { netCents; urssafCents; coutCents }` et `decomposer(r, mois)` (coût = net + cotisations).
  - `mouvementsRemuneration(r, p: { soldeDate; aujourdhui; fin })` : **même signature et même calendrier qu'aujourd'hui** (net le dernier jour du mois, cotisations le 15 du mois suivant, mois utilisé = mois de chaque échéance), `ref` `remuneration:net:YYYY-MM` / `remuneration:urssaf:YYYY-MM`. La périodicité trimestrielle disparaît : les cotisations sont lissées par mois.

- [ ] **Step 1: Préparer le worktree.** `cd ~/Simatis-OS-worktrees/plan-remuneration`, `ln -s` de `.env` et `secrets/` depuis le dossier principal, `npm ci`. Run `npm test -- src/gestion/remuneration.test.ts`. Expected : PASS (ancien modèle, base saine).
- [ ] **Step 2: Écrire les tests (qui échouent).** Données fictives : `r = { actif: true, netMensuelCents: 150_000, tauxCotisations: 45, minimumAnnuelCents: 120_000, paliers: [] }`.
  - `cotisationsDuMois(r, '2027-01')` = `67_500` ; `decomposer` = `{ netCents: 150_000, urssafCents: 67_500, coutCents: 217_500 }`.
  - Net à 0 → cotisations `10_000` (minimum / 12) ; net `20_000` (taux donne 9 000) → `10_000`.
  - Palier `{ depuis: '2027-03', netMensuelCents: 200_000 }` : `netDuMois` = 150 000 en février, 200 000 en mars et après.
  - `mouvementsRemuneration` avec `{ soldeDate: null, aujourdhui: '2027-01-12', fin: '2027-02-28' }` : dates et montants `[2027-01-15 cotisations de décembre, 2027-01-31 net, 2027-02-15, 2027-02-28]`, tous `sens: 'sortie'`, `estime: true` ; `actif: false` → `[]`.
  - `remunerationSchema` refuse un taux > 100, un net négatif, un palier mal formé.
- [ ] **Step 3: Run** `npm test -- src/gestion/remuneration.test.ts`. Expected : FAIL (fonctions absentes).
- [ ] **Step 4: Réécrire `remuneration.ts`** aux interfaces ci-dessus, en gardant les petits utilitaires de dates existants.
- [ ] **Step 5: Run** le même test. Expected : PASS. (`tresorerie.ts` ne compile plus : normal, traité en Task 2.)

---

### Task 2: Réglages : lecture tolérante, rémunération et plan stockés dans `modele`

**Files:**
- Create: `src/gestion/plan.ts` (schéma du plan seulement dans cette tâche), `src/gestion/plan.test.ts`
- Modify: `src/gestion/tresorerie.ts` (`Reglages`, `reglagesSchema`, `lireReglages`, `ecrireReglages`, `projeter` pour le nouveau `decomposer`), `src/gestion/tresorerie.routes.test.ts`, `src/gestion/routes.ts` (aucun changement de route ici)

**Interfaces:**
- Produces (`plan.ts`):
  - `trajetTypeSchema` : `{ lieuId: uuid; allersRetoursParMois: int 1..31; depuis: 'YYYY-MM'; peageCents: int ≥ 0 (par aller-retour, TTC); refactureHtCents: int ≥ 0 (par aller-retour, billet refacturé) }`.
  - `abonnementFictifSchema` : `{ id: uuid; libelle: string 1..120; montantMensuelHtCents: int ≥ 0; depuis: 'YYYY-MM' }`.
  - `planSchema` : `{ annee: int 2026..2100; trajets: trajetType[] (≤ 10); abonnements: abonnementFictif[] (≤ 30) }` ; `type Plan` ; `PLAN_VIDE: Plan` (`annee: 2027`, listes vides).
- Produces (`tresorerie.ts`): `Reglages` gagne `plan: Plan` ; `Reglages.remuneration` garde le type `Remuneration | null`. `reglagesSchema` (corps du `PUT /reglages`) **n'accepte plus** `remuneration` ni `plan` (zod les ignore). `ecrireReglages(tx, instanceId, r)` **conserve la rémunération et le plan déjà enregistrés** et ne réécrit que `scenarios` ; nouvelle `ecrirePlan(tx, instanceId, { plan, remuneration }): Promise<Reglages>` qui écrit ces deux clés sans toucher aux scénarios ni au solde (créer la ligne de réglages vide si elle n'existe pas). `Projection.remuneration` devient `(DecompositionRemuneration & { inclus: boolean }) | null`, calculé pour le mois de `aujourdhui`.

- [ ] **Step 1: Tests (échouent).**
  - `plan.test.ts` : `planSchema` accepte `PLAN_VIDE` ; refuse `allersRetoursParMois: 0`, un `lieuId` qui n'est pas un uuid, un mois `2027-13`.
  - `tresorerie.routes.test.ts`, remplacer les tests de rémunération salarié (lignes autour de 230-300) : (a) `ecrirePlan` (appelée directement dans une transaction de test : la route `PUT /plan` n'arrive qu'en Task 5) puis `GET /tresorerie?horizon=3` projette `remuneration:net:*` et `remuneration:urssaf:*` et renvoie `remuneration` = `{ netCents, urssafCents, coutCents, inclus: true }` ; `remuneration=0` la retire ; (b) `PUT /reglages` ne modifie ni la rémunération ni le plan ; (c) **un `modele` stocké au vieux format salarié (`base`, `tauxSalarial`…) se lit comme `remuneration: null` sans toucher aux `scenarios` enregistrés** (insérer la ligne à la main avec `scenarios` modifiés) ; (d) un `modele` vide ou illisible retombe sur les défauts.
- [ ] **Step 2: Run** `npm test -- src/gestion/plan.test.ts src/gestion/tresorerie.routes.test.ts`. Expected : FAIL.
- [ ] **Step 3: Implémenter** `plan.ts` (schémas) ; dans `lireReglages`, parser `scenarios`, `remuneration` et `plan` **chacun avec son propre `safeParse`** (un échec ne contamine pas les autres) ; adapter `ecrireReglages`/`ecrirePlan` et `projeter` (appel `decomposer(remuneration, mois de aujourdhui)`).
- [ ] **Step 4: Run** les mêmes tests puis `npm test -- src/gestion`. Expected : PASS (les autres tests de trésorerie restent verts à ce stade).
- [ ] **Step 5: Commit** `git add src/gestion/plan.ts src/gestion/plan.test.ts src/gestion/remuneration.ts src/gestion/remuneration.test.ts src/gestion/tresorerie.ts src/gestion/tresorerie.routes.test.ts` — message « Gestion : rémunération de gérant TNS et plan dans les réglages ».

---

### Task 3: Trésorerie corrigée, TVA à reverser

**Files:**
- Create: `src/gestion/charges-associe.ts`, `src/gestion/charges-associe.test.ts`
- Modify: `src/gestion/tresorerie.ts` (extraire le prédicat de rétention de `mouvementsRecettes`, brancher dans `projeter`), `src/gestion/tresorerie.routes.test.ts`

**Interfaces:**
- Produces:
  - `tresorerie.ts` exporte `recetteRetenue(o: OccurrenceRevenu, certitudes: string[]): boolean` (≠ `ignoree` ; `encaissee` toujours ; sinon certitude dans la liste) ; `mouvementsRecettes` l'utilise sans changer de comportement.
  - `JOUR_PAIEMENT_TVA = 20`.
  - `mouvementsTva(recettes: OccurrenceRevenu[], depenses: OccurrenceVue[], p: { soldeDate: string | null; aujourdhui: string; fin: string }): { mouvements: Mouvement[]; sansTva: number }` : pour chaque mois, TVA collectée (recettes déjà filtrées par l'appelant, mois = `date`) moins TVA déductible (dépenses `payeur === 'societe'` non ignorées, mois = date d'origine dans `cle`, comme `suiviTva`) ; si > 0, une sortie `nature: 'depense'`, `estime: true`, `ref: tva:YYYY-MM`, le `JOUR_PAIEMENT_TVA` du mois suivant, note « TVA du mois, estimation (exigibilité à confirmer avec le comptable) ». Seules les échéances postérieures à `soldeDate ?? veille` et ≤ `fin`. `sansTva` = nombre de lignes sans TVA renseignée (comptées 0).

- [ ] **Step 1: Tests purs (échouent).** Fictifs : recette certaine `montantHtCents: 100_000, tvaCents: 20_000` le 2027-01-10 + dépense société `montantTtcCents: 60_000, tvaCents: 10_000` le 2027-01-05 → une sortie de `10_000` le `2027-02-20`. Dépense plus lourde que la recette → **aucun mouvement** (crédit non remboursé, par prudence). Ligne avec `tvaCents: null` → comptée 0 et `sansTva: 1`. Échéance antérieure au solde → absente. Dépense `payeur: 'associe'` → ignorée pour la TVA déductible.
- [ ] **Step 2: Run** `npm test -- src/gestion/charges-associe.test.ts`. Expected : FAIL.
- [ ] **Step 3: Implémenter** `mouvementsTva` et `recetteRetenue` ; dans `projeter`, par scénario, filtrer `recettes` avec `recetteRetenue(o, reglages.scenarios[scenario].certitudes)` puis ajouter les mouvements TVA à `agreger`. Ajouter l'avertissement « N ligne(s) sans TVA renseignée : TVA à reverser sous-estimée » et « TVA à reverser estimée : exigibilité à confirmer avec le comptable ».
- [ ] **Step 4: Test de route** : avec solde, une recette et une dépense TVA renseignée, la projection du scénario central contient `tva:YYYY-MM` et le solde de fin baisse du montant dû par rapport à avant ; l'avertissement apparaît. Run `npm test -- src/gestion`. Expected : les tests existants dont les fixtures contiennent de la TVA changent légitimement de chiffres : **mettre à jour leurs attendus un par un en vérifiant le calcul à la main**, sans assouplir une assertion. PASS.

---

### Task 4: Trésorerie corrigée, remboursements à l'associé ; IK projetées

**Files:**
- Modify: `src/gestion/charges-associe.ts`, `src/gestion/charges-associe.test.ts`, `src/gestion/tresorerie.ts`, `src/gestion/tresorerie.routes.test.ts`
- Modify: `src/gestion/plan.ts`, `src/gestion/plan.test.ts` (IK projetées)

**Interfaces:**
- Produces (`charges-associe.ts`):
  - `mouvementsRemboursementsDepenses(depenses: OccurrenceVue[], p: { soldeDate; aujourdhui; fin }): Mouvement[]` : chaque dépense `payeur === 'associe'` non ignorée → sortie TTC le dernier jour de son mois, si cette date est > `soldeDate ?? veille` et ≤ `fin` ; `ref: remboursement:depense:<cle>`, `estime: true`, note « Remboursement à l'associé projeté en fin de mois ».
  - `mouvementsRemboursementsIk(tx: Executor, p: { aujourdhui; fin }): Promise<Mouvement[]>` : pour chaque mois du 1er janvier de l'année de `aujourdhui` jusqu'à `fin` et chaque véhicule non archivé (`lireConfigIk`), `etatIkMois(tx, mois, vehiculeId)` ; somme des `indemniteCents` non nuls des lignes dont `statut !== 'rembourse'` ; une sortie `ref: ik:remboursement:<mois>:<vehiculeId>` au dernier jour du mois, ou à `aujourdhui` si ce jour est passé (note « Échéance dépassée, comptée à la date du jour »). Rien si pas de barème validé.
- Produces (`plan.ts`):
  - `ikTrajetsTypes(tranches: Tranche[], kmAvant: number, lignes: { km: number; nb: number }[]): number` : indemnité du mois pour `nb` aller-retours de `km` chacun, en appelant `indemnitesParTrajet` sur la liste dépliée et en sommant `indemniteCents`.

- [ ] **Step 1: Tests (échouent).**
  - `mouvementsRemboursementsDepenses` : dépense associé de `40_000` le 2027-01-05 → sortie `40_000` le `2027-01-31` ; dépense société ignorée ; dépense d'un mois antérieur au solde ignorée.
  - `ikTrajetsTypes` avec le barème **fictif** `[{ deKm: 0, jusquaKm: 5000, tauxDixMilliemes: 6000, forfaitCents: 0 }, { deKm: 5000, jusquaKm: null, tauxDixMilliemes: 4000, forfaitCents: 100_000 }]` : `kmAvant: 4_500`, une ligne `{ km: 1_000, nb: 1 }` → `50_000` (le barème est progressif : jamais « km × taux »).
  - Route : IK d'un mois avec barème validé et un trajet `comptabilise` → la projection contient `ik:remboursement:*` ; un trajet `rembourse` n'en produit pas ; sans barème validé, aucun mouvement et pas d'erreur.
- [ ] **Step 2: Run** `npm test -- src/gestion/charges-associe.test.ts src/gestion/plan.test.ts`. Expected : FAIL.
- [ ] **Step 3: Implémenter**, puis brancher les deux sources de remboursements dans `projeter` (même liste de mouvements pour les trois scénarios). Avertissement : « Dépenses de l'associé antérieures au solde : supposées déjà remboursées ».
- [ ] **Step 4: Run** `npm test -- src/gestion`. Expected : PASS, attendus existants mis à jour comme en Task 3 si besoin.
- [ ] **Step 5: Commit** `git add src/gestion/charges-associe.ts src/gestion/charges-associe.test.ts src/gestion/plan.ts src/gestion/plan.test.ts src/gestion/tresorerie.ts src/gestion/tresorerie.routes.test.ts` — message « Gestion : la trésorerie compte la TVA à reverser et les remboursements à l'associé ».

---

### Task 5: Cascade du mois (moteur, service, routes)

**Files:**
- Modify: `src/gestion/plan.ts`, `src/gestion/plan.test.ts`, `src/gestion/routes.ts` (trois routes près de `/reglages`)
- Create: `src/gestion/plan-service.ts`, `src/gestion/plan.routes.test.ts`

**Interfaces:**
- Produces (`plan.ts`, pur) :
  ```ts
  type Cascade = {
    mois: string;
    encaisseCalculeHtCents: number; // recettes réelles retenues + abonnements fictifs + billets refacturés
    encaisseHtCents: number; // = calculé, ou la valeur forcée
    fraisSocieteHtCents: number;
    fraisRembourses: { ikCents: number; peagesPrevusCents: number; fraisAvancesCents: number; totalCents: number };
    netCents: number; urssafCents: number;
    resteSocieteCents: number; // encaissé − frais société − frais remboursés − net − urssaf
    comptePersoCents: number; // net + frais remboursés
    avertissements: string[];
  };
  cascade(e: { mois; encaisseCalculeHtCents; encaisseForceCents: number | null; fraisSocieteHtCents; ikCents; peagesPrevusCents; fraisAvancesCents; netCents; urssafCents; avertissements: string[] }): Cascade
  ```
- Produces (`plan-service.ts`): `calculerCascade(tx, p: { mois: string; netForceCents?: number; encaisseForceCents?: number; aujourdhui?: string }): Promise<Cascade>` et `lirePlanComplet(tx)` → `{ plan; remuneration; remunerationParDefaut; lieux: { id; nom; distanceKm }[]; vehicule: { id; libelle } | null; baremeValide: boolean }`.
- Routes (toutes via `dansGestion`, donc 403 hors « Mon activité ») :
  - `GET /api/i/:slug/gestion/plan` → `lirePlanComplet`.
  - `PUT /api/i/:slug/gestion/plan`, corps `{ plan: planSchema, remuneration: remunerationSchema.nullable() }` → `ecrirePlan`, événement `logEvent` niveau `L2` « Plan de rémunération Gestion modifié », réponse = `lirePlanComplet`.
  - `GET /api/i/:slug/gestion/plan/cascade?mois=YYYY-MM[&net=cents][&encaisse=cents]` (entiers ≥ 0, ≤ 100_000_000) → `calculerCascade` ; `net` remplace le net du mois sans rien enregistrer, les cotisations suivent la formule de Task 1.

Règles de `calculerCascade` (choix du plan) : encaissé = recettes de `occurrencesRevenus` du mois (`date`) passant `recetteRetenue` avec les certitudes du scénario **central**, en HT, + abonnements fictifs dont `depuis <= mois` + `allersRetoursParMois × refactureHtCents` des trajets types actifs ; frais société = dépenses `payeur === 'societe'` non ignorées du mois (date d'origine), HT quand la TVA est connue, TTC sinon (avertissement) ; frais avancés = dépenses `payeur === 'associe'` du mois, TTC ; IK = trajets réels du mois (`etatIkMois`) s'il y en a, **sinon** `ikTrajetsTypes` sur les trajets types actifs, avec `kmAvant` = somme, pour les mois de l'année du plan avant `mois`, des km réels du mois s'il a des trajets réels, sinon des km types actifs ce mois-là ; péages prévus = types seulement, et seulement si le mois n'a pas de trajets réels ; véhicule = le premier non archivé. Pas de véhicule ou pas de barème validé → IK à 0 + avertissement « pas de barème validé : IK non estimées ». Sans rémunération enregistrée : net et cotisations à 0. Avertissement fixe : « Pipe non compté : les abonnements « si je signe » le remplacent ; billets refacturés des trajets réels non comptés ».

- [ ] **Step 1: Tests purs (échouent).** `cascade(...)` avec encaissé calculé `500_000`, frais société `60_000`, IK `65_000`, péages `14_000`, frais avancés `40_000`, net `150_000`, urssaf `67_500` → `fraisRembourses.totalCents = 119_000`, `resteSocieteCents = 103_500`, `comptePersoCents = 269_000`. Avec `encaisseForceCents: 400_000` → `encaisseHtCents = 400_000`, `encaisseCalculeHtCents` inchangé, reste `3_500`.
- [ ] **Step 2: Tests de route (échouent)**, instance fictive comme dans `tresorerie.routes.test.ts` : (a) `GET /plan` sur base vide → plan vide, `remuneration: null`, `baremeValide: false` ; `PUT` puis `GET` rendent la même chose ; corps invalide → 400 ; (b) cascade avec une recette certaine du mois, une dépense société, une dépense associé, un abonnement fictif, une rémunération : chaque marche vaut la somme attendue (calculer à la main) ; `net=0` → `urssafCents = minimum / 12` ; (c) **mois avec trajets réels : le plan a un trajet type actif, mais seuls les réels comptent** (IK = barème sur les réels, péages prévus 0) ; le mois suivant sans trajet réel utilise les types, avec le `kmAvant` qui inclut les réels du mois précédent (barème fictif de Task 4, vérifier le palier franchi) ; (d) sans véhicule ni barème : `fraisRembourses.ikCents = 0`, avertissement présent, statut 200 ; (e) instance « mandat » → 403 sur les trois routes ; `mois` mal formé → 400.
- [ ] **Step 3: Run** `npm test -- src/gestion/plan.test.ts src/gestion/plan.routes.test.ts`. Expected : FAIL.
- [ ] **Step 4: Implémenter** `cascade`, `plan-service.ts` et les routes (réutiliser `occurrencesRevenus`, `occurrencesDepenses`, `lireConfigIk`, `etatIkMois`, `lireReglages`).
- [ ] **Step 5: Run** `npm test -- src/gestion`. Expected : PASS.
- [ ] **Step 6: Commit** les fichiers de cette tâche explicitement — message « Gestion : plan de rémunération, cascade du mois ».

---

### Task 6: Côté écran : API, Trésorerie sans saisie de salaire, onglet Plan

**Files:**
- Modify: `web/src/api.ts` (types `RemunerationGestion` TNS, `PlanGestion`, `CascadeMois`, `fetchPlan`, `savePlan`, `fetchCascade` ; `ReglagesGestion` perd `remuneration`), `web/src/pages/GestionTresorerie.tsx` (retirer le formulaire de salaire et ses helpers `SaisieRemuneration`, `depuisRemuneration`, `versRemuneration` ; la case « Compter ma rémunération » reste, avec net + cotisations ; ajouter un lien « Régler ma rémunération dans l'onglet Plan »), `web/src/pages/Gestion.tsx` (onglet `['plan', 'Plan']` entre Pilotage et Mouvements, rendu `<GestionPlan slug={slug} />`), `web/src/pages/Gestion.test.tsx` (mocks et tests de la rémunération, autour des lignes 340-373)
- Create: `web/src/pages/gestion/GestionPlan.tsx`, `web/src/pages/gestion/GestionPlan.test.tsx`

**Interfaces:**
- Consumes: les routes de Task 5 et leurs types ; `eurCents` (déjà utilisé par `GestionTresorerie.tsx`).
- Produces: `GestionPlan({ slug }: { slug: string })`.

Contenu de `GestionPlan` (spec, « Écran Plan », parties 1 et 2) :
- **Réglages** : curseur de rémunération nette (0 à 5 000 €, pas de 50 €) + champ numérique ; taux de cotisations et minimum annuel, préremplis par `remunerationParDefaut` avec la mention « Estimation à faire confirmer par le comptable » ; case « Compter ma rémunération » (`actif`) ; trajets types (liste : lieu parmi `lieux`, aller-retours par mois, à partir du mois, péage A/R, billet refacturé A/R) ; abonnements « si je signe » (libellé, montant mensuel HT, à partir du mois) ; bouton « Enregistrer » (`savePlan`).
- **Cascade** : sélecteur de mois (défaut : mois courant, borné à l'année du plan) ; champ « Encaissé » modifiable (vide = calculé, bouton « Revenir au calculé ») ; marches en barres SVG horizontales (encaissé, frais de la société, IK, péages prévus, loyer et frais avancés, rémunération nette, cotisations URSSAF, reste dans la société) ; en gros « Arrive sur votre compte perso : X € » ; avertissements en dessous. Tout changement de curseur ou de champ appelle `fetchCascade` (anti-rebond, et la réponse dépassée par une plus récente est jetée, comme `sequence` dans `Gestion.tsx`) **sans rien enregistrer**.

- [ ] **Step 1: Tests (échouent)**, sur le modèle de `Gestion.test.tsx` (module `api` mocké) : (a) la cascade affiche « Arrive sur votre compte perso » avec le montant renvoyé par le mock ; (b) déplacer le curseur appelle `fetchCascade` avec `net` en centimes et **n'appelle pas** `savePlan` ; (c) « Enregistrer » appelle `savePlan` avec la rémunération et le plan saisis ; (d) un encaissé forcé est envoyé en `encaisse` et « Revenir au calculé » l'enlève ; (e) les avertissements du mock s'affichent. Dans `Gestion.test.tsx` : l'onglet Plan existe, et le formulaire de salaire a disparu de la Trésorerie.
- [ ] **Step 2: Run** `npm test -- web/src/pages` (ou la commande de test web du `package.json`). Expected : FAIL.
- [ ] **Step 3: Implémenter** les types, les trois appels, `GestionPlan.tsx`, les retraits dans `GestionTresorerie.tsx`, l'onglet dans `Gestion.tsx`. Style : classes CSS existantes (`chip`, `g-onglets`…), SVG fait main comme le graphique de `GestionTresorerie.tsx`.
- [ ] **Step 4: Run** les tests web. Expected : PASS.
- [ ] **Step 5: Commit** — message « Gestion : onglet Plan et cascade du mois ».

---

### Task 7: Vérifier, livrer, mettre à jour le second cerveau

**Files:** aucun nouveau fichier dans le dépôt.

- [ ] **Step 1: `npm run verify`** (format, lint, types, tests, build). Expected : vert. Corriger sans `--no-verify`.
- [ ] **Step 2: Vérifier dans le navigateur** (`preview_start`, serveur de dev lancé en tâche de fond suivie, arrêté ensuite) : onglet Plan ouvert, curseur bougé (la cascade change, rien n'est enregistré), « Enregistrer » puis rechargement (les réglages reviennent), onglet Pilotage/Trésorerie sans erreur console et sans formulaire de salaire. Données fictives uniquement ; ne rien enregistrer de réel pendant l'essai.
- [ ] **Step 3: `git fetch`, `git rebase origin/main`, `npm run verify`** de nouveau ; ouvrir la PR (corps terminé par `🤖 Generated with [Claude Code](https://claude.com/claude-code)`), lier la PR avec les outils `ccd_pr`, faire la revue de code soi-même, corriger, attendre la CI verte, merger.
- [ ] **Step 4: Déployer** sur le serveur selon `AGENTS.md` (`ssh simatis-mini 'cd ~/simatis-os && git pull --ff-only && docker compose up -d --build'`), après avoir vérifié que les sources et l'image active n'ont pas changé pendant la construction. Aucune migration dans cette livraison. Retirer le worktree et la branche (`git worktree remove`, `git worktree prune`) une fois mergé.
- [ ] **Step 5: Second cerveau** (clone `~/Second Cerveau`) : mettre à jour `brain/outils/simatis-os-organigramme.md` (fonction « Plan de rémunération », état `à essayer`), `brain/outils/simatis-os-feuille-de-route.md` (retirer la livraison 1, garder les livraisons 2 et 3), `brain/outils/simatis-os-structure.md` (journal), `log.md` ; puis `git pull --rebase`, `git add` des fichiers modifiés, commit, `git push`. Rien du second cerveau ne va dans le dépôt public.
- [ ] **Step 6: Expliquer à Marc**, pas à pas et simplement, comment essayer l'onglet Plan.
