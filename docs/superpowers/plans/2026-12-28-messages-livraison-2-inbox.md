# Messages, livraison 2 : le nouvel écran de l'Inbox

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** L'onglet Inbox prend le squelette des Mails : colonne, liste par échéance, entrée ouverte avec un seul bouton principal, une seule forme pour ce que Claude propose, mise en attente et annulation.

**Architecture:** Les services de l'Inbox restent (tri, lots, assistant, dossier de rendez-vous, réponses). Le serveur gagne ce qui manque pour décider : suivi, première ouverture, mise en attente, brouillon gardé, correction du titre, du client et de la nature, rangement en un seul appel et remise exacte. L'écran est neuf, dans `web/src/pages/messages/inbox/` ; toutes ses règles vivent dans un fichier sans React. L'ancien écran `web/src/pages/Inbox.tsx` disparaît à la fin.

**Tech Stack:** Fastify 5, Drizzle, Postgres 18, zod, React 19, vitest, testcontainers. Aucune dépendance nouvelle.

**Spec:** `docs/superpowers/specs/2026-12-26-section-messages-design.md`, partie « Inbox » et « Livraisons », point 2.

## Global Constraints

- Dépôt public : données fictives seulement, dans le code comme dans les tests. Aucun nom, montant ou texte réel.
- Aucun envoi nouveau : ce que l'OS sait déjà envoyer (livre blanc, réponse à l'espace partagé) garde ses verrous. Écrire un mail arrive avec la livraison 3.
- Chaque entrée se lit et se change dans son espace (`withInstance`), jamais en contournant la séparation entre instances.
- Mots de l'écran : « Classer sans suite », « Mettre en attente », « En faire une tâche », « Remettre à décider ». « Claude propose » est la seule formule pour ses propositions. Aucun emoji.
- Un seul bouton plein par écran. Cibles de 24 px au moins sur ordinateur, 40 px au téléphone. Contrastes AA. Pas de défilement horizontal à 360, 768, 1280 et 1440 px.
- L'annulation reste proposée 10 secondes, et tant que la souris ou le curseur est dessus.
- La priorité de 1 à 5 n'est plus montrée ; la colonne reste en base pour les routines.
- « En attente » n'est pas « échéance » : l'une ne change jamais l'autre.
- En version essentielle, l'onglet s'appelle « À traiter ».
- Le tsconfig web ne connaît ni `toSorted` ni `Promise.withResolvers`.

## Review Focus

1. Double-clic sur « Classer » en haut d'une entrée : le second clic ne touche pas l'entrée suivante, venue prendre la place. → tâche 6
2. Deux onglets, ou Claude, ont déjà décidé pour une entrée affichée : l'action est refusée avec sa raison, la liste se relit, rien d'autre n'est perdu. → tâches 2 et 5
3. Texte en cours (réponse, notes) quand l'écran se relit tout seul, quand on passe à une autre entrée ou que la connexion tombe : il n'est ni écrasé ni perdu. → tâche 7
4. Annuler après avoir déjà refait autre chose sur la même entrée (tâche modifiée, tâche partie dans HubSpot) : la tâche est gardée et l'OS le dit. → tâche 2
5. Retour de congés, soixante entrées dont trente à ranger : le bandeau se range par sorte de décision, rien ne se valide d'un clic à l'aveugle, l'écran reste fluide. → tâche 5

## Fichiers

Serveur :

- `src/inbox/schema.ts`, `drizzle/0151_*.sql` : cinq colonnes sur `sujets`.
- `src/inbox/attente.ts` : mise en attente, et ce que veut dire « en attente ».
- `src/inbox/ranger.ts` : rangement en un appel, remise à décider.
- `src/inbox/corriger.ts` : suivi, ouverture, brouillon, titre, nature, client.
- `src/inbox/service.ts`, `depot.ts`, `tri.ts`, `assistant.ts` : retouches.
- `src/inbox/routes.ts` : les routes neuves, enregistrées depuis `src/app.ts`.

Écran, dans `web/src/pages/messages/inbox/` :

- `regles.ts` : nature, décision attendue, échéances, groupes, vues, clients. Sans React.
- `useEntrees.ts` : lecture, actions, annulation.
- `Entrees.tsx` (racine), `ColonneInbox.tsx`, `ListeInbox.tsx`, `Rangement.tsx`, `Consigne.tsx`, `Entree.tsx`, `Contenu.tsx`, `Ajout.tsx`, `Traitees.tsx`, `FinRevue.tsx`, `inbox.css`.
- `web/src/pages/messages/Annonce.tsx` : le message avec « Annuler », commun aux deux onglets.
- `web/src/inbox.ts` : appels des routes neuves.

## Découpage en PR

1. **Serveur** : tâches 1 à 3. L'écran actuel continue de marcher.
2. **Écran** : tâches 4 à 10, puis retrait de l'ancien.

---

### Task 1: Ce que l'entrée retient de plus

**Files:**
- Modify: `src/inbox/schema.ts`, `src/inbox/service.ts`, `src/inbox/depot.ts`, `src/transfert/registre.ts`
- Create: `drizzle/0151_*.sql` (généré), `src/inbox/attente.ts`
- Test: `src/inbox/attente.test.ts`, `src/inbox/depot.test.ts`

**Interfaces:**
- Produces, colonnes de `sujets` : `suivi boolean not null default false`, `ouvertLe timestamptz`, `revientLe timestamptz`, `brouillon text`, `reponseCopieeLe timestamptz`, `lot uuid`, `issue text` (`'fait' | 'reponse' | 'compte_rendu' | 'livre_blanc'`).
- Produces : `SujetVue` gagne `suivi`, `jamaisOuverte`, `revientLe`, `brouillon`, `reponseCopieeLe`, `lot`, `issue`, `traitePar`, `tri: { decision, raison, echeance, doublonDe: { id, titre } | null } | null` (seulement si `etat = 'propose'`), et `fil: string | null` (conversation de messagerie d'où vient l'entrée ; l'écran la retrouve dans les mails copiés à l'ouverture).
- Produces : `enAttente: SQL` (`revient_le > now()`), `mettreEnAttente(db, instance, ids: string[], jusqua: Date | null): Promise<ResultatLot>`, `lendemainOuvre(date: Date): Date` (midi, Paris).
- `FILTRES_INBOX` gagne `'ouvertes'` (tout ce qui est à décider, en attente compris) et `'closes'` (30 derniers jours, 200 au plus).

- [ ] **Step 1: Tests**

```ts
it('sort une entrée de la liste et du compteur jusqu’à son retour', async () => {
  await mettreEnAttente(db, inst, [id], new Date(Date.now() + 3_600_000));
  expect(await compterInbox(db, inst)).toBe(0);
  expect((await listInbox(db, inst, 'tout')).map((s) => s.id)).not.toContain(id);
  expect((await listInbox(db, inst, 'ouvertes')).find((s) => s.id === id)?.revientLe).toBeTruthy();
});
it('la fait revenir seule, sans toucher à l’échéance', …); // revientLe passé : de nouveau comptée, echeance inchangée
it('refuse une entrée déjà traitée ou une date passée', …); // raison : « Entrée déjà traitée. », « Choisissez une date à venir. »
it('pose l’échéance au lendemain ouvré quand quelqu’un attend une réponse', …);
// message LinkedIn ou question d'un partenaire, sans échéance : vendredi → lundi
it('garde l’échéance donnée par le déposant, et n’en pose pas aux autres origines', …);
```

- [ ] **Step 2:** `npx vitest run src/inbox/attente.test.ts src/inbox/depot.test.ts` → FAIL (`mettreEnAttente` absent).
- [ ] **Step 3:** colonnes, `npm run db:generate`, puis `src/inbox/attente.ts`. `lendemainOuvre` reprend les jours ouvrés du reste de l'OS (`src/pilotage/realisees.ts` : week-ends seulement). `deposerSujet` l'applique aux messages LinkedIn et aux questions d'un partenaire ; le site et le test de VMA gardent l'échéance qu'ils promettent, 48 h ouvrées.
- [ ] **Step 4:** le filtre `tout` et `compterInbox` excluent `enAttente`. Les routines, elles, ne voient pas de différence : `src/inbox/outils-mcp.ts` et `report.ts` ne changent pas.
- [ ] **Step 5:** mêmes commandes → PASS ; `npx vitest run src/inbox src/cockpit src/transfert src/db` → PASS.
- [ ] **Step 6:** commit « Inbox : mise en attente, suivi et échéance d'office ».

### Task 2: Ranger d'un coup, remettre exactement

**Files:**
- Create: `src/inbox/ranger.ts`, `src/inbox/ranger.test.ts`
- Modify: `src/inbox/service.ts` (`remettreATraiter`), `src/inbox/lot.ts` (`a_traiter`)

**Interfaces:**
- Consumes: `transformerEnTache`, `mettreEnAttente`, `perimetre`.
- Produces :

```ts
export type LigneARanger = { id: string } & (
  | { rangement: 'tache'; titre?: string; echeance?: Date | null }
  | { rangement: 'attente'; jusqua: Date }
  | { rangement: 'sans_suite' | 'fait' | 'garder' }
);
export type ResultatRangement = { lot: string; faits: string[]; refuses: { id: string; raison: string }[] };
export function ranger(db, instance, lignes: LigneARanger[], deps: ConnexionDeps): Promise<ResultatRangement>;
export type Remise = ResultatLot & { tachesGardees: number };
export function remettre(db, instance, cible: { ids: string[] } | { lot: string }): Promise<Remise>;
```

- [ ] **Step 1: Tests**

```ts
it('applique cinq rangements différents en un appel', …);
// tâche créée avec l'échéance et le titre donnés, sans suite, doublon, attente, et « garder » : tri écarté, jamais reproposé
it('refuse une ligne déjà décidée ailleurs et applique les autres', …); // refuses[0].raison === 'Entrée déjà traitée.'
it('remet un rangement entier comme avant', …);
// statut a_traiter, proposition de Claude revenue, échéance d'origine, tâche intacte supprimée, attente levée
it('garde une tâche modifiée depuis, ou partie dans HubSpot, et le compte', …); // tachesGardees === 1
it('remet une seule entrée sans la reproposer', …); // tri.etat === 'ecarte'
it('ne remet pas une proposition validée ni un message parti', …);
// issue 'reponse' ou 'livre_blanc' : « Un message parti ne se reprend pas. »
it('ne touche jamais une entrée d’un autre espace que ceux du pilote', …);
```

- [ ] **Step 2:** `npx vitest run src/inbox/ranger.test.ts` → FAIL.
- [ ] **Step 3:** écrire `ranger.ts`. Un `lot` (uuid) est posé sur toutes les entrées rangées par le même appel ; l'écran passe toujours par `ranger`, même pour une seule entrée, et « Annuler » remet ce lot : l'entrée redevient exactement ce qu'elle était. La règle « tâche intacte » de `annulerTri` devient une fonction partagée, `tacheGardee(tx, tacheId): Promise<boolean>`, utilisée aux deux endroits.
- [ ] **Step 4:** → PASS, avec `src/inbox/tri.test.ts` et `src/inbox/lot.test.ts`.
- [ ] **Step 5:** commit « Inbox : ranger en une fois, remettre à décider ».

### Task 3: Corriger, garder un brouillon, et les routes

**Files:**
- Create: `src/inbox/corriger.ts`, `src/inbox/corriger.test.ts`, `src/inbox/routes.ts`, `src/inbox/routes.test.ts`
- Modify: `src/app.ts`, `src/inbox/assistant.ts`, `src/runner/inbox-assistant.ts` et leurs tests

**Interfaces:**
- Produces : `corrigerSujet(db, instance, id, m: { titre?: string; type?: TypeSujet; contactId?: string | null; entrepriseId?: string | null; echeance?: Date | null; suivi?: boolean; ouverte?: true; brouillon?: string | null; copiee?: boolean }): Promise<SujetVue | null>`. Choisir un contact entraîne son entreprise.
- Produces, routes : `PATCH /api/i/:slug/sujets/:id/corriger`, `POST /api/i/:slug/inbox/attente` `{ ids, jusqua: iso | null }`, `POST /api/i/:slug/inbox/ranger` `{ lignes }`, `POST /api/i/:slug/inbox/remettre` `{ ids } | { lot }`. 200 lignes au plus, corps stricts (zod), 400 « … invalide » sinon.
- L'assistant connaît une opération de plus, `{ op: 'attente', entrees, jusqua: 'AAAA-MM-JJ' }` (retour à 8 h, heure de Paris), et une réponse peut porter `ordre: number[]`, l'ordre conseillé (dix au plus). `ChangementAssistant.operation` et `MessageAssistant.ordre: string[]` suivent.

- [ ] **Step 1: Tests**

```ts
it('corrige titre, nature et client, et rattache l’entreprise du contact', …);
it('refuse le contact d’un autre espace', …); // SujetRefuse « Contact introuvable dans cet espace. »
it('ouvrir une entrée la marque vue, sans la retirer du tri', …); // tri.etat reste 'propose'
it('le suivi et le brouillon non plus ne comptent pas comme une décision', …);
it('garde le brouillon quand l’entrée est décidée, pour le rendre si on la remet', …);
it('PATCH corriger : 400 sur un champ inconnu, 404 sur une entrée d’un autre espace', …);
it('l’assistant propose de faire revenir des entrées lundi, puis l’applique', …);
it('un ordre conseillé ne garde que des entrées du lot', …);
```

- [ ] **Step 2:** → FAIL. **Step 3:** écrire. `ouverte`, `suivi`, `brouillon` et `copiee` ne posent pas `choixDuPilote()` et ne changent pas `updatedAt` (sinon le tri relit l'entrée). **Step 4:** → PASS.
- [ ] **Step 5:** `npm run verify` ; commit « Inbox : corriger une entrée, garder ce qui est commencé ». **PR 1**, revue, CI, merge, déploiement, puis l'exécuteur du poste relancé (`src/runner` a changé).

### Task 4: Les règles de l'écran, sans écran

**Files:**
- Create: `web/src/inbox.ts`, `web/src/pages/messages/inbox/regles.ts`, `regles.test.ts`

**Interfaces:**
- Produces :

```ts
export type VueInbox = 'decider' | 'suivis' | 'attente' | 'traitees' | 'claude' | `n:${Nature}` | `e:${string}` | `i:${string}`;
export type Nature = 'rdv' | 'mails' | 'produire' | 'linkedin' | 'partenaire' | 'valider' | 'note';
export function nature(s: SujetVue): Nature;
export function attendu(s: SujetVue): { texte: string; pret: boolean };
export function echeance(s: SujetVue, groupe: string | null, maintenant: Date): { texte: string; ton: '' | 'proche' | 'retard' };
export type Groupe = { titre: string | null; lignes: SujetVue[] };
export function groupes(l: SujetVue[], vue: VueInbox, ordre: 'echeance' | 'arrivee', maintenant: Date): Groupe[];
export function aRanger(l: SujetVue[]): SujetVue[];
export function clients(l: SujetVue[], slug: string): { cle: VueInbox; nom: string; couleur: string | null; n: number }[];
export function comptes(l: SujetVue[]): Record<'decider' | 'suivis' | 'attente' | Nature, number>;
export function retours(maintenant: Date): { nom: string; date: Date }[]; // cet après-midi, demain, lundi
```

Règles figées :

| Entrée | Décision attendue | Prête |
| --- | --- | --- |
| proposition à valider | Valider ou écarter | oui |
| tri proposé | Créer une tâche, Classer sans suite, Retirer le doublon | oui |
| LinkedIn copié, pas encore classé | Confirmer l'envoi | oui |
| réponse préparée | Relire la réponse ; pour un mail, Relire et envoyer | oui |
| dossier de visio | Choisir les suites | oui |
| compte rendu préparé | Relire et ranger | oui |
| brouillon commencé | Brouillon commencé | non |
| compte rendu | À écrire | non |
| LinkedIn dont le texte manque | À lire sur LinkedIn | non |
| mail, message LinkedIn, partenaire | À répondre | non |
| devis, diagnostic | À produire | non |
| autre | À traiter | non |

- Tranches, au jour de Paris : En retard, Aujourd'hui, Cette semaine (jusqu'à dimanche), Plus tard, Sans date. Dans une tranche : échéance, puis ce qui est prêt, puis le plus récent.
- `aRanger` : `tri.decision` parmi `tache`, `classer`, `doublon`, et pas en attente. Ces entrées ne sont pas dans les groupes de « À décider ». `repondre` et `a_voir` restent dans la liste, avec la raison de Claude en seconde ligne.
- Un client est soit un espace de mandat (`i:`), soit une entreprise de l'espace ouvert (`e:`).

- [ ] **Step 1: Tests** : une ligne du tableau par cas, plus :

```ts
it('ne met jamais une entrée à la fois dans le bandeau et dans la liste', …); // intersection vide sur 60 entrées tirées au hasard, graine fixe
it('compte dans « À décider » ce que Claude propose de ranger, pas ce qui attend', …);
it('ne répète pas une date que le titre du groupe donne déjà', …); // groupe Aujourd'hui → ''
it('dit « 2 jours de retard », « Demain », « Jeudi », « 12 janv. »', …);
it('lundi proposé un lundi veut dire le suivant ; « cet après-midi » disparaît après 13 h', …);
```

- [ ] **Step 2:** → FAIL. **Step 3:** écrire. **Step 4:** → PASS. **Step 5:** commit.

### Task 5: Colonne, liste et rangement

**Files:**
- Create: `useEntrees.ts`, `Entrees.tsx`, `ColonneInbox.tsx`, `ListeInbox.tsx`, `Rangement.tsx`, `inbox.css`, `../Annonce.tsx`, `Entrees.test.tsx`
- Modify: `Messages.tsx`, `onglets.ts` (adresses), `web/src/App.tsx` (lecture de l'adresse)

**Interfaces:**
- Consumes: `regles.ts`, `web/src/inbox.ts`.
- Produces : `adresseInbox(slug, { vue?: VueInbox; entree?: string })` → `#/<slug>/messages/onglet/inbox?vue=…` et `#/<slug>/messages/entree/<id>` ; `useEntrees(slug): { entrees, closes, echec, relire, agir(faire: () => Promise<Fait>): void, annonce }` avec `type Fait = { texte: string; annuler?: () => Promise<void>; refus?: string }` ; `<Annonce fait onFini>`.
- L'écran relit la liste toutes les 60 secondes, au retour sur la fenêtre et après chaque action. Une action retire la ligne aussitôt et la rend si le serveur refuse.

- [ ] **Step 1: Tests**

```ts
it('range par échéance et met en gras ce qui n’a jamais été ouvert', …);
it('classe sans suite au survol, le dit, puis annule', …); // « Claire Dumont : classée sans suite. », Annuler → POST remettre
it('fait revenir demain et prévient si c’est après la date promise', …);
it('crée une tâche sur place, avec son titre et sa date', …);
it('agit sur la sélection, et sur elle seule', …);
it('montre une fois ce que Claude propose : voir, décocher, changer, valider', …); // corps de /ranger vérifié, ligne décochée → 'garder'
it('au-delà de huit lignes, valide par sorte de décision', …);
it('rend la ligne et dit pourquoi quand le serveur refuse', …);
it('garde la ligne regardée quand la liste se relit', …);
it('sans rien à décider, dit la prochaine à revenir', …);
it('j, k, o, x, e, b, t, s, c, z ; aucune touche dans un champ', …);
```

- [ ] **Step 2:** → FAIL. **Step 3:** écrire, en reprenant les classes `mails-*` pour le squelette et `useTouches`. Au doigt : glisser vers la droite classe, vers la gauche fait revenir demain ; en dessous de 80 px, rien. **Step 4:** → PASS.
- [ ] **Step 5:** navigateur, 360, 768, 1280 et 1440 px, à côté de la maquette ; commit.

### Task 6: L'entrée ouverte

**Files:**
- Create: `Entree.tsx`, `FinRevue.tsx`, `Entree.test.tsx`
- Modify: `../Volet.tsx`, `../useFiche.ts` (une fiche par identifiant de contact, dans l'espace de l'entrée)

**Interfaces:**
- Produces : `<Entree s suivante rang revue onDecide onRetour />` ; `<Pied principal secondaire claude suivante />`, le même pour toutes les natures.
- `Volet` reçoit `{ slug, contact: ContactConversation, … }` au lieu de la conversation entière ; Mails et Inbox lui passent chacun la leur.

- [ ] **Step 1: Tests**

```ts
it('ouvre l’entrée, la marque vue et pose le curseur sur son titre', …);
it('après une décision, ouvre la suivante et l’annonce ; la dernière ramène à la liste', …);
it('ignore le second clic d’un double-clic, tombé sur l’entrée suivante', …); // une seule requête
it('passe en revue : avancement, passer, bilan de fin', …); // « 3 faites, 8 restantes »
it('corrige le titre, la nature et le client au même endroit', …);
it('change l’échéance sans mettre en attente, et l’inverse', …);
it('garde la fiche client en place, même sans client', …);
it('remet à décider une entrée en attente', …);
```

- [ ] **Step 2 à 4:** FAIL, écrire, PASS (avec `Volet.test.tsx` et `Lecture.test.tsx`). **Step 5:** commit.

### Task 7: Ce que montre chaque nature

**Files:**
- Create: `Contenu.tsx`, `Contenu.test.tsx`, `useBrouillon.ts`
- Modify: `web/src/pages/inbox/{Proposition,DossierRendezVous,CompteRendu,ReponseCampagne}.tsx` (déplacés dans `messages/inbox/`, bouton principal rendu par `Pied`)

**Interfaces:**
- Produces : `useBrouillon(slug, id, depart): [texte, setTexte, etat: 'garde' | 'en_cours' | 'echec']` : enregistre 800 ms après la dernière frappe et en quittant l'entrée ; une relecture de la liste ne remplace jamais un texte modifié ici.

| Nature | Bouton principal | Second choix |
| --- | --- | --- |
| Suite de visio | Valider ces N choix, ou Classer sans rien créer | |
| Compte rendu | Ranger le compte rendu | |
| Mail avec brouillon | Ouvrir le brouillon | Copier la réponse |
| Mail sans brouillon | Répondre dans Gmail ; Lire la conversation si elle est copiée | C'est déjà fait |
| LinkedIn | Copier et ouvrir LinkedIn, puis « L'avez-vous envoyée ? » : Oui, classer / Pas encore | |
| Partenaire | Envoyer la réponse | |
| Livre blanc demandé | Envoyer le livre blanc (confirmation) | C'est déjà fait |
| Proposition | Valider | Écarter |
| Devis | Écrire le devis | C'est déjà fait |
| Diagnostic | Ouvrir les diagnostics | C'est déjà fait |
| Autre | En faire une tâche | C'est déjà fait |

- [ ] **Step 1: Tests** : une ligne du tableau par cas (bouton principal unique, bonne requête), plus :

```ts
it('garde la réponse retouchée quand la liste se relit et quand on passe à une autre entrée', …);
it('dit que le texte n’est pas gardé quand le serveur ne répond pas, et réessaie', …);
it('« L’avez-vous envoyée ? » attend encore après un rechargement', …);
it('ferme l’envoi tant que Claude réécrit', …);
it('montre le message d’origine en entier', …);
```

- [ ] **Step 2 à 4:** FAIL, écrire, PASS. **Step 5:** commit.

### Task 8: Ajouter, demander à Claude

**Files:**
- Create: `Ajout.tsx`, `Consigne.tsx`, `Consigne.test.tsx`, `Ajout.test.tsx`

**Interfaces:**
- Consumes: `ouvrirEchange`, `fetchEchange`, `repondreEchange`, `ajouterDepuisEchange`, `ajouterSujet` ; `demanderAssistant`, `fetchAssistant`, `appliquerAssistant`, `ecarterAssistant`, `annulerAssistant`.
- Produces : `<Consigne portee={{ ids } | { entree }} idees placeholder />`, au pied de la liste et dans `Pied`. La réponse s'affiche au-dessus : changements cochés d'avance et un bouton « Valider », ordre conseillé avec « Commencer », ou texte simple. Un brouillon d'entrée peut porter `contactId`, trouvé par le serveur dans le texte (nom complet ou entreprise, une seule correspondance).

- [ ] **Step 1: Tests**

```ts
it('« Ajouter tel quel » crée l’entrée sans Claude et l’ouvre', …);
it('« Ajouter avec Claude » attend, puis ouvre l’entrée prête à corriger', …);
it('depuis la vue d’un client, le client est repris et peut se retirer', …);
it('porte sur la liste affichée, ou sur la sélection', …); // ids envoyés
it('montre les changements, applique ceux qui restent cochés, et annule', …);
it('garde la demande écrite quand Claude n’a pas compris', …);
it('ouvre la première entrée de l’ordre conseillé', …);
it('« Revenir au texte d’avant » rend la réponse d’origine', …);
it('Claude arrêté : la demande est fermée et l’écran le dit, tout le reste se décide', …);
```

- [ ] **Step 2 à 4:** FAIL, écrire, PASS. « Claude à l'arrêt » vient de l'état de l'exécuteur déjà lu par l'écran Routines. **Step 5:** commit.

### Task 9: Traitées, Faites par Claude, fraîcheur et pont entre les onglets

**Files:**
- Create: `Traitees.tsx`, `Traitees.test.tsx`
- Modify: `../Fraicheur.tsx`, `../Mails.tsx`, `../Liste.tsx`, `Entrees.tsx`

**Interfaces:**
- « Traitées » : par jour, et par rangement (`lot`) avec « Tout remettre ». « Faites par Claude » : `traitePar` différent de `pilote`.
- La fraîcheur de l'Inbox dit, par source, l'heure du dernier passage (mails, site et partenaires, LinkedIn, rangement) et lance chacune : `lancerRoutine(slug, 'inbox')`, `actualiserLinkedin`, `lancerRoutine(slug, 'linkedin')`, `lancerTri`. Elle remplace les trois boutons actuels.
- Pont : `GET /api/i/:slug/messages/colonne` donne déjà l'entreprise d'un libellé ; `e:<id>` et `l:<id>` se correspondent par elle.

- [ ] **Step 1: Tests**

```ts
it('range les entrées traitées par jour et par rangement, et remet un rangement entier', …);
it('un message parti se relit et ne se reprend pas', …);
it('« Faites par Claude » montre ce qui l’a été sans le pilote', …);
it('dit l’heure de chaque source et lance celle qu’on choisit', …);
it('garde le client en passant d’un onglet à l’autre', …);
it('compte les décisions d’un client dans ses mails, et l’inverse', …);
```

- [ ] **Step 2 à 4:** FAIL, écrire, PASS. **Step 5:** commit.

### Task 10: Retirer l'ancien écran, contrôler, mettre en service

- [ ] **Step 1:** supprimer `web/src/pages/Inbox.tsx`, `web/src/pages/inbox/{Assistant,BarreLot,Tri,ReponsePreparee}.tsx`, leurs tests et leurs styles, une fois vérifié que chaque comportement testé existe dans le nouvel écran (tableau test par test dans la PR). Les anciens liens (`/inbox`, `/inbox/<id>`, signal du Cockpit, recherche) mènent au bon endroit.
- [ ] **Step 2:** parcours entier au clavier seul ; axe-core sur chaque état aux quatre largeurs ; ambiances ; comparaison à la maquette, écarts corrigés ou notés.
- [ ] **Step 3:** `npm run verify`, relecture neuve, corrections, **PR 2**, CI, merge, déploiement, contrôle.
- [ ] **Step 4:** second cerveau, mémoire, explication à Marc.

## Laissé pour plus tard, volontairement

- **Écrire et envoyer un mail depuis une entrée**, signature, envoi programmé : livraison 3.
- **Compte rendu mis au propre par Claude, enregistrement libre à ranger** : livraison 6, avec la visio.
- **« Faire préparer par Claude »** un devis ou un rapport : aucun service ne le fait encore ; l'entrée ouvre l'écran où ils s'écrivent.
- **Les nouvelles règles qui alimentent l'Inbox** : livraison 7.
