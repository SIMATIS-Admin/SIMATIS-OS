# Relais SIMATIS, lot 2 : la connexion « client ». Plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Une instance SIMATIS OS peut se relier à un CRM client par le relais, en connexion de type « client » : les étapes du client s'appliquent, rien ne part chez lui sans l'accord de Marc, et l'instance n'a pas d'autre chemin.

**Architecture:** Un champ `mode` (`partenaire` par défaut, ou `client`) sur la connexion et sur l'invitation. Un nouveau fichier `src/partenaires/mode-client.ts` porte les règles propres au mode client ; `service.ts`, `synchro.ts` et `routes.ts` ne font que l'appeler. Le mode `partenaire` ne change pas.

**Tech Stack:** TypeScript, Fastify, Drizzle (Postgres), React, Vitest, `os-agents-relay` (relais simulé dans les tests).

**Spec:** `docs/superpowers/specs/2026-11-28-relais-simatis-design.md` (lot 2)

## Global Constraints

- Tout nom, toute valeur de test est fictif.
- Aucun envoi réel : double verrou inchangé (`REAL_WRITES` et interrupteur de l'instance).
- Le mode `partenaire` se comporte exactement comme avant : les tests existants de `src/partenaires/` passent sans modification.
- Le mode client n'existe que sur une instance de type `mandat` (règle existante `PORTEURS_PARTENAIRES`).
- Une instance en mode client n'a **aucun autre** partenaire actif, et aucun CRM branché (`connexions.kind = 'crm'`, quel que soit le fournisseur).
- La qualification des affaires n'est pas partagée par défaut (`VOIT_DEFAUT` inchangé).
- Les adresses du relais restent globales (`RELAIS_URL`) : ce lot ne touche pas à l'adresse. Une vraie connexion client en production attend donc la bascule (lot 2 bis).
- Migrations : numéro suivant celui de `origin/main` au moment de la génération, via `npm run db:generate`, jamais à la main. Rebaser et renuméroter si un autre merge a pris le numéro.
- Interface en français.

## Review Focus

- Un client supprime une étape qu'une affaire utilise encore : l'affaire reste listée, sans erreur (tâche 3).
- Deux invitations « client » créées coup sur coup : la seconde est refusée (tâche 2).
- Une connexion client coupée libère l'instance : une nouvelle invitation est acceptée (tâche 2).
- Confirmer l'envoi deux fois, ou sur une connexion « partenaire » : refus clair, rien ne change (tâche 4).
- Des fiches venues du client ne comptent jamais comme « fiches locales à confirmer » (tâche 4).

---

### Task 1: Le type de connexion

**Files:**
- Modify: `src/partenaires/schema.ts` (colonnes `partenaires.mode`, `invitationsPartenaires.mode`)
- Modify: `src/partenaires/service.ts` (`inviter`, `enregistrerPartenaire`, `recevoirConnexion`)
- Modify: `src/partenaires/routes.ts` (corps de `POST /api/i/:slug/partenaires/invitations`, `vue`)
- Create: `drizzle/<numéro>_relais_mode_client.sql` (généré)
- Test: `src/partenaires/mode-client.test.ts` (créé ici, complété par les tâches suivantes)

**Interfaces:**
- Produces: `export const MODES_CONNEXION = ['partenaire', 'client'] as const; export type ModeConnexion`; `inviter(db, instance, email, deps, par, mode: ModeConnexion = 'partenaire')` ; la ligne `partenaires` créée à l'acceptation porte le `mode` de l'invitation ; `vue(p)` expose `mode`.

- [ ] **Step 1: Write the failing test** (montage du fichier `partenaires.test.ts` : base de test, relais simulé, instance de type `mandat`) :

```ts
it("crée une connexion de type client quand l'invitation l'était", ...)
// inviter(..., 'client'), le client fictif accepte le lien, un tour de relève :
// la ligne partenaires a mode === 'client' ; l'invitation a mode === 'client'.
it('une invitation sans type donne une connexion de type partenaire', ...)
it("l'API accepte { mode: 'client' } et le renvoie dans la vue", ...)
it("refuse un mode inconnu (400)", ...)
```

- [ ] **Step 2:** Run `npx vitest run src/partenaires/mode-client.test.ts`. Expected: FAIL (colonne et paramètre absents).
- [ ] **Step 3:** Ajouter les colonnes (texte, énumération `MODES_CONNEXION`, défaut `partenaire`, non nul), faire passer le mode de l'invitation à `enregistrerPartenaire` dans `recevoirConnexion` (lecture de l'invitation par son code), l'exposer dans `vue`, valider `mode` dans le corps de la route avec zod. Générer la migration avec `npm run db:generate`.
- [ ] **Step 4:** Run `npx vitest run src/partenaires`. Expected: PASS, anciens tests compris.
- [ ] **Step 5:** Commit.

### Task 2: Un seul chemin par instance

**Files:**
- Create: `src/partenaires/mode-client.ts`
- Modify: `src/partenaires/service.ts` (`inviter`, `rejoindre`)
- Test: `src/partenaires/mode-client.test.ts`

**Interfaces:**
- Consumes: `ModeConnexion`, `inviter` de la tâche 1.
- Produces: `verifierChemin(tx: Tx, mode: ModeConnexion): Promise<void>` ; lève `PartenaireRefuse` avec un message en français.

- [ ] **Step 1: Write the failing tests** :

```ts
it('refuse une invitation client si un CRM est branché', ...)          // connexion crm-os puis hubspot
it('refuse une invitation client si un partenaire est actif', ...)
it('refuse une invitation partenaire ou un lien collé si un client est actif', ...)
it('refuse une seconde invitation client en attente', ...)             // deux appels successifs : le second échoue
it("accepte une nouvelle invitation client une fois la connexion coupée", ...)
it('refuse le mode client sur une instance qui n’est pas un mandat', ...)
```

Chaque refus : le message dit pourquoi (CRM branché, partenaire actif, client déjà relié, invitation déjà en attente) et rien n'est envoyé au relais (appels relais simulé inchangés).

- [ ] **Step 2:** Run `npx vitest run src/partenaires/mode-client.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implémenter `verifierChemin` (lecture des partenaires actifs, des invitations en attente non expirées et de `connexions` de type `crm`) et l'appeler au début de `inviter` (avant tout appel au relais) et de `rejoindre`. Les deux invitations simultanées : la vérification et l'insertion se font dans la même transaction, sous verrou de l'instance.
- [ ] **Step 4:** Run `npx vitest run src/partenaires`. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 3: Les étapes du client s'appliquent

**Files:**
- Modify: `src/partenaires/mode-client.ts`, `src/partenaires/synchro.ts` (`recevoirDonnees`, `synchroniser`)
- Test: `src/partenaires/mode-client.test.ts`

**Interfaces:**
- Produces: `appliquerEtapesClient(tx: Tx, etapes: { id: string; libelle: string; ordre: number; clos: boolean; gagne: boolean; probabilite?: number }[]): Promise<void>` : remplace `instances.config.pipeline.etapes` (`libelle` devient `label`).

- [ ] **Step 1: Write the failing tests** :

```ts
it('en mode client, les étapes reçues deviennent celles de l’instance', ...)
// après réception : pipelineSource(tx).etapes = étapes non closes, dans l'ordre, avec les libellés du client.
it('une nouvelle liste d’étapes remplace la précédente', ...)
it('en mode partenaire, les étapes reçues sont toujours ignorées', ...)
it("en mode client, l'OS n'envoie pas son propre pipeline", ...)       // le premier lot reçu par le client fictif ne contient aucun changement d'objet pipeline
it("une affaire dont l'étape a disparu reste listée, sans erreur", ...)
```

- [ ] **Step 2:** Run `npx vitest run src/partenaires/mode-client.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Dans `recevoirDonnees`, la branche `pipeline` appelle `appliquerEtapesClient` si `p.mode === 'client'`, sinon ignore comme avant. Dans `synchroniser`, ne pas émettre le changement `pipeline` si `p.mode === 'client'`.
- [ ] **Step 4:** Run `npx vitest run src/partenaires src/crm`. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 4: Rien ne part chez le client sans l'accord de Marc

**Files:**
- Modify: `src/partenaires/schema.ts` (colonne `partenaires.envoiConfirmeAt`), `src/partenaires/mode-client.ts`, `src/partenaires/synchro.ts`, `src/partenaires/routes.ts`
- Create: `drizzle/<numéro>_relais_envoi_confirme.sql` (généré, ou fusionné avec la migration de la tâche 1 si elle n'est pas encore mergée)
- Test: `src/partenaires/mode-client.test.ts`

**Interfaces:**
- Produces: `fichesLocales(tx: Tx): Promise<Partial<Record<ObjetCrm, number>>>` (fiches dont la source n'est pas `partenaire:%`) ; `confirmerEnvoi(tx: Tx, partenaireId: string, par: string): Promise<void>` ; route `POST /api/i/:slug/partenaires/:id/confirmer-envoi` ; la vue du partenaire expose `envoiConfirme: boolean` et `fichesLocales: Partial<Record<ObjetCrm, number>>` (mode client seulement).

- [ ] **Step 1: Write the failing tests** :

```ts
it("n'envoie rien tant que Marc n'a pas confirmé, s'il y a des fiches locales", ...)   // synchroniser renvoie null, aucun envoi au relais
it("n'attend aucune confirmation quand l'instance n'a aucune fiche locale", ...)
it("envoie l'instantané après confirmation, qualification exclue", ...)
it("les fiches venues du client ne comptent pas comme locales", ...)
it("refuse de confirmer deux fois, ou sur une connexion partenaire (409)", ...)
it("la réception continue pendant l'attente", ...)                                      // un lot du client est appliqué avant confirmation
```

- [ ] **Step 2:** Run `npx vitest run src/partenaires/mode-client.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Dans `synchroniser`, sortir tôt pour une connexion client sans `instantaneAt` ni `envoiConfirmeAt` tant que `fichesLocales` n'est pas vide. `confirmerEnvoi` pose `envoiConfirmeAt`, journalise (`logEvent`) et passe `passeCompleteAt` à `null`. La route renvoie 409 si le mode n'est pas `client` ou si l'envoi est déjà confirmé.
- [ ] **Step 4:** Run `npx vitest run src/partenaires`. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 5: L'écran Paramètres > Partenaires

**Files:**
- Modify: `web/src/api.ts` (`PartenaireVue.mode`, `envoiConfirme`, `fichesLocales` ; `inviterPartenaire(slug, email, mode)` ; `confirmerEnvoiPartenaire(slug, id)`), `web/src/pages/parametres/Partenaires.tsx`
- Test: `web/src/pages/parametres/Partenaires.test.tsx`

**Interfaces:**
- Consumes: la vue et les routes des tâches 1 et 4.

- [ ] **Step 1: Write the failing tests** (même montage que les tests existants) :

```ts
it("propose le type « Client » à l'invitation et l'envoie", ...)         // appel POST invitations avec { mode: 'client' }
it('affiche une connexion client avec son badge « Client »', ...)
it("affiche le nombre de fiches à confirmer et un bouton « Confirmer l'envoi »", ...)  // texte : les fiches partiront chez le client
it("le bouton appelle la confirmation et disparaît ensuite", ...)
it("n'affiche rien de tout cela pour une connexion partenaire", ...)
```

- [ ] **Step 2:** Run `npx vitest run web/src/pages/parametres/Partenaires.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Ajouter dans le formulaire d'invitation un choix « Partenaire » (défaut) ou « Client », le badge, et un bloc d'avertissement avec le décompte par objet et le bouton. Textes en français, sans jargon : « Ces fiches de cette instance partiront chez le client : confirmer l'envoi ? ».
- [ ] **Step 4:** Run `npx vitest run web/src/pages/parametres`. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 6: Vérification, livraison et second cerveau

**Files:** aucun fichier de code.

- [ ] **Step 1:** Run `npm run verify`. Expected: sortie sans erreur (format, lint, types, tests, build).
- [ ] **Step 2:** Rebaser sur `origin/main`, renuméroter les migrations si besoin, rejouer `npm run verify`, ouvrir la PR, CI verte, merge.
- [ ] **Step 3:** Reconstruire sur le serveur : `ssh simatis-mini 'cd ~/simatis-os && git pull --ff-only && docker compose up -d --build'`, puis vérifier que les colonnes existent et que `GET /api/i/<slug>/partenaires` répond avec `mode`.
- [ ] **Step 4:** Mettre à jour le second cerveau (`brain/outils/simatis-os-organigramme.md`, `simatis-os-feuille-de-route.md`, `simatis-os-structure.md`, `log.md`), commit, push.
- [ ] **Step 5:** Expliquer à Marc comment essayer : inviter un « Client » depuis Paramètres > Partenaires d'une instance de démonstration, ouvrir le lien avec le script de vérification du relais, voir le badge et le bouton de confirmation.

## Après ce lot

Lot 2 bis (bascule du partenaire existant), puis lot 3 (la brique côté CRM client).
