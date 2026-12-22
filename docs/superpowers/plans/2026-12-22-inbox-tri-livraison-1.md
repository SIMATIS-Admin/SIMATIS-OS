# Inbox, livraison 1 : sans suite, sélection multiple, actions groupées — plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Marc sélectionne plusieurs entrées de l'Inbox et les classe sans suite, les marque traitées ou change leur priorité ou leur échéance en un geste, avec annulation.

**Architecture:** Un nouveau statut `sans_suite` sur `sujets` (colonne texte sans contrainte en base : aucune migration). Un service `appliquerLot` qui répartit les identifiants par espace du périmètre et applique une action par transaction d'espace. Une route unique `POST /api/i/:slug/inbox/lot`. À l'écran, la case de chaque ligne devient une sélection et une barre d'actions apparaît.

**Tech Stack:** TypeScript, Fastify, Drizzle (PostgreSQL, RLS par instance), zod, React, vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-inbox-tri-assistant-design.md`

## Global Constraints

- Données fictives uniquement dans les tests et les exemples (dépôt public).
- Interface et documentation en français ; aucun emoji ; charte et classes CSS existantes.
- Aucun envoi, aucune écriture vers un système tiers dans cette livraison : pas de création de tâche en lot (reportée à la livraison 2).
- Une entrée `a_valider` (proposition) ne se traite jamais en lot : elle se décide sur son écran.
- Une entrée `sans_suite` n'est jamais reportée dans le second cerveau.
- Aucune migration, aucun changement de `package.json`.
- `npm run verify` vert avant chaque commit ; jamais `git add -A`.

## Review Focus

1. Lot qui mélange des entrées de plusieurs espaces depuis Mon activité : chaque entrée est modifiée dans son espace, aucune n'est perdue.
2. Entrée déjà traitée par ailleurs entre la sélection et le clic : elle est refusée avec sa raison, les autres passent.
3. Proposition `a_valider` glissée dans la sélection : refusée, jamais classée.
4. Entrée classée sans suite puis vue par la routine Inbox : absente du report au second cerveau, et sa clé reste prise (elle ne revient pas).
5. Annulation après un lot : seules les entrées effectivement modifiées par ce lot reviennent à traiter.

---

### Task 1 : statut « sans suite » et report au second cerveau

**Files:**
- Modify: `src/inbox/schema.ts` (ligne 39), `src/inbox/report.ts` (condition ligne 44), `src/inbox/service.ts` (`FiltreInbox`, `FILTRES_INBOX`, `condition`, tri), `web/src/api.ts` (type `SujetVue.statut`)
- Test: `src/inbox/report.test.ts`, `src/inbox/service.test.ts`

**Interfaces:**
- Produces: `STATUTS_SUJET = ['a_traiter', 'tache', 'traite', 'sans_suite']` ; filtre `'sans_suite'` dans `FiltreInbox` et `FILTRES_INBOX` ; `listInbox(db, instance, 'sans_suite')` rend les entrées sans suite, triées par `traiteAt` décroissant. Le filtre `'traites'` reste `['tache', 'traite']`.

- [ ] **Step 1 : tests qui échouent.** Dans `report.test.ts` : « une entrée sans suite n'est pas à reporter » : déposer une entrée, la passer en `sans_suite` par une mise à jour directe (`traiteAt` renseigné), attendre que `sujetsTraites(tx)` ne la contienne pas. Dans `service.test.ts` : « le filtre sans suite ne rend que les entrées sans suite » et « les traités ne contiennent pas les sans suite ».
- [ ] **Step 2 :** `npx vitest run src/inbox/report.test.ts src/inbox/service.test.ts` : échec attendu sur ces trois tests.
- [ ] **Step 3 : code.** Ajouter le statut ; dans `report.ts`, remplacer `ne(sujets.statut, 'a_traiter')` par `inArray(sujets.statut, ['tache', 'traite'])` ; dans `condition`, `if (filtre === 'sans_suite') return eq(sujets.statut, 'sans_suite')` ; `listInbox` trie par `parTraitement` pour `traites` et `sans_suite`. Vérifier par `grep -rn "statut" src/cockpit src/inbox` qu'aucun autre lecteur ne traite « différent de à traiter » comme « traité ».
- [ ] **Step 4 :** mêmes tests verts, puis `npm run verify`.
- [ ] **Step 5 :** commit « Inbox : statut sans suite, hors report au second cerveau ».

### Task 2 : service `appliquerLot`

**Files:**
- Create: `src/inbox/lot.ts`
- Test: `src/inbox/lot.test.ts`

**Interfaces:**
- Consumes: `perimetre`, `withInstance`, `sujets`, `logEvent`, `PRIORITE_MIN`, `PRIORITE_MAX`.
- Produces:

```ts
export type ActionLot =
  | { action: 'sans_suite' }
  | { action: 'traite' }
  | { action: 'a_traiter' }
  | { action: 'modifier'; echeance?: Date | null; priorite?: number };
export type ResultatLot = { faits: string[]; refuses: { id: string; raison: string }[] };
export const LOT_MAX = 200;
export async function appliquerLot(
  db: Executor, instance: Instance, ids: string[], action: ActionLot,
): Promise<ResultatLot>;
```

Règles, par entrée (verrouillée `for update`, comme `charger` de `service.ts`) :

| Cas | Résultat |
| --- | --- |
| introuvable dans tout le périmètre | refusée, « Entrée introuvable. » |
| type `a_valider` | refusée, « Validez ou écartez la proposition. » |
| `sans_suite` ou `traite` sur une entrée qui n'est pas `a_traiter` | refusée, « Entrée déjà traitée. » |
| `a_traiter` sur une entrée déjà `a_traiter` | refusée, « Entrée déjà à traiter. » |
| `sans_suite` / `traite` | statut, `traiteAt = now`, `traitePar = 'pilote'` |
| `a_traiter` | comme `remettreATraiter` : `traiteAt`, `traitePar`, `reporteAt` à null ; la tâche liée reste |
| `modifier` | `echeance` et `priorite` fournis seulement, quel que soit le statut |

Identifiants dédoublonnés. Un seul `logEvent` par espace touché (« Lot Inbox : n entrées classées sans suite », détails : les identifiants).

- [ ] **Step 1 : tests qui échouent** (`lot.test.ts`, sur le modèle de `service.test.ts`, deux espaces fictifs dont un agrégé par Mon activité) :
  - `classe plusieurs entrées sans suite` : 3 entrées, `faits` = 3, statut `sans_suite`, `compterInbox` baisse de 3.
  - `répartit un lot entre les espaces du périmètre` (Review Focus 1).
  - `refuse une entrée déjà traitée et applique les autres` (Review Focus 2).
  - `refuse une proposition à valider` (Review Focus 3).
  - `remet à traiter les seules entrées données` (Review Focus 5) : classer 3, annuler 2, la troisième reste `sans_suite`.
  - `modifie priorité et échéance sans toucher au statut`.
  - `une entrée sans suite garde sa clé` (Review Focus 4) : `deposerSujet` avec la même clé rend « existant ».
  - `signale un identifiant inconnu`.
- [ ] **Step 2 :** `npx vitest run src/inbox/lot.test.ts` : échec (module absent).
- [ ] **Step 3 :** écrire `appliquerLot`. Pour chaque espace de `perimetre(db, instance)`, une transaction `withInstance` qui charge les identifiants encore non trouvés ; un identifiant trouvé nulle part finit dans `refuses`.
- [ ] **Step 4 :** tests verts, `npm run verify`.
- [ ] **Step 5 :** commit « Inbox : actions en lot (service) ».

### Task 3 : route `POST /api/i/:slug/inbox/lot`

**Files:**
- Modify: `src/api/routes.ts` (à côté de `/inbox/compteur`), `web/src/api.ts`
- Test: `src/inbox/lot.routes.test.ts` (modèle : `repondre.routes.test.ts`)

**Interfaces:**
- Consumes: `appliquerLot`, `LOT_MAX`.
- Produces: corps `{ ids: uuid[] (1 à LOT_MAX), action: 'sans_suite' | 'traite' | 'a_traiter' | 'modifier', echeance?: ISO | null, priorite?: 1..5 }`, schéma zod strict ; `modifier` exige `echeance` ou `priorite`. Réponse 200 `ResultatLot` ; 400 « Lot invalide ». Côté web : `lotInbox(slug: string, ids: string[], action: LotAction): Promise<ResultatLot>` et les types `LotAction`, `ResultatLot`.

- [ ] **Step 1 : tests qui échouent** : 200 avec `faits` ; 400 pour liste vide, plus de 200 identifiants, action inconnue, `modifier` sans champ, priorité 6 ; 401/403 selon la garde existante des routes d'instance.
- [ ] **Step 2 :** échec constaté.
- [ ] **Step 3 :** route et fonction web.
- [ ] **Step 4 :** tests verts, `npm run verify`.
- [ ] **Step 5 :** commit « Inbox : route des actions en lot ».

### Task 4 : écran, sélection et barre d'actions

**Files:**
- Create: `web/src/pages/inbox/BarreLot.tsx`, `web/src/pages/inbox/BarreLot.test.tsx`
- Modify: `web/src/pages/Inbox.tsx` (`Ligne`, liste des filtres, état de sélection, `Detail`), `web/src/pages/Inbox.test.tsx`, la feuille de style qui porte `.inbox-item`

**Interfaces:**
- Consumes: `lotInbox`, `ResultatLot`.
- Produces: `BarreLot({ nombre, total, onAction, onToutSelectionner, onVider })` où `onAction(a: LotAction)`.

Comportement :
- La case d'une ligne ne marque plus « traité » : elle sélectionne (libellé accessible « Sélectionner »). Les propositions `a_valider` gardent une case vide.
- Dès une entrée sélectionnée, la barre s'affiche au-dessus de la liste : « n sélectionnées », boutons « Traité », « Sans suite », « Priorité » (1 à 5), « Échéance » (date), « Tout sélectionner (total) », « Désélectionner ». « Tout sélectionner » prend les entrées visibles avec le filtre courant.
- Après une action : message « n entrées classées sans suite. » avec un bouton « Annuler » qui rappelle `lotInbox` avec `a_traiter` sur les seuls `faits` ; si des entrées sont refusées, « m non modifiées » et la première raison. « Annuler » n'est proposé que pour « Traité » et « Sans suite », et disparaît à l'action suivante ou au changement de filtre.
- La sélection se vide après une action, au changement de filtre ou de mandat. Elle n'existe pas en mode pas à pas ni dans les filtres « Traités » et « Sans suite ».
- Nouveau filtre « Sans suite » après « Traités » ; chaque ligne y propose « Remettre à traiter », comme dans « Traités ».
- Dans le détail d'une entrée à traiter : bouton « Sans suite » à côté de « Traité » (lot d'un seul identifiant).

- [ ] **Step 1 : tests qui échouent.** `BarreLot.test.tsx` : affiche le nombre, chaque bouton appelle `onAction` avec la bonne action, priorité hors 1 à 5 impossible. `Inbox.test.tsx` : cocher deux lignes puis « Sans suite » appelle `lotInbox` avec les deux identifiants ; « Annuler » rappelle avec `a_traiter` et les `faits` ; cocher une ligne n'appelle plus `marquerSujetTraite` ; le filtre « Sans suite » est présent.
- [ ] **Step 2 :** `npx vitest run web/src/pages/Inbox.test.tsx web/src/pages/inbox/BarreLot.test.tsx` : échec.
- [ ] **Step 3 :** composant et branchement.
- [ ] **Step 4 :** tests verts, `npm run verify`.
- [ ] **Step 5 :** vérification dans le navigateur sur l'espace de démonstration (sélection, sans suite, annulation, filtre), captures à l'appui.
- [ ] **Step 6 :** commit « Inbox : sélection multiple et actions groupées ».

### Task 5 : livraison

- [ ] `git fetch && git rebase origin/main && npm run verify`.
- [ ] PR, revue de code, CI verte, merge, reconstruction sur `simatis-mini`.
- [ ] Second cerveau : organigramme, feuille de route, journal de structure, `log.md` ; commit et push du dépôt privé.
- [ ] Suppression du worktree et de la branche locale.
