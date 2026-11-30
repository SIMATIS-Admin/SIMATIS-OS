# Version essentielle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Livrer une version allégée de l'OS, activable espace par espace, installable à vide sur un autre Mac.

**Architecture:** Le module d'instance `essentiel` (mécanisme `instance:module` existant, aucune migration) est lu dans `App.tsx` et diffusé par un contexte React ; les écrans y lisent leurs libellés. Côté serveur, une variable `DEMO` désactive le chargement des démos.

**Tech Stack:** TypeScript, React, Fastify, Vitest, Docker Compose.

**Spec:** `docs/superpowers/specs/2026-11-30-version-essentielle-design.md`

## Global Constraints

- Un espace sans le module `essentiel` ne change en rien : les tests existants passent sans modification (hors `config.test.ts`).
- Libellés exacts : « À traiter », « Prospection », « pas encore connectée ».
- Les valeurs enregistrées ne changent pas : le canal reste `SalesNav` en base, la vue reste `cockpit`, la route `radar/ouvrir/salesnav`.
- Les textes produits par le serveur (journal, bilans de routine) ne sont pas renommés.
- Dépôt public : données de test et notice fictives, aucun nom réel.
- Aucune migration, aucune nouvelle dépendance.
- Travailler dans `~/Simatis-OS-worktrees/version-essentielle` (`npm ci` d'abord) ; `npm run verify` avant chaque commit.

## Review Focus

- Passage d'un espace essentiel à un espace complet sans recharger : console, boutons IA, thème et « Pas à pas » reviennent, les libellés redeviennent « Inbox » et « SalesNav » (tâche 2).
- Thème enregistré alors que le sélecteur est masqué : il reste appliqué à l'ouverture directe (tâche 2).
- Chiffres de prospection en cours de chargement : ne pas afficher « pas encore connectée » avant la réponse (tâche 3).
- Activité sur 7 jours mais rien aujourd'hui : la ligne montre les chiffres, pas « pas encore connectée » (tâche 3).
- `DEMO` vide dans `.env` : comportement actuel, les démos sont chargées (tâche 1).

---

### Task 1: Démarrage sans démos

**Files:**

- Modify: `src/config.ts`, `src/server.ts:68`, `.env.example`, `compose.yaml` (service `app`)
- Test: `src/config.test.ts`, `src/compose.test.ts`

**Interfaces:**

- Produces: `Config.demo: boolean` (variable `DEMO`, `off` | `on`, vide = `on`).

- [ ] **Step 1: Tests** — ajouter `demo: true` à l'objet attendu par `applies defaults…`, puis :

```ts
it('DEMO=off coupe les démos, vide ou on les garde, autre valeur refusée', () => {
  expect(loadConfig({ ...BASE, DEMO: 'off' }).demo).toBe(false);
  expect(loadConfig({ ...BASE, DEMO: '' }).demo).toBe(true);
  expect(loadConfig({ ...BASE, DEMO: 'on' }).demo).toBe(true);
  expect(() => loadConfig({ ...BASE, DEMO: 'non' })).toThrow(/DEMO/);
});
```

Dans `compose.test.ts` : « transmet DEMO au conteneur » : `.env.example` contient la ligne `DEMO=` et `compose.yaml` contient `DEMO: ${DEMO:-}`.

- [ ] **Step 2:** `npx vitest run src/config.test.ts src/compose.test.ts` — attendu : échec.
- [ ] **Step 3:** Déclarer `DEMO` comme `VMA_RELANCE_AUTO` ; dans `prepareDatabase`, n'appeler `seedDemoIfEmpty` que si `config.demo`. La commande `demo:seed` reste inchangée. Commentaire de `.env.example` : « Démos fictives chargées dans une base vide : on (défaut) ou off. »
- [ ] **Step 4:** Mêmes tests au vert, puis `npm run verify`.
- [ ] **Step 5:** Commit « Démarrage possible sans les démos (DEMO=off) ».

### Task 2: Écran allégé

**Files:**

- Create: `web/src/shell/essentiel.ts`, `web/src/App.essentiel.test.tsx`
- Modify: `web/src/App.tsx`, `web/src/shell/Barre.tsx`

**Interfaces:**

- Produces, dans `web/src/shell/essentiel.ts` :

```ts
export const MODULE_ESSENTIEL = 'essentiel';
export const EssentielContext: React.Context<boolean>; // défaut false
export function useLibelles(): {
  essentiel: boolean;
  boite: string; // 'Inbox' | 'À traiter'
  aBoite: string; // "à l'Inbox" | 'à « À traiter »'
  deBoite: string; // "l'Inbox" | '« À traiter »'
  dansBoite: string; // 'dans l’Inbox' | 'dans « À traiter »'
  prospection: string; // 'SalesNav' | 'Prospection'
};
```

- [ ] **Step 1: Tests** dans `App.essentiel.test.tsx`, sur le modèle de `App.ambiance.test.tsx`, avec deux instances fictives `leger` (`modules: ['essentiel']`) et `complet` (`modules: []`), et les mocks `Console` → `<p>Console</p>`, `EngagementIA` → `<p>IA</p>` :
  - « masque console, IA, thème et pas à pas » : sur `#/leger/cockpit`, `queryByText('Console')`, `queryByText('IA')`, `queryByLabelText(/^Ambiance/)` et `queryByRole('button', { name: 'Pas à pas' })` sont nuls ; le bouton `Ajouter une entrée à « À traiter »` et la recherche globale sont présents.
  - « les rend en revenant sur un espace complet » : navigation vers `#/complet/cockpit` : les quatre reviennent, le bouton d'ajout reprend `Ajouter une entrée à l'Inbox`.
  - « applique le thème mémorisé sans sélecteur » : `localStorage` à `mont-blanc-hiver`, ouverture de `#/leger/cockpit` : `document.documentElement.dataset.ambiance === 'mont-blanc-hiver'`.
  - même masquage sur `#/leger/portefeuille` (pas de sélecteur de thème).
- [ ] **Step 2:** `npx vitest run web/src/App.essentiel.test.tsx` — attendu : échec.
- [ ] **Step 3:** Dans `App`, `essentiel = current.modules.includes(MODULE_ESSENTIEL)` ; envelopper l'application dans `EssentielContext.Provider`. Ne pas monter `Console`, `EngagementIA`, `Ambiance` (dans `App` et dans `Barre`) ni le bouton « Pas à pas ». En mode essentiel, un `useLayoutEffect` pose `dataset.ambiance = lireAmbiance()` (placé avant les retours anticipés de `App`).
- [ ] **Step 4:** Tests au vert, puis `npm run verify`.
- [ ] **Step 5:** Commit « Module essentiel : écran allégé ».

### Task 3: Nouveaux libellés

**Files:**

- Modify: `web/src/pages/Cockpit.tsx`, `Inbox.tsx`, `FicheRdv.tsx`, `RendezVous.tsx`, `AlerteSignaux.tsx`, `BarreSalesnav.tsx`, `RadarAffaires.tsx`, `radar/SalesnavRadar.tsx`, `radar/AjoutRadar.tsx`
- Test: `web/src/pages/Cockpit.test.tsx`, `Inbox.test.tsx`, `RadarAffaires.test.tsx`, `radar/SalesnavRadar.test.tsx`

**Interfaces:**

- Consumes: `EssentielContext`, `useLibelles()` (tâche 2).

Règles de remplacement en mode essentiel :

- Tout « Inbox » visible ou lu par un lecteur d'écran dans ces fichiers prend la forme de `useLibelles()` qui convient (ex. `Mettre à jour « À traiter »`, `Ajouter à « À traiter »`).
- Bandeau du cockpit : titre « À traiter », compteur « 3 en attente » ou « Rien en attente » (évite « À traiter : 3 à traiter »).
- Tout « SalesNav » affiché devient « Prospection », y compris le libellé du canal (filtres, listes de choix avec `value="SalesNav"`, repère du dessin).

- [ ] **Step 1: Tests**, chacun rendu dans `<EssentielContext.Provider value>` :
  - Cockpit : région et fenêtre nommées `À traiter` ; texte `3 en attente`, puis `Rien en attente` à zéro.
  - Cockpit, prospection : lien `Activité Prospection du jour` ; indicateurs rejetés → contient `pas encore connectée` ; `semaine` tout à zéro → idem ; `jour` à zéro et `semaine.demande_envoyee = 4` → contient `4 sur 7 jours` et pas `pas encore connectée` ; promesse jamais résolue → aucun lien.
  - Inbox : boutons `Mettre à jour « À traiter »` et `Ajouter à « À traiter »` ; aucun texte ne contient `Inbox`.
  - RadarAffaires : bouton `Prospection · 0` ; aucun texte ne contient `SalesNav` ; l'option choisie pour ce canal garde la valeur `SalesNav`.
  - SalesnavRadar : région `Prospection`, statistiques `Statistiques Prospection`.
- [ ] **Step 2:** Lancer ces quatre fichiers — attendu : les nouveaux tests échouent, les anciens passent.
- [ ] **Step 3:** Appliquer les règles. `BarreSalesnav` distingue « chargement » (`undefined`, rien d'affiché) et « indisponible » (`null`) ; en mode essentiel, `null` ou somme de `semaine` nulle affiche le lien avec « pas encore connectée » à la place des chiffres et du quota.
- [ ] **Step 4:** Tests au vert ; `git grep -nE "Inbox|SalesNav" -- web/src/pages` pour confirmer qu'il ne reste en dur que des écrans fermés à un espace essentiel (Devis, Diagnostic, Partenaires, Site web, Feuille de route) ; `npm run verify`.
- [ ] **Step 5:** Commit « Module essentiel : « À traiter » et « Prospection » ».

### Task 4: Notice d'installation et contrôle réel

**Files:**

- Modify: `docs/EXPLOITATION.md` (nouvelle section « Installer un poste en version essentielle »), `README.md` (`instance:module` cite `essentiel`)

**Interfaces:**

- Consumes: `DEMO=off` (tâche 1), module `essentiel` (tâches 2 et 3).

- [ ] **Step 1:** Écrire la notice pour une personne non développeuse : installer et lancer Docker Desktop ; télécharger le code (bouton « Download ZIP » ou `git clone`) ; copier `.env.example` en `.env` et remplir `POSTGRES_PASSWORD`, `APP_DB_PASSWORD`, `RESTIC_PASSWORD` (`openssl rand -hex 24`, trois valeurs différentes, la dernière rangée dans un gestionnaire de mots de passe), `DEMO=off` ; `docker compose up -d --build` ; puis

```bash
docker compose exec app node dist/admin/main.js instance:create --slug mon-activite --nom "Mon activité" --type propre
```

```bash
docker compose exec app node dist/admin/main.js instance:module --slug mon-activite --module essentiel --on
```

ouvrir http://localhost:4300. Ajouter : mise à jour, arrêt et relance, sauvegarde (renvoi à la section existante), interdiction de `down -v`.

- [ ] **Step 2:** Suivre la notice telle quelle sur une base vide, dans un projet Compose séparé (`-p essai-essentiel`, `APP_PORT=4399`, `DB_PORT=5499`), sans toucher au conteneur actif. Attendu : un seul espace, aucune démo.
- [ ] **Step 3:** Dans le navigateur sur ce port : cockpit, fenêtre « À traiter » (ajout d'une entrée), Radar et sous-section Prospection ; ordinateur et mobile ; aucune erreur dans la console du navigateur.
- [ ] **Step 4:** Arrêter l'essai et supprimer ses seuls volumes (`docker compose -p essai-essentiel down -v` : projet jetable créé à l'étape 2 ; vérifier le nom du projet avant de lancer, demander confirmation au pilote).
- [ ] **Step 5:** `npm run verify`, commit « Notice d'installation d'un poste en version essentielle ».

Après la tâche 4 : livraison selon `AGENTS.md` (rebase, PR, revue, CI verte, merge, conteneur reconstruit, second cerveau à jour).
