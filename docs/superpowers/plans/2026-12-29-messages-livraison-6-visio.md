# Messages, livraison 6 : la visio. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Inviter à une visio depuis l'agenda ou un mail, la tenir avec ses notes sous la main, et retrouver son compte rendu rangé dans les fiches, sans Google.

**Architecture:** Une salle est une adresse `kmeet.infomaniak.com/<identifiant aléatoire>`, sans compte ni jeton. L'invitation est un rendez-vous de l'agenda (livraison 5) suivi de son mail (file d'envoi de la livraison 3) : le formulaire de l'agenda gagne une seconde moitié, le mail. Les invitations et les réponses reçues se lisent dans la copie des mails. La visio s'ouvre dans son onglet ; l'OS garde un volet de notes et pilote Autis.

**Tech Stack:** TypeScript, Fastify, Drizzle/Postgres, zod, React, vitest, ical.js, Swift (Autis).

**Spec:** `docs/superpowers/specs/2026-12-26-section-messages-design.md`, « Visio », « Relié au CRM ».

## Global Constraints

- Interface en français ; données fictives dans les essais ; aucun contenu de mail ou d'événement dans les journaux, erreurs et vues `v_*`.
- Écriture réelle vers l'agenda et envoi : double verrou (`canWriteReal`). Rien ne part sans un clic de Marc.
- Rien d'ajouté à `SCOPES`. Aucun jeton Infomaniak de plus.
- L'OS est servi en `http` : ni `crypto.randomUUID` ni caméra dans la page. kMeet s'ouvre donc toujours dans son propre onglet.
- « Comme convenu » n'est écrit que si c'est vrai. L'enregistrement ne démarre jamais seul.
- Un texte écrit à la main n'est jamais écrasé.

## Constats du 29 décembre

- La documentation d'Infomaniak dit qu'une salle se crée en ajoutant un identifiant unique à l'adresse, sans appel d'API. L'API sert à la salle d'attente et au mot de passe ; elle demande un jeton : écartée.
- Une page https dans un cadre d'une page http n'est pas un « contexte sécurisé » (Mozilla) : caméra et micro y sont absents. Le cadre est écarté.
- Enregistrement : informer avant, au début, et laisser s'opposer. La phrase du mail et le rappel « à voix haute » couvrent les deux moments ; ce n'est pas un avis juridique.

## Review Focus

1. Un mail retouché à la main puis un réglage changé : rien de ce que Marc a écrit ne disparaît, et la date du mail suit ou se signale.
2. « Envoyer l'invitation » quand le rendez-vous est créé mais que le mail échoue, ou l'inverse ; double clic ; panne de réseau entre les deux.
3. Une réponse d'invité reçue deux fois, en désordre, d'une autre adresse, ou pour un rendez-vous déplacé depuis.
4. Une invitation reçue hostile : autre organisateur que l'expéditeur, événement déjà dans l'agenda, annulation d'un rendez-vous qui n'est pas le sien.
5. Un compte rendu rédigé après que Marc a écrit le sien ; un enregistrement vide ; deux enregistrements pour un rendez-vous.

## PR A : inviter

### Task 1: La salle et le message

**Files:** Create `src/visio/salle.ts`, `src/visio/salle.test.ts`, `src/visio/invitation.ts`, `src/visio/invitation.test.ts`.

**Interfaces:**
- `nouvelleSalle(): string` : `https://kmeet.infomaniak.com/simatis-` + 24 caractères `[a-z0-9]` tirés par `crypto.getRandomValues`.
- `Invitation = { nature: 'visio' | 'rdv'; prenom: string | null; quand: Quand; confirme: Quand | null; theme: string; lieu: string; rythme: Rythme | null; convenu: boolean; accord: boolean }`, `Quand = { jour: string; de: number; journee: boolean }` (horloge de Paris).
- `rediger(i): string` ; `objet(i): string` ; `suivre(texte: string, avant: Invitation, apres: Invitation): string` ; `dateFausse(texte, i): { lu: string; juste: string } | null` ; `convenuATort(texte, i): boolean` ; `demandeAccord(texte): boolean`.

- [ ] **Step 1: Essais.** Textes exacts : « Bonjour Claire, », « Comme convenu ensemble, voici ci-dessous le lien pour notre visio du jeudi 7 janvier à 9 h : point d'étape. », « Avec votre accord, j'enregistrerai notre échange pour en écrire le compte rendu. », « À jeudi, » ; sur place : « Comme convenu ensemble, je vous confirme notre rendez-vous du …, <lieu>. » ; proposition : « Je vous propose le … pour notre visio. Est-ce possible pour vous ? » puis « Voici ci-dessous le lien pour nous connecter. » et « Bien à vous, » ; « plutôt » quand le client avait confirmé une autre heure. `suivre` : un texte intact est réécrit ; un texte retouché ne voit changer que la date, l'heure, le thème, le prénom et la formule de fin ; retirer l'accord retire sa phrase, la remettre la replace avant la formule de fin. `dateFausse` : « mardi à 14 h » alors que le créneau est jeudi à 9 h ; pas de doute sur la date que le client avait confirmée ; l'année n'est pas demandée. `convenuATort` : « comme convenu » resté dans une proposition.
- [ ] **Step 2 à 5** : rouges, écrire, verts, commit « Visio : la salle et le message d'invitation ».

### Task 2: Envoyer l'invitation

**Files:** Modify `src/agenda/gestes.ts`, `src/agenda/routes-evenements.ts`, `src/agenda/prevenir.ts`, `src/messages/redaction.ts`, essais voisins.

**Interfaces:**
- `POST …/agenda/gestes/:jeton/prevenir` accepte `{ mail?: { objet: string; texte: string; signatureId: string | null; enReponseA?: string } }` et rend `{ id, envoyerLe }`. Le serveur met le texte en paragraphes échappés, ajoute « Rejoindre la visio » (bouton lisible sans image, adresse en clair dessous) et la date, puis la signature choisie et l'invitation jointe.
- `enReponseA` : le mail part dans la conversation, sans toucher à une réponse déjà commencée.
- Le lien de visio entre dans l'invitation jointe (`LOCATION`, `CONFERENCE`) et dans la fiche du rendez-vous.

- [ ] **Step 1: Essais** : texte avec `<`, lignes vides ; signature choisie, aucune, défaut ; deux envois du même jeton → un seul mail ; mail refusé (adresse, boîte absente) → le rendez-vous reste, la raison est dite, un second essai part ; dans la conversation → `In-Reply-To` juste et brouillon de Marc intact ; annuler dans les dix secondes → ni mail, ni rendez-vous, ni fiche.
- [ ] **Step 2 à 5** ; commit « Visio : envoyer l'invitation depuis l'agenda ».

### Task 3: Les réponses et les invitations reçues

**Files:** Create `src/agenda/invitations.ts`, `src/agenda/invitations.test.ts` ; Modify `src/agenda/ical.ts`, `src/agenda/schema.ts` (table `agenda_reponses` : uid, occurrence, adresse, réponse, date de la réponse ; unique par personne), `src/messages/passage.ts`, `src/agenda/ecran.ts`, `src/db/metier-tables.ts`, migration.

**Interfaces:**
- `lireInvitation(ics): { methode: 'REQUEST' | 'REPLY' | 'CANCEL'; uid; occurrence; sequence; organisateur; evenement; reponses } | null`.
- Passage des mails : une pièce `text/calendar` d'un mail reçu est lue une fois ; `REPLY` d'un invité du rendez-vous → sa réponse, la plus récente gagne.
- `GET …/mails/:id/invitation` → `{ evenement, deja: boolean, conflit, maReponse }` ; `POST …/mails/:id/invitation` `{ reponse: 'oui' | 'peut_etre' | 'non' }` → ajoute ou met à jour l'événement dans l'agenda de Marc et prépare la réponse à l'organisateur (dix secondes pour annuler).

- [ ] **Step 1: Essais** : réponses de Gmail, Outlook et Apple (fichiers fictifs) ; en double, en désordre, d'une adresse qui n'est pas invitée (ignorée), pour une occurrence ; invitation déjà dans l'agenda ; déplacée par l'organisateur ; annulée ; annulation envoyée par quelqu'un d'autre que l'organisateur → rien ne bouge ; fichier illisible ou de plus de 1 Mo → pas de bandeau, le mail se lit.
- [ ] **Step 2 à 5** ; commit « Visio : réponses des invités et invitations reçues ».

### Task 4: Le formulaire en deux moitiés

**Files:** Create `web/src/pages/agenda/Invitation.tsx`, `web/src/pages/agenda/invitation.ts`, essais ; Modify `Formulaire.tsx`, `saisie.ts`, `Agenda.tsx`, `agenda.css`, `web/src/agenda.ts`.

- [ ] **Step 1: Essais.** « En visio » ou « Sur place ou par téléphone » ; choisir une personne remplit le nom dans l'agenda selon la nomenclature, qui reste modifiable et n'est plus touché ensuite ; à droite l'objet, le message, le bouton, la date, la signature et « Changer » ; « Déjà convenu » ou « Une proposition » ; « Demander l'accord pour enregistrer » suit la phrase du message dans les deux sens ; date contredite ou « comme convenu » à tort : dit, corrigé d'un clic, et le premier « Envoyer l'invitation » ne part pas ; « Enregistrer sans envoyer » ; personne à inviter : dit sous le champ ; heure passée : dite ; fermeture → « La reprendre » ; envoi raté après création → le rendez-vous est là, « Réessayer » ne le crée pas deux fois ; téléphone : « Détails » et « Mail », et le bouton principal devient « Voir le mail » ; un créneau réservé et une modification gardent le formulaire actuel.
- [ ] **Step 2: Écrire** d'après la maquette (hors dépôt). **Step 3 à 5** ; commit « Visio : l'invitation et son mail, côte à côte ».

### Task 5: D'où l'on invite

**Files:** Modify `web/src/pages/messages/Lecture.tsx`, `Volet.tsx`, `web/src/pages/RendezVous.tsx`, `Fiche.tsx`, `web/src/pages/agenda/Colonne.tsx`, `src/conversion/rdv.ts`, `src/conversion/types-rdv.ts`, `src/visio/routes.ts`, `src/visio/service.ts` ; Delete `web/src/pages/NouvelleVisio.tsx` et la création Google de `src/connecteurs/google/google.ts` (`creerEvenement`).

**Interfaces:** `#/<slug>/agenda/ouvrir/visio?contact=&fil=&jour=&de=` ouvre l'invitation remplie. `creneauxCites` (`src/mail/creneaux-cites.ts`) lit l'heure confirmée dans le dernier mail reçu.

- [ ] **Step 1: Essais** : bouton « Visio » dans une conversation et dans une fiche ; heure confirmée par le client reprise, sinon premier créneau libre ; Marc choisit une autre heure → « Claire avait confirmé jeudi à 10 h » et « Reprendre » ; « Visio immédiate » : salle créée, onglet ouvert, lien à copier ; tout ce qui créait un rendez-vous par Google (Inbox, propositions, Rendez-vous) passe par l'agenda de Marc, quel que soit le fournisseur ; une proposition de rendez-vous validée ne prévient personne et le dit.
- [ ] **Step 2 à 5** ; commit « Visio : inviter depuis un mail, une fiche ou l'agenda ».

### Task 6: Contrôle de la PR A

- [ ] `npm run verify`, `TZ=UTC npx vitest run web/src`, essai fictif complet (agenda, mail, réponse), axe-core, clavier, 360 à 1440 px, relecture neuve, PR, CI, déploiement.

## PR B : pendant et après

### Task 7: Le volet de la visio

**Files:** Create `web/src/pages/agenda/Visio.tsx`, essais ; `src/visio/notes.ts`, essais ; colonnes `notes` et `points` de `rendez_vous`, migration ; Modify `Fiche.tsx`, `Agenda.tsx`.

- [ ] **Step 1: Essais** : « Rejoindre » ouvre kMeet dans son onglet et le volet dans l'OS ; points à aborder à cocher (repris de la préparation existante), notes gardées au fil de la frappe et après un rechargement ; texte en direct quand Autis enregistre ; « Quitter » demande si l'enregistrement s'arrête, « Revenir » pendant dix secondes ; un lien Meet, Teams ou Zoom reçu : même volet ; au téléphone, pas d'enregistrement mais « Pour enregistrer, ouvrez la visio sur votre Mac. » ; quitter sans enregistrement → « Compte rendu à écrire », avec les notes. Le volet prévient : « Si vous partagez tout l'écran, ce volet se voit. »
- [ ] **Step 2 à 5** ; commit « Visio : points à aborder et notes pendant l'échange ».

### Task 8: Piloter Autis

**Files:** Modify `apps/visio-mac/Sources/VisioCore`, `VisioMac/BarreDeMenus.swift`, essais Swift ; `web/src/visio/Enregistrements.tsx`.

- [ ] **Step 1: Essais** : `visio-simatis://enregistrer?rdv=`, `://pause`, `://reprendre`, `://arreter` ; une commande sans enregistrement en cours ne fait rien ; l'état affiché par l'OS vient du serveur, pas du clic ; accord non demandé dans le mail → « Demandez son accord à voix haute. » avant de démarrer ; ancienne version d'Autis → l'OS dit de l'arrêter depuis la barre de menus.
- [ ] **Step 2 à 5** ; commit « Autis : pause et arrêt depuis l'OS ».

### Task 9: Le compte rendu, rangé d'office

**Files:** Modify `src/visio/resume.ts`, `src/runner/resume.ts`, `src/conversion/rdv.ts`, `src/crm/schema.ts` (`compte_rendu_origine` : `pilote | claude`, `compte_rendu_relu_at`), migration, `web/src/pages/Fiche.tsx`, essais.

- [ ] **Step 1: Essais** : le compte rendu rédigé va sur le rendez-vous et ses fiches (contact, entreprise, affaire), une seule activité, « Rédigé par Claude, non relu » jusqu'à « Marquer comme relu » ou une correction ; un texte de Marc n'est jamais remplacé ; enregistrement vide ou de moins d'une minute → rien n'est rangé, « Rédiger le compte rendu » revient ; second enregistrement du même rendez-vous → ajouté dessous, pas à la place ; les suites proposées restent à valider dans l'Inbox ; rien vers un CRM externe sans double verrou ; notes de Marc données à Claude.
- [ ] **Step 2 à 5** ; commit « Visio : le compte rendu se range tout seul ».

### Task 10: Contrôle de la PR B

- [ ] Comme la tâche 6, plus `npm run visio-mac:test`, `docs/EXPLOITATION.md`, relance de l'exécuteur, explication à Marc (dont la mise à jour d'Autis).

## Hors de cette livraison

- Salle d'attente et mot de passe kMeet (demandent un jeton d'API).
- Caméra dans la page de l'OS : demande de servir l'OS en https.
- Correction du compte rendu ligne par ligne (« En bref », « Décidé », « Suites ») : le texte entier se corrige déjà.
- Page publique de prise de rendez-vous.
