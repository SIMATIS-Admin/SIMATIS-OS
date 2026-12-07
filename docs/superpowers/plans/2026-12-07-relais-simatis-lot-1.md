# Relais SIMATIS, lot 1 : le relais. Plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un relais SIMATIS en ligne, où un client ne peut ni lire, ni écrire chez un autre, ni inviter.

**Architecture:** Dépôt privé `SIMATIS-Admin/simatis-relais`, copie du dossier `relais/` d'`os-agents-relay` (Cloudflare Worker et base D1), avec un droit d'inviter réservé aux nœuds inscrits par la clé. SIMATIS OS n'est pas modifié dans ce lot.

**Tech Stack:** TypeScript, Cloudflare Workers, D1, wrangler 4, Vitest (`@cloudflare/vitest-plugin`), Node 24.

**Spec:** `docs/superpowers/specs/2026-11-28-relais-simatis-design.md`

## Global Constraints

- **Bloquant :** aucune copie de code avant l'accord écrit de l'auteur d'`os-agents-relay` (usage chez des clients, serveur et kit).
- Source de la copie : `ChristopheHvd/os-agents-relay`, commit `49f4b4c`.
- Dépôt du relais **privé**. Aucune donnée réelle dans les tests : données fictives.
- La clé d'inscription (`CLE_INSCRIPTION`) n'est jamais commitée ni affichée : secret Cloudflare, et `.secrets/` ignoré par git sur le poste.
- Le contrat HTTP ne change pas, sauf le refus d'inviter (403) : le kit `os-agents-relay` doit fonctionner tel quel.
- Aucun réglage du domaine sans l'accord de Marc.
- Jamais `--no-verify` ni `push --force`.

## Review Focus

- Un client relié par invitation essaie d'inviter : 403, aucune invitation créée (tâche 2).
- Un client utilise l'identifiant de connexion d'un autre : 403 ou 404, rien ne fuit (tâche 3).
- Un client réutilise l'identifiant d'une enveloppe d'un autre : 409, l'original intact (tâche 3).
- Relais déployé sans la clé secrète : la vérification échoue avec un message clair (tâche 4).
- Vérification interrompue ou en échec : ses nœuds de test sont quand même supprimés (tâche 4).

## Ce que Marc fait lui-même

1. Obtenir l'accord écrit (avant la tâche 1).
2. Créer le compte Cloudflare au nom de Simatis (avant la tâche 4).
3. Autoriser `npx wrangler login` dans son navigateur (tâche 4).

---

### Task 1: Dépôt privé et copie du relais

**Files:**
- Create: dépôt `SIMATIS-Admin/simatis-relais`, cloné dans `~/simatis-relais`
- Create: le contenu de `relais/` à la racine (`src/`, `test/`, `migrations/`, `package.json`, `package-lock.json`, `tsconfig.json`, `vitest.config.ts`, `wrangler.jsonc`)
- Create: `ORIGINE.md` (dépôt source, commit, date et termes de l'accord), `AGENTS.md`, `.gitignore` (`node_modules/`, `.wrangler/`, `.secrets/`, `.env`), `.github/workflows/ci.yml` (Node 24, `npm ci && npm test`)

**Interfaces:**
- Produces: `npm test` (`tsc --noEmit && vitest run`) à la racine.

- [ ] **Step 1:** Créer le dépôt : `gh repo create SIMATIS-Admin/simatis-relais --private --clone`.
- [ ] **Step 2:** Copier `relais/` du commit `49f4b4c`. Dans `wrangler.jsonc` : `name` et `database_name` = `simatis-relais`, retirer `routes`, `workers_dev: true`, `database_id` = `00000000-0000-0000-0000-000000000000` (remplacé en tâche 4). Dans `package.json` : `name` = `simatis-relais`.
- [ ] **Step 3:** Run `npm ci && npm test`. Expected: tous les tests passent.
- [ ] **Step 4:** Commit, push sur `main`, `gh run watch`. Expected: CI verte.

### Task 2: Seul un nœud inscrit par la clé peut inviter

**Files:**
- Create: `migrations/0002_droit_inviter.sql`
- Modify: `src/relais.ts` (`Noeud`, `inscrire`, `creerInvitation`)
- Test: `test/invitations-droit.test.ts`

**Interfaces:**
- Produces: colonne `noeuds.peut_inviter` (0 ou 1) ; `POST /invitations` répond `403 { erreur: "ce nœud ne peut pas inviter" }`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { appel, inscrire } from './outils';

async function client(hub: { auth: string }) {
  const inv = await appel('POST', '/invitations', { auth: hub.auth, corps: {} });
  const r = await appel('POST', '/noeuds', { corps: { nom: 'CRM fictif', invitation: inv.json.code } });
  return `${r.json.id}.${r.json.secret}`;
}

describe("droit d'inviter", () => {
  it('un nœud inscrit avec la clé invite', async () => {
    const hub = await inscrire();
    expect((await appel('POST', '/invitations', { auth: hub.auth, corps: {} })).status).toBe(201);
  });

  it('un nœud inscrit par invitation ne peut pas inviter', async () => {
    const auth = await client(await inscrire());
    const r = await appel('POST', '/invitations', { auth, corps: {} });
    expect(r.status).toBe(403);
    expect(r.json).toEqual({ erreur: 'ce nœud ne peut pas inviter' });
  });
});
```

- [ ] **Step 2:** Run `npx vitest run test/invitations-droit.test.ts`. Expected: FAIL, 201 au lieu de 403.
- [ ] **Step 3:** Migration `ALTER TABLE noeuds ADD COLUMN peut_inviter INTEGER NOT NULL DEFAULT 0;`. Ajouter `peut_inviter: number` à `Noeud` ; la valeur 1 n'est écrite que sur le chemin `cle_inscription` d'`inscrire` ; `creerInvitation` lève `HttpError(403, 'ce nœud ne peut pas inviter')` si elle vaut 0, avant toute écriture.
- [ ] **Step 4:** Run `npm test`. Expected: PASS, tests d'origine compris.
- [ ] **Step 5:** Commit sur une branche `feature/droit-inviter`, PR, CI verte, merge.

### Task 3: Preuve du cloisonnement

**Files:**
- Test: `test/cloisonnement.test.ts`

**Interfaces:**
- Consumes: `appel`, `inscrire`, `mission` de `test/outils.ts` ; le refus 403 de la tâche 2.

- [ ] **Step 1: Write the test.** Montage : un hub inscrit avec la clé par instance (`hubA`, `hubB`), un client relié à chacun (`a`, `b`, avec leurs connexions `cA`, `cB`), et une enveloppe `id: 'enveloppe-pour-b'` envoyée par `hubB` sur `cB`. Une assertion par cas :

```ts
it('a ne voit pas la boîte de b', ...)          // GET /boite avec a : aucune enveloppe de connexion cB
it('a ne voit pas la connexion de b', ...)      // GET /connexions avec a : ids === [cA]
it('a ne peut pas écrire sur cB', ...)          // POST /envois { connexion: cB } avec a : 403
it("a ne peut pas effacer le courrier de b", ...) // POST /boite/acquitter { ids: ['enveloppe-pour-b'] } avec a : { acquittees: 0 }, b la relève toujours
it('a ne peut pas couper cB', ...)              // DELETE /connexions/cB avec a : 404
it("a ne peut pas reprendre l'identifiant d'une enveloppe de b", ...) // POST /envois { id: 'enveloppe-pour-b', connexion: cA } : 409, corps reçu par b inchangé
```

- [ ] **Step 2:** Run `npm test`. Expected: PASS (ces règles existent déjà ; un échec est un défaut à corriger avant de continuer).
- [ ] **Step 3:** Commit, PR, CI verte, merge.

### Task 4: Mise en ligne et vérification

**Files:**
- Create: `scripts/verifier.mjs`, `docs/EXPLOITATION.md` (déployer, changer la clé, effacer un nœud, couper le relais)
- Modify: `wrangler.jsonc` (`database_id`), `package.json` (script `verifier`)
- Test: `test/verifier.test.ts`

**Interfaces:**
- Produces: `verifier({ url, cle, fetch? }): Promise<void>` ; `npm run verifier` lit `RELAIS_URL` et `CLE_INSCRIPTION` dans l'environnement. Adresse du relais notée dans `docs/EXPLOITATION.md` (entrée du lot 2).

- [ ] **Step 1: Write the failing test.** `verifier` reçoit un `fetch` branché sur le Worker de test. Cas : avec `cle-de-test`, la promesse se résout et la table `noeuds` est vide ensuite ; avec une clé fausse, elle échoue avec `/clé d'inscription refusée/` ; si le `fetch` fait échouer la création d'invitation, elle échoue et la table `noeuds` est vide.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL, module absent.
- [ ] **Step 3:** Écrire `scripts/verifier.mjs` : santé, un hub et un client fictifs, envoi et relève, refus d'inviter du client, puis `DELETE /noeuds/moi` des deux dans un `finally`. Il ne touche qu'aux nœuds qu'il a créés et n'affiche jamais la clé.
- [ ] **Step 4:** Run `npm test`. Expected: PASS. Commit.
- [ ] **Step 5:** `npx wrangler login` (Marc autorise), `npx wrangler d1 create simatis-relais`, reporter `database_id`.
- [ ] **Step 6:** `npx wrangler d1 migrations apply simatis-relais --remote`, `npx wrangler deploy`.
- [ ] **Step 7:** Générer la clé dans `.secrets/cle-inscription` (`openssl rand -hex 32`), puis `npx wrangler secret put CLE_INSCRIPTION < .secrets/cle-inscription`.
- [ ] **Step 8:** Run `RELAIS_URL=<adresse> CLE_INSCRIPTION="$(cat .secrets/cle-inscription)" npm run verifier`. Expected: succès.
- [ ] **Step 9:** Commit, PR, CI verte, merge.

## Après ce lot

L'adresse `relais.simatis.fr` se décide avec Marc avant le premier client : la changer ensuite oblige à modifier le réglage de chaque CRM client.
