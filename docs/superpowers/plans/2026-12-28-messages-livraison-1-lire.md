# Messages, livraison 1 : lire ses mails dans l'OS — plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Marc ouvre « Messages », passe de l'onglet Mails à l'onglet Inbox, et lit sa vraie boîte dans l'OS : conversations, libellés, recherche, fiche client à côté.

**Architecture:** L'OS copie la boîte dans sa base ; tout l'écran lit cette copie. Un lecteur (`SourceMail`) isole le fournisseur : Gmail ici, Infomaniak à la livraison 3, sans toucher au reste. Une minuterie fait un petit passage par minute (nouveautés d'abord, puis la suite de la première copie) ; rien n'est écrit dans la boîte.

**Tech Stack:** TypeScript, Fastify, Drizzle (PostgreSQL 18, RLS par instance), zod, React 19, vitest, DOMPurify. Aucune dépendance ajoutée.

**Spec:** `docs/superpowers/specs/2026-12-26-section-messages-design.md`. Disposition, gestes et textes : maquette hors dépôt `private/maquettes/messages-agenda.html`, sources dans `private/maquettes/atelier/src/` (`principal.jsx`, `mails.jsx`, `commun.jsx`, `style.css`), à lire dans le dossier principal du poste. Ne jamais en copier les données.

## Global Constraints

- Dépôt public : données fictives partout (`*.example`), aucun libellé, nom ou adresse réels, même en commentaire.
- **Lecture seule** : aucun appel Google autre que `GET` depuis `src/messages/`. L'autorisation actuelle (`gmail.readonly`) suffit ; ne rien ajouter à `SCOPES`.
- Le branchement actuel de la messagerie ne change pas : routines, LinkedIn et historique des fiches continuent de lire Gmail en direct. La seconde boîte n'est pas copiée.
- Le contenu d'un mail n'apparaît ni dans les journaux du serveur, ni dans `logEvent`, ni dans une erreur, ni dans une vue `v_*` (lue par les outils MCP). Aucun mail n'est envoyé à Claude dans cette livraison.
- Seule une instance de type `propre` copie sa boîte.
- Aucune transaction ouverte pendant un appel réseau.
- Quota Gmail : 6 000 unités par minute et par utilisateur, 60 par message lu en entier. L'OS n'en lit pas plus de **60 par passage**, un passage par minute, pour laisser de la place aux routines.
- Interface en français, sans emoji, charte et icônes de l'OS ; une icône absente s'ajoute dans `web/src/icons.tsx` depuis `commun.jsx`.
- Accessibilité : tout au clavier, axe-core sans erreur, contrastes AA, cibles de 24 px (40 px au téléphone). Largeurs contrôlées : 360, 768, 1280, 1440 px.
- Une PR par groupe de tâches (indiqué plus bas), `npm run verify` vert avant chaque commit, jamais `git add -A`.
- Attendre le merge de la PR 569 (migration) et de la branche « routines visibles » (`src/app.ts`, `web/src/api.ts`, `Inbox.tsx`, `Aujourdhui.tsx`) avant la tâche 2. Une branche par PR, partie d'un `origin/main` à jour ; le numéro de migration se prend à ce moment-là.

## Review Focus

1. Mail bancal (sans objet, sans expéditeur, sans `Message-ID`, caractère nul dans le texte, en-tête démesuré) : il s'affiche avec ce qu'on sait, et ne bloque jamais la copie des suivants. → tâches 3, 4 et 5
2. Serveur arrêté deux semaines, historique Gmail expiré : la copie se rattrape seule, sans doublon, et retire ce qui a été supprimé entre-temps. → tâche 5
3. Un mail arrive pendant que Marc lit ou descend dans la liste : ni la conversation ouverte, ni le défilement, ni le curseur ne bougent. → tâche 7
4. Marc reconnecte Google avec le mauvais compte : l'OS arrête la copie et le dit, sans jamais mélanger deux boîtes. → tâche 5
5. Lettre d'information énorme ou piégée (script, formulaire, image espionne, lien trompeur) : rien ne s'exécute, rien ne se charge, l'écran reste fluide. → tâche 8

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `src/messages/schema.ts` | Tables de la copie |
| `src/messages/types.ts` | `SourceMail`, `MessageLu`, `LibelleLu` |
| `src/messages/gmail.ts` | Lecteur Gmail |
| `src/messages/copie.ts` | Ranger, retirer, recalculer les conversations, chercher |
| `src/messages/passage.ts` | Un passage, la minuterie |
| `src/messages/lecture.ts` | Listes, conversation, colonne, recherche |
| `src/messages/fiche.ts` | Contact d'une conversation, lien à la main |
| `src/messages/routes.ts` | `/api/i/:slug/mails…` |
| `web/src/messages.ts` | Types et appels de l'écran (pas dans `api.ts`) |
| `web/src/pages/messages/` | `Messages`, `Mails`, `Colonne`, `Liste`, `Lecture`, `Volet`, `messages.css` |

---

## PR 1 : une visio garde son entreprise

### Task 1 : `creerVisio` enregistre ses liens

**Files:**
- Modify: `src/visio/service.ts` (après `creerRendezVousDansTx`)
- Test: `src/visio/service.test.ts`

**Interfaces:**
- Consumes: `rdvEntreprises`, `rdvContacts`, `contactEmails` (`src/crm/schema.ts`) ; `rendezVousDe(tx, kind, id)` (`src/crm/rdv-liens.ts`) ; `cree.ligneId`.

- [ ] **Step 1 : tests qui échouent**
  - « relie la visio à l'entreprise choisie » : après `creerVisio`, `rendezVousDe(tx, 'entreprise', entreprisePropre)` contient `r.id`.
  - « relie les invités connus » : un contact dont `contact_emails` contient l'adresse invitée voit la visio par `rendezVousDe(tx, 'contact', id)` ; une adresse portée par deux contacts n'en relie aucun ; une adresse d'un contact d'une autre instance non plus.
- [ ] **Step 2 :** `npx vitest run src/visio/service.test.ts` : ces tests échouent (liste vide).
- [ ] **Step 3 :** dans la même transaction, insérer la ligne `rdvEntreprises`, puis une ligne `rdvContacts` par adresse invitée portée par un seul contact de l'instance. `onConflictDoNothing` sur les deux.
- [ ] **Step 4 :** tests verts, `npm run verify`.
- [ ] **Step 5 :** commit « Visio : relier l'entreprise et les invités connus ».

---

## PR 2 : la section et ses deux onglets

### Task 2 : « Messages » dans le menu, l'Inbox dans son onglet

**Files:**
- Create: `web/src/pages/messages/Messages.tsx`, `web/src/pages/messages/messages.css`
- Create: `web/public/polices/*.woff2` (Archivo, IBM Plex Mono, licence OFL)
- Modify: `web/src/nav.ts`, `web/src/App.tsx`, `web/src/shell/Sidebar.tsx`, `web/src/pages/Cockpit.tsx`, `web/src/pages/Radar.tsx:116` (« Répondre depuis l'Inbox »), `web/src/organigrammeInstance.ts:21,268`, `web/index.html:11-15`, `web/src/styles.css`
- Test: `web/src/pages/messages/Messages.test.tsx`, `web/src/nav.test.ts`, `web/src/shell/Sidebar.test.tsx`, `web/src/pages/Cockpit.test.tsx`, `web/src/pages/Radar.test.tsx:299`

**Interfaces:**
- Consumes: `Inbox` (`web/src/pages/Inbox.tsx`, inchangé) et ses props ; `useLibelles()`.
- Produces:

```ts
export type OngletMessages = 'mails' | 'inbox';
export function Messages(p: {
  slug: string;
  onglet?: OngletMessages; // absent : dernier onglet utilisé, sinon « inbox »
  conversation?: string; // ouvre Mails sur cette conversation
  aDecider: number; // pastille de l'onglet Inbox
  inbox: Omit<Parameters<typeof Inbox>[0], 'slug'>;
}): ReactElement;
```

Adresses : `#/<slug>/messages/onglet/mails`, `…/onglet/inbox`, `…/mail/<uuid>`. `readHash` rend aussi `q` et `ajout`, lus après le `?` comme `depuis` ; `?ajout=1` ouvre le formulaire d'ajout de l'Inbox. `#/<slug>/inbox` et `#/<slug>/validations` sortent d'`ANCIENNES_VUES` et mènent à `…/messages/onglet/inbox` (même procédé que `plan-com` dans `readHash`). Les liens d'Autis, du Portefeuille et des fiches vers `#/<slug>/cockpit` restent justes : le signal du Cockpit mène à l'Inbox. Dernier onglet gardé sous `simatis.messages.onglet` (localStorage, lecture protégée comme dans `Sidebar`).

- [ ] **Step 1 : tests qui échouent**
  - `nav.test.ts` : « Ma journée » vaut `['cockpit', 'messages', 'agenda']` ; `isBuilt('messages')` ; `vueCanonique('brief')` reste `'cockpit'` ; le test des anciens écrans (`nav.test.ts:41`) ne porte plus sur `validations` ni `inbox`.
  - `Sidebar.test.tsx` : Cockpit, Messages, Agenda sont épinglés dans cet ordre ; la pastille de l'Inbox est sur Messages, plus sur Cockpit ; Messages n'a pas d'étoile.
  - `Messages.test.tsx` (avec `Inbox` factice) : deux `role="tab"` nommés « Mails » et « Inbox » ; flèches gauche et droite changent d'onglet et déplacent le focus ; le dernier onglet est repris au montage suivant ; en version essentielle l'onglet s'appelle « À traiter » ; l'onglet Mails affiche « Votre boîte n'est pas encore dans l'OS ».
  - `Cockpit.test.tsx` : cliquer le signal de l'Inbox met `location.hash` à `#/demo/messages/onglet/inbox` ; aucune fenêtre ne s'ouvre.
  - `App` : `#/demo/inbox` et `#/demo/validations` affichent l'onglet Inbox ; le bouton Retour revient à l'onglet précédent.
  - `web/index.html` ne contient plus `fonts.googleapis.com` ni `fonts.gstatic.com`.
- [ ] **Step 2 :** `npx vitest run web/src` : échecs attendus sur ces tests seulement.
- [ ] **Step 3 : code.** Icône `mail`. `compteurs` devient `{ agenda, messages, 'rendez-vous' }`. Le bouton « + » et l'emplacement `entete-slot` de l'en-tête passent de `view === 'cockpit'` à l'onglet Inbox ; sur le Cockpit, le « + » mène à `…/onglet/inbox?ajout=1`. Dans `Cockpit.tsx`, retirer la fenêtre, `ouvert`, `version` et les props d'ajout ; ne pas toucher `Aujourdhui.tsx` (sa prop `version` est facultative). Onglets « classeur » repris de `principal.jsx` (`Messages`, `Onglet`) et `style.css`, avec les variables de couleur de l'OS. Polices : `@font-face` en `font-display: swap`, mêmes graisses qu'aujourd'hui (Archivo 400 à 800, IBM Plex Mono 500 et 600).
- [ ] **Step 4 :** tests verts, `npm run verify`.
- [ ] **Step 5 : navigateur** aux quatre largeurs : onglets, Retour, ancien lien `#/<slug>/inbox`, traitement d'une entrée fictive, pastille qui suit, aucune requête vers Google dans l'onglet réseau.
- [ ] **Step 6 :** commit « Messages : section à deux onglets, Inbox en pleine page ».

---

## PR 3 : la copie de la boîte

### Task 3 : tables et rangement

**Files:**
- Create: `src/messages/schema.ts`, `src/messages/types.ts`, `src/messages/copie.ts`, migration Drizzle (`npm run db:generate`)
- Modify: `src/db/metier-tables.ts` (enfants avant parents), `src/crm/suppression.ts` (`REFERENCES`), `src/db/roles.ts` (droit d'exécuter `mail_chercher`)
- Test: `src/messages/copie.test.ts`

**Interfaces — Produces:**

```ts
export type Adresse = { nom: string | null; adresse: string };
export type Emplacement = 'boite' | 'envoyes' | 'brouillons' | 'spam' | 'corbeille';
export type PieceLue = { cle: string; nom: string; type: string; taille: number; cid: string | null };
export type MessageLu = {
  cle: string; // identifiant chez le fournisseur
  cleFil: string;
  messageId: string | null;
  enReponseA: string | null;
  references: string[];
  de: Adresse | null;
  a: Adresse[];
  cc: Adresse[];
  objet: string | null;
  recuLe: Date;
  extrait: string;
  texte: string | null;
  html: string | null;
  tronque: boolean;
  automatique: boolean;
  lu: boolean;
  suivi: boolean;
  emplacements: Emplacement[];
  libelles: string[]; // clés du fournisseur
  pieces: PieceLue[];
};
export type LibelleLu = { cle: string; nom: string; fond: string | null; encre: string | null };

export function normaliser(texte: string): string;
export function rangerMessages(tx: Tx, boite: Boite, lus: MessageLu[], maintenant: Date): Promise<string[]>; // conversations touchées
export function retirerMessages(tx: Tx, boite: Boite, cles: string[]): Promise<string[]>;
export function rangerLibelles(tx: Tx, boite: Boite, lus: LibelleLu[]): Promise<void>;
export function recalculer(tx: Tx, conversations: string[]): Promise<void>;
export function chercher(tx: Tx, saisie: string): Promise<string[]>; // conversations de l'instance courante, la plus récente d'abord, 500 au plus
```

Tables, toutes avec `metierColumns()` et `instanceIsolation` ; suppressions en cascade depuis la boîte :

| Table | Colonnes propres |
| --- | --- |
| `mail_boites` | `adresse`, `alias text[]`, `fournisseur` (`gmail`, `infomaniak`), `total`, `repere`, `curseur`, `a_lire text[]`, `copie_debut_at`, `copie_finie_at`, `releve_at`, `echecs`, `prochain_essai_at`, `erreur` ; unique (instance, adresse) |
| `mail_conversations` | `boite_id`, `cle_fil`, `objet`, `extrait`, `interlocuteurs jsonb`, `dernier_at`, `nb_messages`, `non_lus`, `en_boite`, `suivi`, `envoye`, `brouillon`, `spam`, `corbeille`, `pieces`, `attend_reponse`, `sans_reponse_at`, `contact_id` (choix manuel) ; unique (boîte, `cle_fil`) ; index (instance, `en_boite`, `dernier_at`) |
| `mail_messages` | les champs de `MessageLu` sauf `libelles` et `pieces`, `conversation_id`, `vu_at` (dernière lecture chez le fournisseur), `recherche text`, `index_recherche tsvector` calculée et stockée (`to_tsvector('simple', recherche)`) ; unique (boîte, `cle`) ; index sur `message_id` ; index GIN sur `index_recherche` |
| `mail_pieces` | `message_id`, puis les champs de `PieceLue` |
| `mail_libelles` | `boite_id`, `cle`, `nom`, `fond`, `encre`, `entreprise_id` ; unique (boîte, `cle`) |
| `mail_message_libelles` | `message_id`, `libelle_id` ; unique (les deux) |

Règles :
- `normaliser` : sans accents, minuscules, tout caractère qui n'est ni lettre ni chiffre devient une espace (`paul@acme.example` donne `paul acme example`). `recherche` = objet, noms, adresses, texte et noms des pièces, coupé à 200 000 caractères.
- **La recherche passe par une fonction SQL** `mail_chercher(q tsquery)`, `SECURITY DEFINER`, `search_path` fixé, qui filtre elle-même `instance_id` sur `app.instance_id`, exclut spam et corbeille, et rend les conversations. Sans elle, la RLS interdit l'index : essai du 28 décembre sur 40 000 mails fictifs, 1 650 ms avec l'index prévu au départ, 435 ms avec la colonne calculée, 1 ms avec la fonction. Exécution retirée à `PUBLIC` dans la migration et donnée au seul rôle de l'application dans `ensureAppRole` : le rôle de lecture des outils MCP ne doit pas pouvoir l'appeler.
- Avant d'écrire : retirer les caractères nuls (PostgreSQL les refuse), couper `messageId`, `enReponseA`, chaque référence, l'objet et chaque adresse à 1 000 caractères, `texte` et `html` à 1 000 000 avec `tronque`.
- Une conversation est `en_boite`, `suivi`, `envoye`, `brouillon` ou `pieces` dès qu'un message l'est ; `spam` ou `corbeille` seulement si tous le sont. Une conversation vide est supprimée. `dernier_at`, `extrait` et `interlocuteurs` ignorent les brouillons quand il existe un autre message.
- `attend_reponse` : le dernier message hors brouillon n'est pas dans `envoyes`, n'est pas `automatique`, et `a` contient l'adresse de la boîte ou l'un de ses alias.
- Un message rangé deux fois est mis à jour, jamais doublé. `contact_id` et `sans_reponse_at` ne sont jamais touchés par la copie.

- [ ] **Step 1 : tests qui échouent** (`setupTestApp`, instance fictive)
  - « regroupe par fil et compte les non lus » : trois messages, deux fils, `nb_messages` 2 et 1.
  - « ne double pas un message relu » : ranger deux fois, puis lu et archivé : une ligne, `non_lus` 0, `en_boite` faux.
  - « garde plusieurs libellés par conversation ».
  - « attend une réponse » en tableau : dernier d'une personne à moi `true` ; à un de mes alias `true` ; en copie `false` ; `automatique` `false` ; dernier envoyé par moi `false` ; brouillon après un message reçu `true`.
  - « supprime la conversation vidée de ses messages », et « ne touche pas au contact choisi à la main ».
  - « range un mail au caractère nul et à l'en-tête démesuré » : `'a\u0000b'` donne `ab`, un `Message-ID` de 10 000 caractères est coupé.
  - « isole deux instances » : rien d'une boîte n'est visible depuis l'autre, `chercher` compris ; sans instance courante, `chercher` ne rend rien.
  - « le rôle de lecture ne peut pas chercher dans les mails » : `select mail_chercher(…)` sous `lectureRole` est refusé.
  - « aucune vue de lecture n'expose les mails » : aucune vue `v_%` dont la définition contient `mail_messages` ou `mail_conversations`.
- [ ] **Step 2 :** `npx vitest run src/messages/copie.test.ts` : échec, module absent.
- [ ] **Step 3 : code** selon les signatures. `REFERENCES` reçoit `mail_conversations.contact_id` (contact) et `mail_libelles.entreprise_id` (entreprise) : le test de `suppression.test.ts` l'exige.
- [ ] **Step 4 :** tests verts, dont `src/crm/suppression.test.ts`, `src/db/migrations-check.test.ts`, `src/transfert`.
- [ ] **Step 5 :** commit « Messages : tables de la copie et regroupement en conversations ».

### Task 4 : lecteur Gmail

**Files:**
- Create: `src/messages/gmail.ts`
- Test: `src/messages/gmail.test.ts` (Google fictif, comme `src/connecteurs/google/lecture.test.ts`)

**Interfaces:**
- Consumes: `googleApi`, `GoogleError`, `estAutomatique`.
- Produces:

```ts
export type SourceMail = {
  profil(): Promise<{ adresse: string; total: number; repere: string }>;
  alias(): Promise<string[]>; // autres adresses d'envoi de la boîte
  libelles(): Promise<LibelleLu[]>;
  lister(curseur: string | null): Promise<{ cles: string[]; suivant: string | null }>;
  lire(cles: string[]): Promise<{ lus: MessageLu[]; absents: string[]; illisibles: string[] }>;
  // null : repère expiré, tout est à relire
  changements(repere: string): Promise<{ touches: string[]; supprimes: string[]; repere: string } | null>;
  piece(cleMessage: string, clePiece: string): Promise<Buffer>;
  lien(cleFil: string): string; // ouvre la conversation chez le fournisseur
};
export class SourceIndisponible extends Error { constructor(message: string, readonly aReconnecter: boolean) }
export function sourceGmail(ctx: Pick<SyncCtx, 'secrets' | 'instance'>, options?: GoogleOptions): SourceMail;
```

Règles :
- `lister` : `messages.list`, 100 par page, `includeSpamTrash=true`. D'abord `q=newer_than:30d -in:chats`, puis `q=-in:chats` : l'ordre des résultats n'est pas documenté, la première tranche garantit les plus récents. Le curseur est un JSON opaque `{ tranche, page }`.
- `lire` : `format=full`, 8 à la fois. Un 404 va dans `absents` ; un message dont la structure ne se lit pas va dans `illisibles` ; aucun des deux n'arrête les autres.
- `changements` : `history.list` jusqu'à la dernière page, qui donne le nouveau repère ; un message ajouté puis supprimé n'est que dans `supprimes` ; HTTP 404 rend `null`.
- Étiquettes système : `INBOX` boîte, `SENT` envoyés, `DRAFT` brouillons, `SPAM`, `TRASH` corbeille, `UNREAD` non lu, `STARRED` suivi ; les autres étiquettes système sont ignorées. Couleur : `labels.get` par libellé `user` (`list` ne la donne pas).
- `recuLe` = `internalDate`. Expéditeur absent : `null`. Pièce = partie avec un nom de fichier, ou un `Content-ID` d'image ; sa clé est le `partId`, seul identifiant que Google garantit stable : `piece` relit le message pour trouver l'`attachmentId` du moment.
- `alias` : `settings.sendAs.list` (permis par `gmail.readonly`), adresses au `verificationStatus` `accepted`, en minuscules.
- 401 ou `invalid_grant` : `SourceIndisponible` avec `aReconnecter`, message « Google demande de reconnecter votre boîte dans Paramètres > Connexions. ». 403 de quota, 429, 5xx, réseau : `aReconnecter` faux, « Gmail ne répond pas. ». Le message ne reprend jamais la réponse brute.

- [ ] **Step 1 : tests qui échouent**
  - « lit un message complet » : en-têtes accentués, `"Client, Paul" <paul@client.example>` parmi deux destinataires, texte et HTML, pièce et image intégrée, étiquettes traduites.
  - « lit un mail bancal » : sans `Subject`, `From` ni `Message-ID` : objet, `de` et `messageId` à `null`, date reçue présente.
  - « un message illisible n'arrête pas les autres », « un message disparu est signalé absent ».
  - « commence par les 30 derniers jours, puis tout le reste ».
  - « suit l'historique sur plusieurs pages » et « rend null quand le repère a expiré ».
  - « ne fait que des lectures » : toutes les requêtes vers `gmail.googleapis.com` sont des `GET`.
  - « distingue quota et reconnexion ».
  - « rend la pièce même si son `attachmentId` a changé » ; « ne garde que les alias vérifiés ».
- [ ] **Step 2 :** `npx vitest run src/messages/gmail.test.ts` : échec, module absent.
- [ ] **Step 3 : code** selon l'interface.
- [ ] **Step 4 :** tests verts.
- [ ] **Step 5 :** commit « Messages : lecteur Gmail en lecture seule ».

### Task 5 : un passage par minute, démarrer, arrêter

**Files:**
- Create: `src/messages/passage.ts`, `src/messages/routes.ts`
- Modify: `src/app.ts` (`registerMessagesRoutes(app, { db, secretsDir, googleFetch })`), `src/server.ts` (minuterie, arrêt avec les autres)
- Test: `src/messages/passage.test.ts`, `src/messages/routes.test.ts`

**Interfaces — Produces:**

```ts
export const LOT = 60;
export function passer(db: Database, instance: Instance, source: SourceMail, maintenant?: Date): Promise<void>;
export function startCopieMails(db: Database, o: { secretsDir: string; everyMs?: number; onError: (message: string, slug: string) => void }): () => void;
export type EtatBoite =
  | { etat: 'indisponible'; raison: 'espace' | 'connexion' } // pas l'espace de Marc, ou aucune boîte Gmail branchée
  | { etat: 'a_copier'; adresse: string }
  | { etat: 'copie' | 'a_jour'; adresse: string; copies: number; total: number; releveLe: string | null; erreur: string | null; aReconnecter: boolean };
// Une boîte déjà copiée reste lisible même débranchée : jamais « indisponible », mais aReconnecter.
```

| Route | Effet |
| --- | --- |
| `GET /api/i/:slug/mails/etat` | `EtatBoite` |
| `POST /api/i/:slug/mails/boite` | crée la boîte et lance un premier passage ; 409 si `indisponible` |
| `DELETE /api/i/:slug/mails/boite` | efface la copie, jamais la boîte |
| `POST /api/i/:slug/mails/actualiser` | un passage tout de suite, ou rien s'il y en a déjà un |

Un passage, dans cet ordre, chaque écriture dans sa propre transaction :
1. `profil()` : si l'adresse n'est pas celle de la boîte, ne rien lire ni écrire de plus, `erreur` = « Google est connecté à un autre compte. Reconnectez {adresse} dans Paramètres > Connexions. », `aReconnecter` vrai. Sans `repere` : `libelles()` et `alias()`, repère gardé **avant** la première liste, `copie_debut_at` posé. Libellés et alias relus une fois par heure ensuite.
2. `changements(repere)` : touchés en tête de `a_lire` (sans doublon), supprimés retirés, repère avancé dans la même transaction. `null` : repère neuf, `copie_debut_at = maintenant`, `curseur` et `copie_finie_at` vidés ; tout est relu.
3. `a_lire` compte moins de `LOT` clés et copie non finie : une page de `lister`, sans les messages dont `vu_at >= copie_debut_at`, ajoutée en fin de file.
4. Plus de page et file vide : `copie_finie_at` posé, et les messages dont `vu_at < copie_debut_at` sont retirés (supprimés pendant l'arrêt).
5. `lire` les `LOT` premières clés, `rangerMessages`, `recalculer`, clés sorties de la file, y compris les absentes et les illisibles. Si le lot ne s'écrit pas, reprendre message par message : seul le fautif est compté illisible. Un illisible déjà copié garde son contenu et reçoit `vu_at`.

Panne : la file et le repère restent, `echecs + 1`, `prochain_essai_at` dans 1, 2, 4, 8, 16 puis 30 minutes. Un succès remet à zéro. Deux passages ne se chevauchent jamais sur une même boîte. Si la copie est effacée pendant un passage, celui-ci s'arrête sans rien réécrire.

- [ ] **Step 1 : tests qui échouent** (`SourceMail` fictive en mémoire)
  - « copie 150 messages en trois passages, sans doublon » ; « reprend après un arrêt au milieu ».
  - « un nouveau mail passe devant la première copie ».
  - « un message illisible ou impossible à écrire sort de la file, les 59 autres sont rangés et la copie se termine ».
  - « un autre compte Google : rien n'est lu ni mélangé, l'état le dit, et tout reprend une fois le bon compte revenu ».
  - « effacer pendant un passage n'en laisse rien ».
  - « repère expiré : relit tout, retire ce qui a été supprimé, garde les contacts choisis à la main ».
  - « panne : garde la file, espace les essais, puis reprend » ; « à reconnecter : l'état le dit ».
  - « ne copie que l'espace propre » ; « deux passages simultanés n'en font qu'un ».
  - Routes : état de chaque cas ; `DELETE` vide toutes les tables `mail_*` de l'instance et laisse `connexions` intacte ; une erreur rendue ou journalisée ne contient ni objet, ni adresse d'un correspondant, ni texte d'un message (chercher une chaîne témoin).
- [ ] **Step 2 :** `npx vitest run src/messages` : échecs attendus.
- [ ] **Step 3 : code.**
- [ ] **Step 4 :** tests verts, `npm run verify`.
- [ ] **Step 5 :** commit « Messages : copie de la boîte en tâche de fond ».

---

## PR 4 : l'écran Mails

### Task 6 : ce que lit l'écran

**Files:**
- Create: `src/messages/lecture.ts`
- Modify: `src/messages/routes.ts`
- Test: `src/messages/lecture.test.ts`

**Interfaces — Produces** (repris à l'identique dans `web/src/messages.ts`) :

```ts
export type VueMails = 'boite' | 'suivis' | 'envoyes' | 'brouillons' | 'tous' | 'spam' | 'corbeille' | `l:${string}`;
export type LigneMail = {
  id: string; objet: string | null; extrait: string; interlocuteurs: Adresse[]; dernierDeMoi: boolean; moi: boolean;
  dernierLe: string; nbMessages: number; nonLu: boolean; suivi: boolean; enBoite: boolean; pieces: boolean; libelles: string[];
};
export type PageMails = { aRepondre: LigneMail[]; lignes: LigneMail[]; suite: string | null };
export type Colonne = {
  nonLus: number; suivis: number; brouillons: number;
  libelles: { id: string; nom: string; fond: string | null; encre: string | null; entreprise: { id: string; nom: string } | null; nonLus: number }[];
};
export type MessageVue = {
  id: string; de: Adresse | null; a: Adresse[]; cc: Adresse[]; recuLe: string; deMoi: boolean; brouillon: boolean; extrait: string;
  texte: string | null; html: string | null; tronque: boolean;
  pieces: { id: string; nom: string; type: string; taille: number; integree: boolean }[];
};
export type ConversationVue = { ligne: LigneMail; messages: MessageVue[]; attendReponse: boolean; lien: string };
```

| Route | Rend |
| --- | --- |
| `GET …/mails/colonne` | `Colonne` |
| `GET …/mails?vue=&filtre=tous\|nonlus\|pj&q=&suite=` | `PageMails`, 50 lignes, la plus récente d'abord |
| `GET …/mails/conversations/:id` | `ConversationVue`, messages du plus ancien au plus récent |
| `POST …/mails/conversations/:id/sans-reponse` `{ oui }` | pose ou retire `sans_reponse_at` |
| `GET …/mails/messages/:id/images` | images intégrées, `{ [cid]: 'data:…' }`, PNG, JPEG, GIF, WebP, 5 Mo au plus |
| `GET …/mails/pieces/:id` | le fichier, toujours en téléchargement (`attachment`, `nosniff`) |
| `PUT …/mails/libelles/:id` `{ entrepriseId \| null }` | relie un libellé à une entreprise |

Règles : `aRepondre` n'est rempli que pour `boite`, sans filtre ni recherche, première page ; ces lignes ne figurent pas dans `lignes`. Condition : `en_boite`, `attend_reponse`, `dernier_at` de moins de 30 jours, `sans_reponse_at` nul ou antérieur à `dernier_at`. Spam et corbeille ne paraissent que dans leur vue. Recherche : `chercher` ; chaque mot normalisé, en préfixe, tous exigés dans un même message. Libellé dont le dernier segment (après `/`) est le nom exact d'une seule entreprise, une fois normalisé : relié d'office à l'arrivée du libellé, jamais ensuite.

- [ ] **Step 1 : tests qui échouent** : contenu de chaque vue ; `aRepondre` à 29 et 31 jours, après « sans réponse », puis après un nouveau message reçu (la conversation revient) ; pagination de 120 lignes sans trou ni doublon alors qu'un mail arrive entre deux pages ; recherche « etude acme » qui trouve « Étude » écrit à `paul@acme.example`, et une saisie `a' & !` qui ne casse rien ; conversation, pièce ou libellé d'une autre instance : 404 ; pièce HTML servie en téléchargement ; libellé relié d'office, homonymes non reliés.
- [ ] **Step 2 :** `npx vitest run src/messages/lecture.test.ts` : échecs attendus.
- [ ] **Step 3 : code.**
- [ ] **Step 4 :** tests verts.
- [ ] **Step 5 : vitesse.** Remplir une base de test de 40 000 messages fictifs et mesurer `boite`, un libellé et une recherche : moins de 200 ms chacun sur le poste, avec le rôle de l'application (la RLS change le plan d'exécution). Au-delà, corriger avant de continuer. Noter les mesures dans la PR.
- [ ] **Step 6 :** commit « Messages : listes, conversations et recherche ».

### Task 7 : colonne et liste

**Files:**
- Create: `web/src/messages.ts`, `web/src/pages/messages/Mails.tsx`, `Colonne.tsx`, `Liste.tsx`
- Modify: `Messages.tsx`, `messages.css`, `web/src/App.tsx` (compteur de non lus de l'onglet)
- Test: `web/src/pages/messages/Mails.test.tsx`

**Interfaces — Produces:** `Mails({ slug, conversation }: { slug: string; conversation?: string })`. Ouvrir une ligne va à `#/<slug>/messages/mail/<id>`.

Repris de `NavMails`, `Liste` et `Ligne` (`mails.jsx`), avec ces écarts tant qu'on ne fait que lire : ni « Nouveau mail », ni « En attente », ni case à cocher, ni actions au survol, ni glissement au doigt, ni signatures. L'étoile et le non lu s'affichent sans se cliquer. Rien d'inactif n'est montré.

Textes fixés :
- `a_copier` : « Votre boîte n'est pas encore dans l'OS », « L'OS en garde une copie, reliée à vos clients. Rien ne change dans Gmail. », bouton « Copier ma boîte ».
- `copie` : « Première copie de votre boîte : {copies} mails sur {total} » et « Les plus récents arrivent d'abord. Vous pouvez déjà lire. »
- panne : « Gmail ne répond pas », « Vous lisez la copie de l'OS, à jour à {heure}. »
- `aReconnecter` : le message de `erreur`, puis « Vous lisez la copie de l'OS, à jour à {heure}. » et le bouton « Ouvrir les paramètres » (`#/<slug>/parametres`, la rubrique Connexions n'a pas d'adresse propre).
- `indisponible`, connexion : « Aucune boîte n'est branchée sur cet espace », même bouton. Autre espace : « Les mails de cet espace ne sont pas copiés ici ».
- Une fois, à la première ouverture : « Ici, vous lisez seulement : ouvrir un mail ne le marque pas comme lu dans Gmail. »
- Sans objet : « (sans objet) ». Sans expéditeur : « Expéditeur inconnu ».

- [ ] **Step 1 : tests qui échouent**
  - chaque état ci-dessus, le chargement (silhouettes, `role="status"`) et les vues vides ;
  - « À répondre » puis « Le reste » ; libellés en deux groupes, « Clients » pour ceux reliés à une entreprise ;
  - nom affiché : « Paul », « Paul, moi », « Moi, Paul », « À : Paul » selon les cas de la maquette ;
  - « une actualisation garde la place » : après l'arrivée d'une ligne, le focus reste sur la même conversation et `scrollTop` suit la ligne regardée ; en bas de liste, un bouton « 1 nouveau mail » remplace le saut ;
  - page suivante au défilement, sans doublon.
- [ ] **Step 2 :** `npx vitest run web/src/pages/messages` : échecs attendus.
- [ ] **Step 3 : code.** Actualisation toutes les 60 secondes, seulement onglet visible.
- [ ] **Step 4 :** tests verts.
- [ ] **Step 5 :** commit « Messages : colonne et liste des mails ».

### Task 8 : la conversation, affichée sans risque

**Files:**
- Create: `web/src/pages/messages/Lecture.tsx`
- Modify: `web/src/pages/ConversationsMail.tsx` (`documentMail`)
- Test: `web/src/pages/messages/Lecture.test.tsx`, `web/src/pages/ConversationsMail.test.tsx`

**Interfaces — Produces:** `documentMail(html: string, o?: { integrees?: Record<string, string>; distantes?: boolean }): string`. Sans second argument, le résultat actuel est inchangé (historique des fiches).

Règles : `integrees` remplace les `cid:` ; `distantes` garde les images `https:` et ajoute `https:` à `img-src` dans la CSP du document. Le lien porte en `title` son adresse réelle ; si son texte ressemble à une adresse d'un autre domaine, le domaine réel est écrit à la suite, entre parenthèses. L'`iframe` a `sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"`, **jamais `allow-scripts`** : la page mesure ainsi sa hauteur (`ResizeObserver` sur le `body` du document) sans qu'un script du mail puisse tourner. Le contenu n'est chargé qu'à l'ouverture du message.

Écran repris de `Lecture` et `Message` : anciens messages repliés, dernier ouvert, texte cité masqué, « 3 sur 41 », précédente, suivante, retour à la même ligne. Actions : « Répondre dans Gmail » (`lien`, nouvel onglet) et « Pas de réponse à faire » quand `attendReponse`, avec « Annuler ». Message coupé : « Ce mail est très long, la fin se lit dans Gmail. »

- [ ] **Step 1 : tests qui échouent**
  - `documentMail` : `<script>`, `onerror`, `<form>`, `<meta refresh>`, `<base>`, `javascript:` et `style="background:url(https://…)"` ne laissent rien d'actif ni de distant ; l'image distante est absente, puis présente avec `distantes` ; `cid:` remplacé ; lien `https://banque.example` pointant vers `https://piege.example` : « piege.example » visible.
  - `iframe` : `sandbox` sans `allow-scripts` (test sur l'attribut).
  - conversation de 12 messages : 11 repliés, un seul contenu chargé.
  - « Afficher les images » n'agit que sur ce message, et l'invitation n'apparaît que s'il y en a.
  - conversation supprimée entre-temps : « Cette conversation n'est plus dans votre boîte », avec le retour à la liste.
- [ ] **Step 2 :** échecs attendus.
- [ ] **Step 3 : code.**
- [ ] **Step 4 :** tests verts, `npm run verify`.
- [ ] **Step 5 : navigateur**, avec une boîte fictive servie par un `googleFetch` de démonstration : lettre d'information large (pas de défilement de la page), mail très long, mail piégé (aucune requête réseau sortante), pièces, quatre largeurs.
- [ ] **Step 6 :** commit « Messages : lecture d'une conversation ».

---

## PR 5 : relié aux clients

### Task 9 : fiche client à côté du mail

**Files:**
- Create: `src/messages/fiche.ts`, `web/src/pages/messages/Volet.tsx`
- Modify: `src/messages/lecture.ts` (`ConversationVue.contact`), `src/messages/routes.ts`, `Lecture.tsx`
- Test: `src/messages/fiche.test.ts`, `web/src/pages/messages/Volet.test.tsx`

**Interfaces:**
- Consumes: `fetchFiche(slug, 'contact', id)` (`FicheDetail` : `liens`, `aVenir`, `rendezVous`, `historique`), `fetchContacts`, `NouveauContact` (`web/src/pages/Contacts.tsx`).
- Produces:

```ts
export type ContactConversation =
  | { etat: 'connu'; id: string; nom: string; choisi: boolean }
  | { etat: 'plusieurs'; candidats: { id: string; nom: string; entreprise: string | null }[] }
  | { etat: 'inconnu'; nom: string | null; adresse: string }
  | { etat: 'aucun' }; // mail automatique, ou échange avec soi-même
export function contactDe(tx: Tx, conversationId: string): Promise<ContactConversation>;
```

`PUT …/mails/conversations/:id/contact` `{ contactId | null }` : choix à la main, jamais écrasé ; `null` revient au choix automatique. Le contact automatique se calcule à la lecture (adresse du dernier interlocuteur extérieur dans `contact_emails`), jamais stocké : une adresse ajoutée à une fiche relie aussitôt ses anciens mails. Un contact choisi puis transféré dans un autre espace est ignoré : retour au choix automatique.

- [ ] **Step 1 : tests qui échouent** : connu par une adresse secondaire ; adresse partagée : `plusieurs`, jamais un choix ; inconnu ; automatique ; choix à la main qui survit à `rangerMessages` ; contact supprimé puis fusionné (la conversation suit la fiche gardée) ; contact d'une autre instance refusé (404) ; contact choisi puis transféré, ignoré. Écran : affaire ouverte, prochain rendez-vous, tâches à faire avec retard signalé, autres mails ; « Créer le contact » prérempli ; « Relier à une fiche existante » ; volet ouvert d'office à partir de 1320 px, son repli est retenu ; replié, le bouton « Fiche » dit « une tâche est en retard ».
- [ ] **Step 2 :** échecs attendus.
- [ ] **Step 3 : code**, sur `Volet` de `mails.jsx`. Les boutons Visio et Rendez-vous attendent la livraison 6 : ne pas les montrer.
- [ ] **Step 4 :** tests verts.
- [ ] **Step 5 :** commit « Messages : fiche client à côté du mail ».

### Task 10 : recherche, clavier, fraîcheur

**Files:**
- Modify: `web/src/shell/Barre.tsx`, `Mails.tsx`, `Liste.tsx`, `Lecture.tsx`, `Messages.tsx`
- Test: `web/src/shell/Barre.test.tsx`, `web/src/pages/messages/Mails.test.tsx`

Règles :
- Barre du haut : dans Messages, un groupe « Mails » de 4 résultats passe en premier, suivi de « Tous les mails qui parlent de « {mot} » », qui ouvre `#/<slug>/messages/onglet/mails?q=<mot>`. Ailleurs, le groupe vient après les fiches. Aucun appel aux mails si l'espace n'a pas de copie. Le mot cherché est encodé dans l'adresse.
- Touches : `j` et `k` déplacent, `o` ou Entrée ouvre, `u` ou Échap revient, `/` cherche. Aucune n'agit dans un champ, avec Cmd, Ctrl ou Alt, ni quand une fenêtre est ouverte.
- À droite des onglets : « À jour à 10 h 18 », « Actualiser », et un menu avec « Arrêter et effacer la copie », confirmé par « La copie sera effacée de l'OS. Vos mails restent dans Gmail. »

- [ ] **Step 1 : tests qui échouent**, un par règle ci-dessus.
- [ ] **Step 2 :** échecs attendus.
- [ ] **Step 3 : code.**
- [ ] **Step 4 :** tests verts, `npm run verify`.
- [ ] **Step 5 :** commit « Messages : recherche, touches et fraîcheur ».

### Task 11 : contrôle complet et mise en service

**Files:** Modify: `docs/EXPLOITATION.md` (copie des mails : où elle est, comment l'effacer, ce qu'elle pèse)

- [ ] **Step 1 :** parcours entier au clavier seul ; axe-core sur chaque état aux quatre largeurs ; comparaison côte à côte avec la maquette, écarts corrigés ou notés.
- [ ] **Step 2 :** revue de code de la branche par un relecteur neuf ; corriger.
- [ ] **Step 3 :** merge sur CI verte, déploiement sur `simatis-mini` selon `AGENTS.md`, contrôle de la migration et de `/health`.
- [ ] **Step 4 :** Marc clique « Copier ma boîte ». Le lendemain, comparer avec Gmail : nombre de mails, dix conversations prises au hasard, chaque libellé et son nombre. Relever la taille de la base et celle de la sauvegarde. Rien de ces relevés ne va dans le dépôt.
- [ ] **Step 5 :** second cerveau (organigramme, feuille de route, structure, `log.md`), mémoire, puis explication pas à pas à Marc.

## Hors de cette livraison

Écrire, répondre, archiver, mettre en attente et signatures (livraison 3) ; nouvel écran de l'Inbox (livraison 2) ; copie des pièces jointes et des originaux (livraison 4 : d'ici là, Gmail les garde et l'OS les ouvre à la demande) ; historique des fiches, qui continue de lire Gmail en direct (livraison 4) ; boîtes des clients et seconde boîte.
