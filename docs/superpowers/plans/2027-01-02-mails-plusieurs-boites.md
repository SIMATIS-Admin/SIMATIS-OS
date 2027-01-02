# Mails de plusieurs boîtes : plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**But :** dans Mon activité, une seule liste des mails de toutes les boîtes, avec leur couleur ; dans un mandat, sa boîte seule.

**Architecture :** une boîte reste dans son espace. Le serveur ne réunit que la lecture de la liste, espace par espace (`perimetre`). Toute action part vers le `slug` porté par la ligne ou la rédaction, par les routes existantes.

**Conception :** `docs/superpowers/specs/2027-01-02-mails-plusieurs-boites-design.md`

## Contraintes

- Dépôt public : données fictives seulement, aucun nom de client.
- Aucune migration, aucune nouvelle dépendance.
- Chaque écriture garde le double verrou de son espace.
- Avec une seule boîte copiée, l'écran et ses tests ne changent pas.
- `npm run verify` et contrôle dans le navigateur avant chaque merge.

## À surveiller (un test chacun)

1. Un mandat branché sur la même adresse que Mon activité : la copie est refusée, sinon chaque mail serait en double (tâche 1).
2. Deux mails à la même seconde dans deux boîtes, de part et d'autre d'une fin de page : ni trou ni doublon (tâche 5).
3. Une sélection mêlant une boîte Gmail et une boîte Infomaniak : aucun geste à moitié fait sans le dire (tâche 7).
4. Une conversation ouverte par un lien direct, avant que les autres boîtes soient lues : elle s'ouvre dans le bon espace (tâche 6).
5. Changer de boîte d'envoi quand un texte n'est pas encore gardé : rien ne se perd (tâche 9).

## Livraison 1 : chaque boîte dans son espace

### Tâche 1 : copier la boîte d'un mandat, avec accord

Fichiers : `src/messages/boite.ts`, `passage.ts`, `routes.ts`, leurs tests.

- `aUneBoite(i: Instance): boolean` dans `boite.ts` : tout espace sauf `prospect`.
- `creerBoite` : refuse un prospect (`EspaceSansBoite`) et une adresse déjà copiée dans un autre espace (`AutreBoite`, « Cette boîte est déjà copiée dans l’espace X. »).
- `EtatBoite.a_copier` gagne `accord: boolean` (vrai pour un mandat) ; l'état copié gagne `envoisReels: boolean`.
- `POST /mails/boite` : corps `{ accord?: boolean }`. Mandat sans accord : 409 « Confirmez d’abord l’accord de ce client. » Avec : journal « Copie de la boîte mail commencée, accord du client confirmé ».
- Tests : prospect refusé ; mandat sans accord refusé, rien de créé ; avec accord, copié et journalisé ; même adresse refusée ; un mandat ne lit rien de l'autre espace.

### Tâche 2 : chaque boîte avance seule

Fichiers : `passage.ts`, `reporter.ts`, `originaux.ts`, `envoi.ts`, `claude.routes.ts`.

- Les réserves `type === 'propre'` deviennent `aUneBoite`.
- `tournerCopies`, `tournerReports`, `tournerEnvois` : les espaces en parallèle. `startOriginaux` : une pause par espace.
- Tests : une source qui ne répond jamais n'empêche ni la copie ni l'envoi d'un autre espace ; une panne des originaux de l'un laisse l'autre garder les siens ; les demandes à Claude d'un mandat arrivent à l'exécuteur.

### Tâche 3 : rien ne déborde, rien ne reste

Fichiers : `src/messages/arrivees.ts`, `src/admin/cli.ts`, `src/admin/main.ts`.

- `suivreArrivees(tx, instance)` : LinkedIn seulement dans Mon activité.
- `instance:purge` retire aussi les originaux (`dossierMails`, lu dans `MAILS_DIR`).
- Tests : notification LinkedIn dans la boîte d'un mandat, aucune entrée ; purge d'un espace, ses fichiers partis, ceux des autres intacts.

### Tâche 4 : l'écran d'un mandat

Fichiers : `web/src/App.tsx`, `web/src/messages.ts`, `pages/messages/Messages.tsx`, `Mails.tsx`, `Bandeaux.tsx`, `redaction/Redaction.tsx`.

- `Messages` : `espaceMails?: string` devient `mailsIci: boolean` ; Mails s'ouvre dans tout espace non prospect. Sans boîte branchée dans un mandat : lien vers Mon activité gardé.
- `ACopier` : case « J’ai l’accord de ce client pour garder une copie de cette boîte dans l’OS », bouton inactif sans elle.
- Envois coupés : avis au-dessus du bouton Envoyer, avant le clic.
- La recherche du haut couvre les mails d'un mandat.

Puis vérification complète, PR, merge, mise en service.

## Livraison 2 : la liste commune

### Tâche 5 : réunir la lecture

Fichiers : `src/messages/reunir.ts` (nouveau), `routes.ts`, `lecture.ts`.

- `pageReunie(db, instance, demande: { vue, filtre, q?, suite?, boite? }): Promise<PageReunie | null>` ; lignes `LigneMail & { boite: string }`, 50 par page, même repère `(dernierLe, id)` pour toutes les boîtes. `null` : boîte hors du périmètre (404).
- `GET /mails/autres-boites` : `{ slug, nom, couleur, etat, colonne }[]`, boîtes copiées du périmètre sauf celle de l'espace ; `[]` dans un mandat.
- Tests : isolement, pages à cheval, ordre de chaque groupe, mise en attente, recherche, boîte choisie.

### Tâche 6 : voir les boîtes

Fichiers : `onglets.ts`, `useBoite.ts`, `boites.ts` (nouveau : noms, couleurs, état d'une ligne), `Colonne.tsx`, `Liste.tsx`, `Lecture.tsx`, `Mails.tsx`, `Messages.tsx`, `Fraicheur.tsx`, `messages.css`.

- Adresses : `adresseMails(slug, { vue, q, boite })`, `adresseMail(slug, id, boite?)` avec `?boite=` si elle diffère de l'espace.
- `LigneMail.boite` et `RedactionMail.boite` : posés au plus près du serveur, dans `web/src/messages.ts`.
- `couleursDesBoites` : couleur du libellé du client, sinon de l'espace ; jamais deux fois la même.
- `Lecture` : `slug` est l'espace de la conversation, `ici` celui de l'écran.

### Tâche 7 : agir dans la bonne boîte

Fichiers : `useGestes.ts`, `GestesMail.tsx`, `gestesMails.ts`, `redaction/useEnvois.ts`, `redaction/Redaction.tsx`, `redaction/Fenetre.tsx`, `shell/Barre.tsx`.

- Un geste par espace, une annonce, une annulation `{ boite, lot }[]`.
- Sélection mêlée : classer seulement si toutes ses boîtes le permettent, libeller seulement dans une seule boîte.
- Réponse : bandeau « Vous écrivez pour X », cadre à la couleur, bouton « Envoyer pour X ».

Puis vérification complète, PR, merge, mise en service.

## Livraison 3 : nouveau mail

### Tâche 8 : changer un brouillon d'espace

Fichiers : `src/messages/redaction.ts`, `redaction.routes.ts`.

- `POST /mails/redactions/deplacer` `{ id, de, vers }` : les deux dans le périmètre, mode `nouveau` seulement. Crée dans `vers` (destinataires, objet, texte, pièces, signature par défaut), puis retire de `de`.

### Tâche 9 : choisir la boîte d'envoi

Fichiers : `redaction/Redaction.tsx`, `useEnvois.ts`.

- « De » devient un choix quand il y a plusieurs boîtes. Le texte en cours est gardé avant le déplacement ; refus affiché, brouillon intact.

Puis vérification complète, PR, merge, mise en service, second cerveau.
