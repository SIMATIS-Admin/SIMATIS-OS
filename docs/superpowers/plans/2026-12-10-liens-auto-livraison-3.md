# Prénom et nom séparés (livraison 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (inline) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un contact porte un prénom et un nom de famille distincts, en plus du nom complet, pour que l'OS puisse échanger avec un CRM client qui les sépare.

**Architecture:** Deux colonnes `contacts.prenom` et `contacts.nom_famille` (nullables) à côté de `contacts.nom`. Un déclencheur Postgres garde `nom` cohérent : s'il y a un prénom ou un nom de famille, `nom` est recalculé ; si `nom` change seul, la séparation devient fausse et est vidée. Une fonction pure `decouperNom` sépare un nom complet quand c'est sûr. Les chemins d'écriture (création, fiche, HubSpot, `crm/1`) renseignent les deux colonnes ; les contacts existants sont découpés une fois par une commande d'administration qui liste les cas douteux.

**Tech Stack:** TypeScript, Drizzle (migration), Postgres (trigger), Fastify, Vitest, React.

**Spec:** `docs/superpowers/specs/2026-12-10-liens-auto-prenom-nom-design.md` (livraison 3).

## Global Constraints

- Migration numérotée à la suite de `origin/main` (0128 au démarrage) ; rebaser et renuméroter si un autre merge a pris le numéro.
- `contacts.nom` reste non nul et reste ce que lisent les ~30 usages existants. Aucun écran ni aucune routine existante ne change de comportement.
- Découpage sûr seulement : un mot en majuscules et un autre qui ne l'est pas (« Jeanne DUPONT », « DUPONT Jeanne ») après retrait des civilités. Tout le reste (un mot, trois mots ou plus, deux mots non majuscules) est douteux : laissé sans séparation et listé, jamais deviné.
- Échange `crm/1` : `nom` part comme aujourd'hui ; `x_prenom` et `x_nom_famille` s'ajoutent seulement s'ils ont une valeur. À la réception, si seul `nom` arrive, on découpe par la même règle.
- Dépôt public : noms fictifs uniquement. La liste des cas douteux s'affiche dans la console du serveur, elle n'est jamais écrite dans git.
- Travail dans le worktree `~/Simatis-OS-worktrees/prenom-nom` (branche `feature/prenom-nom`).

## Review Focus

- Le déclencheur : insertion avec prénom seul, mise à jour du prénom, mise à jour de `nom` seul (séparation vidée), mise à jour d'un autre champ (rien ne change).
- Aucun chemin d'écriture ne laisse une séparation périmée (un nom modifié seul vide `prenom` et `nom_famille`).
- La commande de découpage ne touche pas aux contacts déjà séparés et se relance sans effet.
- HubSpot : lecture directe de `firstname` et `lastname`, écriture des deux champs (plus de `splitName` quand les colonnes existent).

---

### Task 1: Colonnes, déclencheur et `decouperNom`

**Files:**
- Modify: `src/crm/schema.ts` (`prenom`, `nomFamille`)
- Create: `drizzle/0128_*.sql` (par `npm run db:generate`, puis le déclencheur ajouté à la main)
- Create: `src/crm/nom-contact.ts`, `src/crm/nom-contact.test.ts`
- Test: `src/crm/nom-contact.test.ts` (fonction pure + déclencheur avec `setupTestApp`)

**Interfaces:**
- Produces: `decouperNom(nom: string): { prenom: string; nomFamille: string } | null` ; `composerNom(prenom?: string | null, nomFamille?: string | null): string`.

- [ ] **Step 1: Write the failing tests** : `decouperNom` (« Jeanne DUPONT », « DUPONT Jeanne », « Mme Jeanne DUPONT » → séparés ; « Jeanne Dupont », « Jeanne », « Jean Pierre DUPONT », vide → `null`) ; `composerNom` ; déclencheur : insertion `prenom` + `nomFamille` sans `nom` utile recalcule `nom` ; mise à jour du prénom recalcule `nom` ; mise à jour de `nom` seul vide la séparation ; mise à jour de `fonction` ne change rien.
- [ ] **Step 2: Run** `npx vitest run src/crm/nom-contact.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** colonnes, migration (`npm run db:generate`, puis ajout de la fonction et du déclencheur dans le fichier généré), `nom-contact.ts`.
- [ ] **Step 4: Run** le test et `npx vitest run src/db` — Expected: PASS.
- [ ] **Step 5: Commit** « Contacts : prénom et nom de famille séparés (colonnes, déclencheur) ».

### Task 2: Création et modification d'un contact, HubSpot

**Files:**
- Modify: `src/crm/service.ts` (`createContact`), `src/crm/fiches.ts` (`PatchFiche`, `CHAMPS.contact`, lecture de la fiche), `src/api/routes.ts` (schémas contact et patch), `src/crm/ajout-radar.ts`, `src/connecteurs/hubspot/mapping.ts`, `src/connecteurs/hubspot/write.ts`
- Test: `src/crm/service.test.ts` (ou le fichier de test existant de `createContact`), `src/crm/fiches.test.ts`, `src/connecteurs/hubspot/*.test.ts`, `src/crm/ajout-radar.test.ts`

**Interfaces:**
- Consumes: `decouperNom`, `composerNom`.
- Produces: `createContact` accepte `prenom?`, `nomFamille?` et `nom?` (au moins un des trois) ; `PatchFiche` gagne `prenom` et `nomFamille` ; les fiches contact exposent `prenom` et `nomFamille`.

- [ ] **Step 1: Write the failing tests** : création avec `prenom` + `nomFamille` (nom composé) ; création avec `nom` seul (« Jeanne DUPONT » séparé, « Jeanne Dupont » non) ; modification du prénom seul recompose `nom` ; modification de `nom` seul vide la séparation ; `mapContact` HubSpot renvoie `prenom`, `nomFamille` et `nom` composé ; `contact.create` et `contact.update` HubSpot envoient `firstname` et `lastname` tels quels quand ils sont fournis (repli sur `splitName` sinon) ; le Radar passe prénom et nom séparément.
- [ ] **Step 2: Run** les fichiers concernés — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run src/crm src/connecteurs src/api` et `npx tsc --noEmit` — Expected: PASS.
- [ ] **Step 5: Commit** « Contacts : prénom et nom à la création, à la modification et avec HubSpot ».

### Task 3: Échange `crm/1`, salutation, découpage des contacts existants

**Files:**
- Modify: `src/partenaires/crm-profil.ts` (`x_prenom`, `x_nom_famille` en lecture et écriture), `src/connecteurs/crm-os/mapping.ts`, `src/mail/gabarit.ts` (`salutation(nom, prenom?)`) et les appelants qui ont la fiche du contact, `src/admin/cli.ts` (commande `contacts:decouper`)
- Create: `src/crm/decouper-contacts.ts`
- Test: `src/partenaires/*.test.ts`, `src/connecteurs/crm-os/crm-os.test.ts`, `src/mail/gabarit.test.ts`, `src/crm/decouper-contacts.test.ts`

**Interfaces:**
- Consumes: `decouperNom`.
- Produces: `decouperContacts(db): Promise<{ decoupes: number; douteux: { instance: string; id: string; nom: string }[] }>` (idempotent : ne touche que les contacts sans prénom ni nom de famille).

- [ ] **Step 1: Write the failing tests** : la fiche contact du profil expose `x_prenom` et `x_nom_famille` seulement s'ils existent, `nom` inchangé ; une écriture partenaire avec `x_prenom` et `x_nom_famille` remplit les colonnes, une avec `nom` seul découpe selon la règle ; le connecteur `crm-os` lit les deux champs, repli sur le découpage ; `salutation('Jeanne DUPONT', 'Jeanne')` → « Bonjour Jeanne, » et l'appel à un argument ne change pas ; `decouperContacts` sépare les cas sûrs, liste les douteux, ne retouche rien au second passage et reste cloisonné par instance.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** ; la commande affiche le compte et la liste des douteux.
- [ ] **Step 4: Run** `npx vitest run src/partenaires src/connecteurs src/mail src/crm src/admin` — Expected: PASS.
- [ ] **Step 5: Commit** « Prénom et nom : échange crm/1, salutation, découpage des contacts existants ».

### Task 4: Écrans

**Files:**
- Modify: `web/src/api.ts` (types `Contact`, `createContact`), `web/src/pages/Contacts.tsx` (`NouveauContact` : deux champs), la fiche contact (`web/src/pages/Fiche.tsx` : édition du prénom et du nom)
- Test: `web/src/pages/Contacts.test.tsx`, `web/src/pages/Fiche.test.tsx`

**Interfaces:**
- Consumes: routes de la tâche 2.

- [ ] **Step 1: Write the failing tests** : « Nouveau contact » a Prénom et Nom, envoie les deux ; un seul des deux suffit ; la fiche affiche et enregistre le prénom et le nom séparément, sans changer l'affichage du nom complet ailleurs.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run web` — Expected: PASS.
- [ ] **Step 5: Commit** « Contacts : prénom et nom sur les écrans ».

### Task 5: Vérification et livraison

- [ ] **Step 1:** `npm ci` ; `npm run verify` — Expected: vert (relancer seuls les tests sans rapport qui expirent sous charge).
- [ ] **Step 2:** `git fetch`, `git rebase origin/main` (renuméroter la migration si besoin), `npm run verify`, push, PR, auto-revue, CI verte **sur le résultat à jour de `main`**, merge.
- [ ] **Step 3:** déploiement sur `simatis-mini`, vérifier que les colonnes existent (`\d contacts`), puis lancer `contacts:decouper` sur le serveur et donner la liste des douteux à Marc.
- [ ] **Step 4:** second cerveau (organigramme, feuille de route, structure, `log.md`), mémoire, nettoyage du worktree.
