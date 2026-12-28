# Routines fiables : plan

> Exécuté dans la session (superpowers:executing-plans), tests écrits d'abord.

**But :** une routine qui ne peut pas partir attend ; une routine interrompue repart ; un échec affiché est un vrai échec, avec le geste à faire.

**Conception :** `docs/superpowers/specs/2026-12-28-routines-fiables-design.md`.

**Architecture :** le serveur garde les règles (attente, fermeture, nouvel essai, rien à faire). L'exécuteur ne fait que constater l'état du Mac et de Claude, et l'annonce avec son signe de vie. L'affichage lit un bilan calculé par le serveur.

## Contraintes

- Dépôt public : données fictives seulement ; la sortie de Claude ne quitte jamais le Mac.
- SalesNav n'est jamais relancé ni différé.
- Un ancien exécuteur doit continuer de marcher avec le nouveau serveur : tous les nouveaux champs sont facultatifs.
- Exécutions sans `cause` : affichées, jamais refaites.

## Points de vigilance (chacun a son test)

- Liste de demandes identique après un refus de prise (409) : la série avance, elle ne boucle pas.
- Demande du pilote ouverte juste avant minuit : pas fermée à 0 h 00.
- Exécution prise à l'instant, absente du signe de vie parti juste avant : pas fermée.
- Lancement du pilote après un échec de la planification : pas de nouvel essai.
- Sortie de Claude qui parle de « limit » alors que la routine a réussi : aucune conséquence.

## PR 1 : serveur et exécuteur (`feature/routines-fiables`)

### 1. Causes et fin d'exécution (`src/routines/schema.ts`, `service.ts`, `outils-mcp.ts`, `src/mcp/server.ts`)

- `type CauseExecution = 'mac' | 'interrompue' | 'arret' | 'skill' | 'engagement' | 'connexion' | 'rien'` ; `Rapport.cause?`.
- `terminerExecution(tx, id, rapport, par, abouti?: boolean)` ; `echouerExecution(tx, id, message, par, cause?)`.
- `remettreEnAttente(tx, id): Promise<Execution>` : `en_cours` → `demandee`, sans début ni étapes ; sans effet sur une exécution fermée.
- `rapport_routine` : `abouti: z.boolean().optional()`.
- Tests : remarque avec travail fait → `terminee` ; rien de fait → `echouee` ; `abouti: false` → `echouee` ; connexion manquante → cause `connexion`.

### 2. Attente, fermeture, nouvel essai (`service.ts`, `planification.ts`)

- `abandonnerNonPrises` : la veille et plus d'une heure (cause `mac`), SalesNav à 15 minutes.
- `DELAI_EXECUTION_MS = 70 * 60_000`, cause `interrompue`.
- `fermerOrphelines(db, enMain: string[], maintenant)` : toutes les instances, marge `MARGE_PRISE_MS = 2 * 60_000`.
- `reprendre(tx, debutJour, maintenant)` : `DELAI_ESSAI_MS = 5 * 60_000`, `ESSAIS_MAX = 3` (premier compris).

### 3. Rien à faire (`src/routines/prealable.ts`, `planification.ts`, `outils-mcp.ts`)

- `tachesDeRelance(tx, { canaux, retardMaxJours, jour })` : partagé avec l'outil `taches_du_jour`.
- `prealable(tx, cle, instance, jour): Promise<{ cause: 'rien' | 'connexion'; texte: string } | null>`.
- `noterSansLancer(tx, cle, { cause, texte })` dans `service.ts`.

### 4. Interface de l'exécuteur (`runner-api.ts`, `sante.ts`, migration `postes.etat`)

- `POST presence` : `enMain?: string[]`, `etat?: EtatPoste`.
- `GET demandes` : pilote d'abord, puis par date ; `absentes: ('messagerie' | 'agenda')[]`.
- `POST executions/:id/fin` : `cause?`, `remettre?: boolean`.
- `sante.ts` : contrôle « Claude est connecté », contrôle « Dernier passage ».

### 5. Exécuteur (`src/runner/runner.ts`, `src/runner/poste.ts`, `arret.ts`)

- `poste.ts` : `macEveille(lire)`, `lireConnexion(lire)`, `suivreEtat()` (état de Claude et exécutions en main).
- `arret.ts` : `causeArret(sortie: string): 'deconnecte' | 'limite' | 'reseau' | null`.
- `lancerProcessus(commande, args, cwd, env, options)` : `delaiMs`, `surSortie`, `surveillerVeille` ; codes 124 (délai) et 125 (veille) ; `caffeinate` sur macOS.
- `tour` : relit la liste après chaque routine ; `battement(opts)` toutes les 30 s dans `main`.

### 6. Textes du nettoyage et de la console (`params.ts`, `src/console/service.ts`)

## PR 2 : affichage (`feature/routines-visibles`)

### 7. Bilan (`src/routines/bilan.ts`, `src/api/routes.ts`)

- `bilanRoutines(db, instance, maintenant)` → `{ jour, blocage, enAttente, echecs, espaces }` ; `GET /api/i/:slug/routines/bilan`.

### 8. Reconnecter Claude (`src/routines/reconnexion.ts`, `runner-api.ts`, `runner.ts`)

- `POST /api/i/:slug/routines/reconnecter` ; réponse du signe de vie : `{ ok, reconnecter }` ; demande valable 2 minutes, servie une fois.

### 9. Écrans (`web/src/pages/cockpit/Aujourdhui.tsx`, `web/src/pages/parametres/Matin.tsx`, `Routines.tsx`)

- Alerte en tête, relue toutes les 30 secondes tant qu'un blocage dure.
- Tableau « Ce matin » ; bandeau véridique ; vérification à 1440, 1024 et 375 px.
