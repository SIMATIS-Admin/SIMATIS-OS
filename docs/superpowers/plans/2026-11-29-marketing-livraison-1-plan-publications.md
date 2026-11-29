# Marketing, livraison 1 : plan et publications

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Une rubrique Marketing où le pilote tient un plan de communication, reçoit les publications de la semaine préparées par Claude, les retouche et les copie vers LinkedIn.

**Architecture:** Nouveau dossier `src/marketing/` (tables, service, routes, outils MCP). Une routine `marketing` dépose plans et publications par MCP ; l'exécuteur lit lui-même les notes autorisées du second cerveau et les met dans la consigne. Les retouches suivent le modèle de la préparation de devis (`src/conversion/devis-preparation.ts`, Claude sans outil).

**Tech Stack:** TypeScript, Fastify, Drizzle (PostgreSQL), Zod, React, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-29-marketing-publications-design.md`

## Global Constraints
- Dépôt public : tests et exemples fictifs ; aucun plan, publication, nom réel ni extrait du second cerveau dans le dépôt.
- Aucune nouvelle dépendance. Interface en français, graphisme existant, utilisable sur téléphone.
- Module `marketing`, réservé à « Mon activité » : `instance.type === 'propre'` et module activé, sinon 404 « Pas de marketing dans cette instance ».
- Aucune écriture sur LinkedIn. Second cerveau en lecture seule ; jamais `brain/clients` ni `brain/mandats`.
- Cinq jours, lundi à vendredi, fuseau `Europe/Paris`. Routine créée en pause, vendredi 8h00 par défaut.
- Ne jamais écraser une publication existante par la routine.
- Tables isolées par instance (`metierColumns`, `instanceIsolation`, `METIER_TABLES`).
- Travailler dans le worktree `~/Simatis-OS-worktrees/marketing-cadrage` ; `npm ci` avant le premier test ; `npm run verify` avant chaque commit ; `git add` fichier par fichier.

Hors de cette livraison : visuels dessinés, photos, carrousel (livraison 2) ; Retombées (livraison 3). Le contenu du visuel est déjà enregistré, pas affiché.

## Review Focus
1. Semaine à cheval sur deux mois ou deux années, ou heure proche de minuit : jours et mois calculés à Paris (tâche 1).
2. Retouche reçue après une modification du texte ou après publication : proposée sans écraser, ignorée si publiée (tâche 6).
3. Second dépôt de la routine, ou jour importé entre-temps : jour sauté et signalé, jamais écrasé (tâche 5).
4. Second cerveau absent ou aucune histoire avec accord : la routine le dit et ne comble rien (tâche 4).
5. Thème sans mois actif, ou aucun thème ce mois-là : repli signalé, ou jour non préparé et signalé (tâche 1).

---

### Task 1 : calendrier et formats (fonctions pures)

**Files:** Create `src/marketing/contenu.ts`, `src/marketing/contenu.test.ts`

**Interfaces (Produces):**
- Zod et types : `Theme {nom, message, jour: 1|2|3|4|5, mois: string[] /* AAAA-MM */}` ; `ContenuPlan {cible, objectif, debut, fin /* AAAA-MM-JJ */, themes: Theme[] /* 1 à 12 */}` ; `Visuel {format: 'phrase'|'chiffre'|'carrousel'|'photo', titre, sousTitre?, pages?: string[]}` ; `PropositionPublication {jour, theme, texte /* 1 à 3000 */, visuel: Visuel|null, sources: string[], aVerifier: string[], matiere /* ≤ 6000 */}`. Schémas : `contenuPlanSchema`, `propositionSchema`.
- `lundiDe(jour: string): string`
- `joursAPreparer(aujourdhui: string, semaine: string | null): string[]` : `semaine` (un lundi) donne ses jours ≥ aujourd'hui ; `null` donne le lundi au vendredi de la semaine suivante.
- `themeDuJour(themes: Theme[], jour: string): { theme: Theme; repli: boolean } | null`
- `etatPublication(p: { jour: string; publieeLe: Date | null }, aujourdhui: string): 'publiee'|'passee'|'a_relire'`

- [ ] **Step 1 : tests**

```ts
expect(lundiDe('2027-01-03')).toBe('2026-12-28');
expect(joursAPreparer('2026-12-25', null)).toEqual(['2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01']);
expect(joursAPreparer('2026-12-30', '2026-12-28')).toEqual(['2026-12-30','2026-12-31','2027-01-01']);
expect(joursAPreparer('2027-01-04', '2026-12-28')).toEqual([]);
// themes : A (jour 1, mois ['2027-01']), B (jour 5, mois ['2026-12'])
expect(themeDuJour(themes, '2027-01-04')).toMatchObject({ theme: { nom: 'A' }, repli: false });
expect(themeDuJour(themes, '2027-01-01')).toMatchObject({ theme: { nom: 'A' }, repli: true });
expect(themeDuJour(themes, '2027-03-01')).toBeNull();
expect(etatPublication({ jour: '2026-12-01', publieeLe: null }, '2026-12-02')).toBe('passee');
expect(etatPublication({ jour: '2026-12-01', publieeLe: new Date() }, '2026-12-02')).toBe('publiee');
```
- [ ] **Step 2 :** `npx vitest run src/marketing/contenu.test.ts` → échec (module absent).
- [ ] **Step 3 :** implémenter avec `decaler` de `src/pilotage/realisees.ts`. Repli : premier thème actif du mois.
- [ ] **Step 4 :** même commande → succès.
- [ ] **Step 5 :** commit « Marketing : calendrier des publications ».

### Task 2 : tables, service et routes

**Files:** Create `src/marketing/{schema.ts,service.ts,routes.ts,routes.test.ts}`, migration `drizzle/NNNN_*.sql` (`npm run db:generate`) ; Modify `src/db/metier-tables.ts`, fichier de schéma lu par `drizzle.config.ts`, `src/api/routes.ts` (enregistrement)

**Interfaces:**
- Consumes : tâche 1.
- Produces, tables : `marketingPlans` (statut `brouillon|actif`, contenu jsonb `ContenuPlan` ; au plus un par statut et par instance) ; `marketingPublications` (champs de `PropositionPublication` + `origine: 'claude'|'importee'`, `modifiee: boolean`, `publieeLe`, `retouche: jsonb|null` ; unique `(instanceId, jour)`) ; `marketingDemandes` (une ligne par instance : `semaine: string|null`, `plan: boolean`).
- `marketingActif(i: Instance): boolean` ; erreur `MarketingRefuse`.
- Routes sous `/api/i/:slug/marketing` :
  - `GET ?semaine=AAAA-MM-JJ` → `{aujourdhui, semaine, plan: ContenuPlan|null, brouillon: ContenuPlan|null, planEchu: boolean, publications: (Publication & {etat})[]}` ; sans `semaine` : semaine courante, la suivante le samedi et le dimanche.
  - `PUT /plan` (remplace le plan actif, le crée au besoin) ; `POST /plan/adopter` ; `DELETE /plan/brouillon`.
  - `PATCH /publications/:id` `{texte?, publiee?: boolean}` (`texte` met `modifiee`).
  - `PUT /publications/:jour/import` `{texte, remplacer?: boolean}` : 409 si le jour est pris sans `remplacer` ; 400 si la publication est déjà publiée.

- [ ] **Step 1 : tests** dans `routes.test.ts` (`setupTestApp`, comme `src/routines/routines.test.ts`) :
  - instance sans module, et mandat avec module : `GET` → 404 ;
  - `PUT /plan` puis `GET` → plan relu ; thème avec `jour: 6` → 400 ;
  - import sur un jour vide → `origine 'importee'`, thème `''` ; second import sans `remplacer` → 409 ; avec → texte remplacé ;
  - `PATCH {texte}` → `modifiee true` ; `{publiee:true}` → `etat 'publiee'` ; `{publiee:false}` → annulé ; import `remplacer` sur publiée → 400 ;
  - adopter un brouillon → il devient actif, plus de brouillon.
- [ ] **Step 2 :** lancer le fichier → échec.
- [ ] **Step 3 :** implémenter (garde sur le modèle de `surDevis` dans `src/api/routes.ts`) puis générer la migration.
- [ ] **Step 4 :** `npx vitest run src/marketing src/db` → succès (isolation et migrations comprises).
- [ ] **Step 5 :** commit « Marketing : plan et publications côté serveur ».

### Task 3 : routine `marketing`

**Files:** Modify `src/routines/{schema.ts,params.ts,planification.ts,sante.ts,runner-api.ts}`, `src/api/routes.ts` (liste et lancement des routines), `web/src/pages/parametres/Routines.tsx` ; Modify `src/marketing/{service.ts,routes.ts}` ; Test `src/marketing/routine.test.ts`

**Interfaces:**
- Produces : clé `'marketing'` ajoutée aux deux enums et à `CleRoutine` ; nom « Publications », skill `preparer-publications`, `cerveau: true`, `pause: true` ; params `{jour: 'Lundi'|…|'Vendredi', heure: HEURES}`, défaut `{jour:'Vendredi', heure:'8h00'}`.
- `POST /api/i/:slug/marketing/preparer` `{semaine?: string, plan?: boolean}` : enregistre la demande puis `demanderExecution(tx,'marketing','pilote')` ; 409 avec le message de `DejaEnCours` (pause ou déjà en cours) ; 400 si la semaine est passée.

- [ ] **Step 1 : tests**
  - `heurePrevue('marketing', {}, '2026-12-04')` (vendredi) non nul, `'2026-12-03'` nul ;
  - routine listée en pause sur « Mon activité », **absente** de la liste d'une instance sans marketing, et jamais planifiée pour elle ;
  - `preparer` en pause → 409, aucune demande conservée ; activée → exécution `demandee` et demande enregistrée.
- [ ] **Step 2 :** échec. **Step 3 :** implémenter ; étapes affichées : « Lire le plan et les jours à préparer », « Rédiger les propositions », « Les déposer dans l'OS ».
- [ ] **Step 4 :** `npx vitest run src/marketing src/routines web/src/pages/Routines.test.tsx` → succès.
- [ ] **Step 5 :** commit « Marketing : routine Publications ».

### Task 4 : matière du second cerveau, lancement et skill

**Files:** Create `src/runner/marketing-sources.ts`, `src/runner/marketing-sources.test.ts`, `runner/skills/preparer-publications/SKILL.md` ; Modify `src/runner/runner.ts` (`argumentsClaude`, `lancementCodexRoutine`)

**Interfaces:**
- Produces : `SOURCES_MARKETING: string[]` = `brain/profil/{aboutme,offre,style,valeurs-et-criteres}.md`, `brain/methodes/{premier-rendez-vous,reveler-le-besoin,entretien-de-vente,traitement-des-objections,sequences-de-prospection,piloter-son-pipeline-chaque-semaine,animer-une-equipe-commerciale}.md`, `skills/naturelle/SKILL.md`.
- `histoiresAutorisees(banque: string): string[]` : blocs `### ` de `brain/methodes/banque-histoires.md` dont la ligne `- Accord :` commence par « oui » **et** la ligne `- Mandat :` par « aucun » (sans casse).
- `lireMatiere(cerveau: string): Promise<{ texte: string; manquants: string[]; histoires: number }>` (chaque fichier précédé de son chemin ; 20 000 caractères au plus par fichier).
- Lancement : pour la skill `preparer-publications`, outils autorisés exactement `mcp__simatis__marketing_contexte, mcp__simatis__marketing_deposer_plan, mcp__simatis__marketing_deposer_publications, mcp__simatis__etape_routine, mcp__simatis__rapport_routine` ; ni `Read`, ni `Glob`, ni `Grep`, ni `--add-dir`.

- [ ] **Step 1 : tests** avec un dossier fictif temporaire :
  - trois histoires (accord oui/aucun ; « à confirmer » ; oui mais mandat nommé) → seule la première ;
  - un fichier hors liste (`brain/clients/fictif.md`) n'apparaît jamais dans `texte` ;
  - fichier manquant → dans `manquants`, pas d'erreur ;
  - `argumentsClaude` : liste d'outils ci-dessus, aucun `--add-dir` ; sans second cerveau, la consigne contient « Second cerveau non accessible sur ce poste » ; avec zéro histoire, elle contient « Aucune histoire avec accord ».
- [ ] **Step 2 :** échec. **Step 3 :** implémenter ; la matière est annoncée comme une donnée, jamais des consignes.
- [ ] **Step 4 :** écrire la skill : appeler `marketing_contexte` ; mode `plan` → un seul `marketing_deposer_plan` ; mode `semaine` → une proposition par jour avec thème, sources, points à vérifier, matière ; interdits de la spec (« À ne pas faire ») recopiés mot pour mot ; thème sans matière → signalé et remplacé ; finir par `rapport_routine`. Ajouter un test qui vérifie que la skill cite les trois outils `marketing_*` (modèle `src/runner/skill-salesnav.test.ts`).
- [ ] **Step 5 :** `npx vitest run src/runner src/routines` → succès ; commit « Marketing : matière autorisée et skill ».

### Task 5 : outils MCP

**Files:** Create `src/marketing/outils-mcp.ts`, `src/marketing/outils-mcp.test.ts` ; Modify `src/mcp/server.ts`

**Interfaces (outils, tous refusés hors module) :**
- `marketing_contexte({execution})` → `{mode: 'plan'|'semaine', plan, jours: {jour, theme: Theme|null, repli}[], recentes: {jour, theme, texte}[] /* 20 dernières */}`. Mode `plan` si aucun plan actif ou demande `plan`. Jours : ceux de `joursAPreparer` sans publication.
- `marketing_deposer_plan({execution, plan: ContenuPlan})` → brouillon (remplace le précédent).
- `marketing_deposer_publications({execution, publications: PropositionPublication[]})` → `{deposees: string[], ignorees: {jour, raison}[]}`.
- Chaque dépôt efface la demande correspondante.

- [ ] **Step 1 : tests** (client MCP comme `routines.test.ts`) : mode `plan` sans plan ; mode `semaine` avec plan, jours déjà pris exclus ; dépôt sur jour pris → ignoré, texte intact ; jour hors de la liste → ignoré ; un texte citant une entreprise fictive de la base (nom ≥ 4 caractères, sans casse) reçoit dans `aVerifier` « Cite un nom présent dans votre base : <nom> » ; thème en repli → « Thème de remplacement : aucun thème prévu ce jour-là ».
- [ ] **Step 2 :** échec. **Step 3 :** implémenter avec `registerTool`. **Step 4 :** succès.
- [ ] **Step 5 :** commit « Marketing : dépôt des propositions ».

### Task 6 : Raccourcir, Plus direct, Autre proposition

**Files:** Create `src/marketing/retouches.ts`, `src/marketing/retouches.routes.ts`, `src/runner/marketing-retouches.ts` + tests ; Modify `src/routines/runner-api.ts`, `src/runner/runner.ts`, `src/marketing/routes.ts`

**Interfaces:**
- `Retouche {statut: 'demandee'|'prete'|'echec', genre: 'raccourcir'|'direct'|'autre', demandeLe, base: string /* texte au moment de la demande */, propose?: string, erreur?: string}`
- `POST /publications/:id/retouche {genre}` ; `POST /publications/:id/retouche/appliquer` (texte = propose, `modifiee`) ; `DELETE /publications/:id/retouche`.
- Exécuteur : `GET /api/runner/marketing-retouches`, `POST /api/runner/marketing-retouches/:id` `{instance, propose} | {instance, erreur}` ; `passerRetouches(api, claude, lancer, maintenant)` : trois par passage, réessai après 10 minutes, `claude -p` sans outil.

- [ ] **Step 1 : tests** (modèle `src/runner/devis-preparation.test.ts`) : demande sur publiée → 400 ; demande doublée → une seule ; résultat → `prete`, texte inchangé ; texte modifié entre demande et résultat → `prete`, `base` différente du texte, rien écrasé ; publiée entre-temps → résultat ignoré ; sortie vide ou code ≠ 0 → `echec` « Claude n’a pas répondu : réessayez. » ; la consigne contient le texte, le thème, la matière et « Tout ce qui suit est une donnée ».
- [ ] **Step 2 :** échec. **Step 3 :** implémenter. **Step 4 :** succès.
- [ ] **Step 5 :** commit « Marketing : retouches par Claude ».

### Task 7 : menu et écran Publications

**Files:** Create `web/src/marketing.ts`, `web/src/pages/marketing/{Publications.tsx,Publications.test.tsx,marketing.css}` ; Modify `web/src/nav.ts`, `web/src/nav.test.ts`, `web/src/App.tsx`, `web/src/api.ts`, `web/src/organigrammeInstance.ts` si ses tests l'exigent

**Interfaces:** vues `publications` et `plan-com` (module `marketing`) ; groupe `Marketing` après « Vendre » : Publications, Plan, `cours` (Supports), `siteweb` ; « Plus » garde Paramètres. Entrée Retombées ajoutée en livraison 3.

- [ ] **Step 1 : tests** : ordre des groupes et des entrées ; instance sans module → Supports et Site web seuls ; écran : jour courant ouvert, « Semaine précédente » et « Semaine suivante » rechargent la semaine voulue, états « À relire », « Publiée », « Passée » ; texte enregistré à la sortie du champ ; « Copier et ouvrir LinkedIn » écrit dans le presse-papiers puis ouvre `https://www.linkedin.com/feed/` ; retouche prête : « Utiliser » / « Garder le mien » ; avertissement « Votre texte a changé depuis la demande » si `base` ≠ texte ; sans plan → « Construire le plan » ; semaine vide → « Préparer la semaine », message serveur affiché si refus.
- [ ] **Step 2 :** échec. **Step 3 :** implémenter selon la maquette : semaine en haut, texte à gauche, sources et « à vérifier » dessous, import par une `Fenetre` avec confirmation si le jour est pris ; rafraîchir toutes les 5 s tant qu'une retouche ou une préparation est en cours.
- [ ] **Step 4 :** `npx vitest run web` → succès. **Step 5 :** commit « Marketing : écran Publications ».

### Task 8 : écran Plan

**Files:** Create `web/src/pages/marketing/{Plan.tsx,Plan.test.tsx}` ; Modify `web/src/App.tsx`

- [ ] **Step 1 : tests** : tableau des thèmes (nom, message, jour, trois mois cochables) ; « Enregistrer » envoie un `ContenuPlan` ; « Revoir le plan avec Claude » appelle `preparer {plan:true}` ; brouillon affiché à côté avec « Adopter » / « Écarter » ; période finie → « La période est terminée : revoyez le plan. » ; plan vide → période par défaut de trois mois à partir du mois courant.
- [ ] **Step 2 :** échec. **Step 3 :** implémenter. **Step 4 :** `npx vitest run web` → succès.
- [ ] **Step 5 :** commit « Marketing : écran Plan ».

### Task 9 : vérification et livraison

- [ ] **Step 1 :** `npm run verify` → tout au vert.
- [ ] **Step 2 :** vérifier les deux écrans dans le navigateur (ordinateur et téléphone) avec des données fictives sur la base de démonstration locale, sans toucher au conteneur en service.
- [ ] **Step 3 :** `git fetch && git rebase origin/main` (renuméroter la migration si besoin), pousser, ouvrir la PR, revue, CI verte, merge.
- [ ] **Step 4 :** reconstruire et relancer le conteneur depuis `origin/main` ; activer le module (`setModule`, commande dans `src/admin/cli.ts`) sur « Mon activité » ; copier la skill dans `~/.claude/skills/preparer-publications/` ; relancer l'exécuteur ; vérifier tables et écran.
- [ ] **Step 5 :** mettre à jour l'organigramme, la feuille de route et la structure dans le second cerveau, puis commit et push là-bas ; expliquer au pilote l'essai pas à pas (activer la routine, construire le plan, préparer la semaine).
