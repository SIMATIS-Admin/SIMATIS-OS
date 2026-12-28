# Messages, livraison 4 : basculer sur Infomaniak

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Passer la messagerie de Gmail à Infomaniak d'un clic, sans perdre ni une conversation, ni un libellé, ni un lien vers une fiche, et sans qu'aucune partie de l'OS ne dépende encore de Gmail.

**Architecture:** Deux PR. A « Lire la copie » : l'interface `Messagerie` existante reçoit une troisième façon de lire, la copie de l'OS, choisie d'office quand elle est à jour ; LinkedIn et le rapprochement de la base passent par elle. B « Basculer » : la copie change de fournisseur sur place ; chaque mail déjà copié est retrouvé chez Infomaniak par son identifiant universel et prend sa nouvelle clé, puis les originaux sont gardés sur le serveur.

**Tech Stack:** celle du dépôt, sans nouvelle dépendance.

**Spec:** `docs/superpowers/specs/2026-12-26-section-messages-design.md`

## Global Constraints

- La bascule est un clic de Marc, jamais automatique. L'OS ne touche ni au DNS, ni aux comptes.
- Rien ne se perd : un mail que l'OS a et qu'Infomaniak n'a pas reste dans l'OS, compté et dit.
- Au moment de la bascule, l'OS a raison : un mail rangé autrement chez Infomaniak y est remis comme dans l'OS, sous double verrou (`canWriteReal`).
- Une clé stable pour le reste de l'OS : `threadId` = `cle_fil`, qui ne change pas à la bascule ; `id` = l'ancienne clé Gmail si le mail en avait une. Rien de déjà déposé (LinkedIn, réponses de la base, entrées de l'Inbox) ne revient en double.
- La copie ne sert de lecture que si elle est terminée et relevée depuis moins de 24 h ; sinon, lecture directe comme avant. Seul Mon activité a une copie : les autres espaces ne changent pas.
- La seconde boîte (Gmail, lecture seule) reste lue, quel que soit le fournisseur de la première.
- Le contenu d'un mail, une adresse ou un objet n'apparaît ni au journal, ni dans une erreur, ni dans les vues `v_*`.
- Textes en français. Dépôt public : données fictives (`.example`).

## Review Focus

1. Deux mails qui portent le même identifiant universel (logiciels de facturation) : chacun retrouve le sien, par la date.
2. Un même mail présent dans plusieurs dossiers Infomaniak : une ligne, ses libellés réunis, aucun doublon.
3. Bascule coupée en plein milieu (redémarrage, Infomaniak muet) : elle reprend au passage suivant, sans rien refaire en double.
4. Un mail archivé, libellé ou lu dans Gmail après l'import : il reste ainsi dans l'OS et le devient chez Infomaniak.
5. Pièce jointe d'un mail resté seulement dans l'OS, et brouillon commencé avant la bascule avec une pièce transférée : toujours ouvrables, sinon l'écran dit pourquoi.

## PR A : lire la copie

### Task 1: La copie comme messagerie

**Files:**
- Create: `src/messages/messagerie.ts`, `src/messages/messagerie.test.ts`
- Modify: `src/connecteurs/messagerie.ts` (type seulement)

**Interfaces:**
- Consumes: `Messagerie` (`src/connecteurs/messagerie.ts`), `boiteDe` (`passage.ts`), `Message`, `Fil`, `Brouillon` (`connecteurs/google/google.ts`).
- Produces: `messagerieCopie(lire: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>, boite: Boite, slug: string): Messagerie` ; `copieUtilisable(tx: Executor, maintenant?: Date): Promise<Boite | null>` (terminée, relevée depuis moins de 24 h) ; `messagerieDeLecture(o: { lire, instance, fournisseur, secrets }): Promise<Messagerie>` : la copie si elle est utilisable et du même fournisseur, sinon `messagerieDe`.

- [ ] **Step 1: Écrire les essais qui échouent** (`messagerie.test.ts`, base d'essai, mails fictifs rangés par `rangerMessages`)
  - `historique('paul@acme.example', { mois: 12 })` : mails de lui ou à lui (À, Cc), du plus récent au plus ancien, 25 au plus par défaut ; ni corbeille ni spam ; `de` et `a` sous la forme `Paul Fictif <paul@acme.example>` ; `corps` et `html` seulement avec `complet: true` ; un mail plus vieux que `mois` absent.
  - `filsRecents(14)` : conversations de la boîte de réception, dernier mail seulement, `a` en adresses minuscules, `automatique` repris.
  - `texteFil(cleFil)` : texte entier du dernier mail, HTML mis à plat s'il n'a pas de texte ; `null` pour un fil inconnu.
  - `brouillons()` : ceux de la boîte et ceux de l'OS (`mail_redactions` en `brouillon`, sauf ceux que Claude a écrits et que Marc n'a pas retouchés).
  - `lienFil(cleFil)` : `#/<slug>/messages/fil/<cleFil encodé>`.
  - `message(id)` retrouve un mail par `coalesce(source_id, cle)`.
  - `copieUtilisable` rend `null` : sans copie, copie non terminée, relevée il y a 25 h.
- [ ] **Step 2: Les voir échouer** — `npx vitest run src/messages/messagerie.test.ts`, module absent.
- [ ] **Step 3: Écrire `src/messages/messagerie.ts`.** La recherche par adresse passe par une expression indexable (`de->>'adresse'`, `a @> '[{"adresse":…}]'`) ; mesurer sur 40 000 mails fictifs, ajouter un index si plus de 50 ms.
- [ ] **Step 4: Les voir passer.**
- [ ] **Step 5: Commit** « Mails : l'OS lit la copie comme une messagerie ».

### Task 2: Tout ce qui lisait Gmail lit la copie

**Files:**
- Modify: `src/crm/mails.ts`, `src/inbox/contenu.ts`, `src/inbox/outils-mcp.ts`, `src/prospection/rapprochement.ts`, `src/prospection/outils-mcp.ts`, `src/routines/outils-mcp.ts`, `web/src/App.tsx` et `web/src/pages/messages/adresse.ts` (adresse `messages/fil/<cleFil>`), `src/messages/routes.ts` (`GET /api/i/:slug/mails/fil?cle=` rend `{ id }`)
- Test: les essais voisins de chaque fichier

**Interfaces:**
- Consumes: `messagerieDeLecture` (Task 1).
- Produces: `boitesDeInstance` rend la première boîte (copie ou directe) et la seconde, quel que soit le fournisseur de la première.

- [ ] **Step 1: Essais** : pour chaque usage, une copie utilisable et un fournisseur dont tout appel réseau échoue → le résultat vient de la copie ; sans copie, la lecture directe a lieu comme avant. `boitesDeInstance` : première chez Infomaniak et `GOOGLE_LECTURE2_REFRESH_TOKEN` présent → deux boîtes. « Tester la lecture » (Paramètres) reste une lecture directe.
- [ ] **Step 2: Rouges.** **Step 3: Remplacer `messagerieDe` par `messagerieDeLecture`** aux endroits listés ; dans une transaction déjà ouverte, `lire` est `(fn) => fn(tx)`. **Step 4: Verts**, plus `npx vitest run src/crm src/inbox src/prospection src/routines`.
- [ ] **Step 5: Écran** : l'adresse `fil/<cleFil>` ouvre la conversation, ou dit « Ce mail n'est plus dans votre boîte. ». Un lien vers l'OS (`#/…`) s'ouvre dans le même onglet, les autres comme avant.
- [ ] **Step 6: Commit** « Fiches, Inbox et routines lisent les mails de l'OS ».

### Task 3: LinkedIn et le rapprochement de la base

**Files:**
- Modify: `src/inbox/linkedin-passages.ts`, `src/base-vivante/rapprochement.ts`, `src/base-vivante/boite-mail.ts` ; tests voisins
- Create: `src/messages/pour-los.ts` (`notificationsLinkedin`, `messagesDepuis`), `src/messages/pour-los.test.ts`

**Interfaces:**
- Produces: `notificationsLinkedin(tx, jours): Promise<NotificationMail[]>` : mails de la copie portant le libellé « Messages Linkedin », **ou** envoyés par `messages-noreply@linkedin.com` (le filtre de Gmail ne suit pas chez Infomaniak) ; `messageId` = `coalesce(source_id, cle)`. `messagesDepuis(tx, depuis): Promise<{ messages: MessageBoite[]; corps: (id) => Promise<string> }>`.

- [ ] **Step 1: Essais** : libellé seul, expéditeur seul, les deux (une fois) ; un mail déjà déposé sous sa clé Gmail n'est pas redéposé après bascule ; Infomaniak branché sans copie → le refus dit « Copiez d'abord votre boîte dans Messages. ». Rapprochement : mêmes compteurs que la lecture directe sur le même jeu de mails (envoyé, reçu, réponse automatique, retour en erreur dont le corps nomme l'adresse).
- [ ] **Step 2: Rouges.** **Step 3: Écrire.** Une réponse automatique se reconnaît à `estReponseAuto` sur l'objet et à `automatique`, sauf lettre d'information : ajouter la colonne `mail_messages.reponse_auto` (booléen, défaut faux) seulement si les essais montrent un écart. **Step 4: Verts.**
- [ ] **Step 5: Commit** « LinkedIn et rapprochement de la base sans Gmail ».

### Task 4: Contrôle de la PR A

- [ ] `npm run verify`, `TZ=UTC npx vitest run web/src`, essai fictif, relecture, PR, déploiement. Sans copie lancée, l'OS se comporte exactement comme avant.

## PR B : basculer

### Task 5: Reconnaître les mails

**Files:**
- Create: `src/messages/bascule.ts`, `src/messages/bascule.test.ts`
- Modify: `src/messages/schema.ts` (migration), `src/messages/infomaniak/miroir.ts` (`message_id` gardé avec chaque exemplaire), `src/messages/infomaniak/source.ts` (appel quand le relevé est complet), `src/messages/passage.ts` (un mail gardé ne se retire pas), `src/messages/reporter.ts`

**Interfaces:**
- `mail_exemplaires.message_id text`, index `(boite_id, message_id)` ; `mail_boites.bascule_at timestamptz` (posée au clic, retirée quand tout est retrouvé), `mail_boites.bascule_bilan jsonb` (`{ retrouves, gardes, ranges, le }`) ; `mail_messages.seul_ici boolean not null default false`.
- `commencerBascule(db, instance, adresse): Promise<void>` : refuse une autre adresse (`AutreBoite`) ; sous verrou de la boîte, `fournisseur = 'infomaniak'`, `bascule_at = now()`, repère et curseur remis à zéro, chaque mail garde son ancienne clé (`source = 'gmail'`, `source_id = cle`), chaque libellé prend une clé sans dossier (`SANS_DOSSIER`) pour adopter le dossier du même nom.
- `retrouver(tx, boite, maintenant): Promise<void>` : appelée quand le relevé des dossiers est complet et que `bascule_at` est posée.

- [ ] **Step 1: Essais de `retrouver`** (exemplaires fictifs insérés en base) :
  - `Message-ID` unique des deux côtés → la clé du mail devient celle de l'exemplaire, conversation, contact, « sans réponse », mise en attente et libellés inchangés ;
  - même `Message-ID` pour trois mails → chacun prend l'exemplaire de date la plus proche, jamais deux fois le même ;
  - sans `Message-ID` → même expéditeur inconnu ici, donc même date à la seconde et seul candidat ; sinon gardé ;
  - trois exemplaires d'un même mail (deux dossiers et la boîte) → une clé, une ligne ;
  - aucun exemplaire → `seul_ici = true`, et `passer` ne le retire jamais ;
  - état différent (archivé dans l'OS, en réception chez Infomaniak) → `a_pousser_at` posé ; état identique → non ;
  - `mail_redaction_pieces.cle_message` suit la nouvelle clé, `cle_piece` et `mail_pieces.cle` passent du numéro de Gmail (`0.1`, vide) à celui d'IMAP (`1.2`, `1`) ;
  - appelée deux fois : la seconde ne change rien.
- [ ] **Step 2: Rouges.** **Step 3: Écrire**, en SQL ensembliste (12 000 mails en moins de 5 s, mesuré). **Step 4: Verts.**
- [ ] **Step 5: Essai de bout en bout sur GreenMail** (`parcours.test.ts` sert de modèle) : 30 mails copiés de Gmail (source simulée), les mêmes déposés chez Infomaniak dans des dossiers, un absent, un en plus ; après `commencerBascule` puis passages : aucune conversation perdue ni doublée, le nouveau mail arrive, l'absent reste, les gestes suivants atteignent la boîte.
- [ ] **Step 6: Commit** « Mails : passer de Gmail à Infomaniak sans rien perdre ».

### Task 6: L'écran de la bascule

**Files:**
- Modify: `src/messages/routes.ts` (`POST /api/i/:slug/mails/bascule`, état `bascule` dans `EtatBoite`), `web/src/messages.ts`, `web/src/pages/messages/Mails.tsx`, `Etat*.tsx` ; tests voisins

- [ ] **Step 1: Essais** : Infomaniak branché et copie Gmail → bandeau « Votre messagerie est maintenant chez Infomaniak. Vos mails, libellés et liens restent ici. » avec un seul bouton « Passer sur Infomaniak » ; autre adresse → le bandeau nomme les deux adresses, sans bouton ; pendant : « L'OS retrouve vos mails chez Infomaniak. Vous pouvez continuer à lire. », avancement ; après : « 11 980 mails retrouvés, 23 gardés seulement dans l'OS. », une fois, à fermer ; échec réseau : reprise d'office, dite. Le premier écran d'un espace sans copie parle d'« une boîte » et non de Google.
- [ ] **Step 2: Rouges. Step 3: Écrire. Step 4: Verts. Step 5: Commit** « Mails : écran de la bascule ».

### Task 7: Des filtres à la place de ceux de Gmail

**Files:**
- Modify: `src/messages/filtres.ts` (`proposerFiltres(tx)`), `libelles.routes.ts`, `web/src/pages/messages/Libelles.tsx`, `Filtres*.tsx` ; tests voisins

- [ ] **Step 1: Essais** : un expéditeur avec au moins 5 mails dont 90 % portent le même libellé, sans filtre existant → proposé, avec « hors de la boîte » si 90 % d'entre eux n'y sont jamais restés ; un domaine d'entreprise entier plutôt que 3 adresses du même domaine ; jamais pour un domaine générique ; 20 propositions au plus, les plus nombreuses d'abord ; « Créer les N filtres » crée ceux qui restent cochés.
- [ ] **Step 2: Rouges. Step 3: Écrire. Step 4: Verts. Step 5: Commit** « Mails : filtres proposés d'après vos libellés ».

### Task 8: Les originaux sur le serveur

**Files:**
- Create: `src/messages/originaux.ts`, `src/messages/originaux.test.ts`
- Modify: `types.ts` (`original?(cle): Promise<Buffer | null>`), `gmail.ts` (`format=raw`), `infomaniak/source.ts`, `schema.ts` (`mail_messages.original_at`), `app.ts`, `routes.ts` (pièces : l'original d'abord), `compose.yaml` (`./private/mails:/mails`, `MAILS_DIR`), `backup/backup.sh`, `.env.example`, `docs/EXPLOITATION.md`

- [ ] **Step 1: Essais** : un original par mail dans `<MAILS_DIR>/<boite>/<2 premiers caractères>/<id>.eml.gz`, écrit à côté puis renommé ; les plus récents d'abord, 20 par minute chez Gmail, 100 chez Infomaniak ; une pièce s'ouvre depuis l'original quand le fournisseur est muet ; un mail effacé de la copie perd son original au ménage du jour ; effacer la copie efface les originaux ; sans `MAILS_DIR`, rien ne se fait et rien ne casse.
- [ ] **Step 2: Rouges. Step 3: Écrire. Step 4: Verts**, sauvegarde et `restore-test.sh` compris. **Step 5: Commit** « Mails : originaux gardés sur le serveur ».

### Task 9: Contrôle d'ensemble

- [ ] axe-core, clavier seul, quatre largeurs, bascule fictive complète à l'écran, relecture neuve, PR B, déploiement. Prévenir la session de migration : ordre conseillé, double réception d'abord, puis « Passer sur Infomaniak », puis les MX.

## Hors de cette livraison

- DNS, comptes, copie des mails chez Infomaniak, second import : session de migration, avec Marc.
- Verser chez Infomaniak les mails gardés seulement dans l'OS : ils se lisent dans l'OS et leur original y est.
- Revenir d'Infomaniak à Gmail en gardant la copie : « Effacer la copie » puis « Copier ma boîte » le permet tant que Gmail reçoit.
- L'agenda (livraison 5).
