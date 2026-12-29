# Messages, livraison 5 : l'agenda

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un agenda à la manière de Google Agenda dans l'OS (jour, semaine, mois, créer, déplacer, étirer, annuler), avec les agendas de Marc, ceux des autres et ceux propres à l'OS, qui fonctionne sur Google aujourd'hui et sur Infomaniak dès qu'il est branché.

**Architecture:** Comme pour les mails, une copie et deux lecteurs. Tout l'OS lit les événements dans la base ; un lecteur Google (JSON) et un lecteur CalDAV (Infomaniak) la tiennent à jour. Les liens d'abonnement et les agendas de l'OS utilisent le même format iCalendar que CalDAV, donc le même moteur de répétitions. Deux PR : A « La copie des agendas » (serveur ; tout ce qui lisait Google lit la copie), B « Le nouvel écran ».

**Tech Stack:** celle du dépôt, plus `ical.js` 2.2.1 (MPL-2.0, sans dépendance : iCalendar et répétitions) et `@xmldom/xmldom` (MIT, sans dépendance : réponses CalDAV). Essais CalDAV contre un vrai serveur sabre/dav en conteneur, le logiciel annoncé par `sync.infomaniak.com`.

**Spec:** `docs/superpowers/specs/2026-12-26-section-messages-design.md`, section « Agenda ».

## Global Constraints

- Un événement garde son identifiant dans l'OS (`event_id`) quel que soit le fournisseur : comptes rendus, entrées de l'Inbox, enregistrements et liens aux fiches y sont accrochés (`rendez_vous.event_id`, `sujets.source_id = 'agenda:<id>'`).
- Écriture chez le fournisseur sous double verrou (`canWriteReal`). Verrou fermé : un rendez-vous créé reste dans l'OS et l'écran le dit ; modifier ou supprimer un événement du fournisseur est refusé avec la raison.
- Écrire d'abord chez le fournisseur, puis dans la copie. S'il refuse, rien ne change à l'écran et le message le dit.
- Un événement modifié ailleurs entre-temps n'est jamais écrasé (`If-Match`) : l'OS relit et demande de recommencer.
- Aucun invité n'est prévenu sans que Marc l'ait choisi. `sendUpdates=none` chez Google, `SCHEDULE-AGENT=CLIENT` en CalDAV : seul l'OS écrit aux invités.
- Un nouvel événement va dans l'agenda principal de Marc ; un autre se choisit à chaque fois, le choix n'est pas retenu.
- Heures en `Europe/Paris`, week-end et changement d'heure compris. Une journée entière est une date, jamais un instant.
- Rien à ajouter à `SCOPES`. Titre, lieu, invités et lien d'abonnement : jamais dans les journaux, erreurs ou vues `v_*`.
- Un lien d'abonnement ne peut viser que `https` et une adresse publique (pas le réseau local ni Tailscale), 5 Mo et 10 s au plus.
- Une instance sans agenda branché garde ses rendez-vous de l'OS ; les autres espaces continuent comme avant.
- Charte de l'OS, textes en français, clavier seul, cibles de 24 px (ordinateur) et 40 px (téléphone). Dépôt public : données fictives.

## Review Focus

1. Un événement répété dont une seule occurrence a été déplacée ou supprimée, à cheval sur le changement d'heure.
2. Passage de Google à Infomaniak : chaque rendez-vous garde son compte rendu, sa fiche et son entrée d'Inbox ; repasser à Google aussi.
3. Un événement touché en même temps sur le téléphone et dans l'OS ; un clic double sur « Enregistrer ».
4. Fournisseur muet ou qui ne rend qu'une partie : la copie ne se vide jamais d'un coup.
5. Événements étranges : sans titre, de zéro minute, de plusieurs jours avec heures, finissant à minuit, fuseau inconnu, 300 invités.

## PR A : la copie des agendas

### Task 1: Lire et écrire iCalendar

**Files:** Create `src/agenda/ical.ts`, `src/agenda/ical.test.ts`, `src/agenda/types.ts`. Modify `package.json`, `package-lock.json`.

**Interfaces:**
- Produces (`types.ts`) :
  - `Invite = { adresse: string; nom: string | null; reponse: 'oui' | 'non' | 'peut_etre' | 'attente' }`
  - `EvenementLu = { cle: string; uid: string; occurrence: string; serie: boolean; titre: string; description: string | null; lieu: string | null; debut: Date; fin: Date; journee: boolean; occupe: boolean; annule: boolean; organisateur: string | null; invites: Invite[]; maReponse: Invite['reponse'] | null; lienVisio: string | null; lien: string | null; couleur: string | null; regle: string | null; rappelMin: number | null; idOs: string | null; version: string }`. `occurrence` : `''` hors série, sinon l'heure d'origine en ISO.
  - `SaisieEvenement = { titre; description; lieu; debut: string; fin: string; journee: boolean; regle: Repetition | null; invites: string[]; rappelMin: number | null; occupe: boolean; lienVisio: string | null }`
  - `Repetition = 'semaine' | 'quinzaine' | 'mois'` avec `jusquau: string | null`
- Produces (`ical.ts`) : `lireIcs(ics: string, fenetre: { du: Date; au: Date }, moi: string[]): EvenementLu[]` ; `ecrireIcs(uid: string, s: SaisieEvenement, o: { organisateur; sequence }): string` ; `modifierIcs(ics: string, portee: { occurrence: string } | 'serie', s: Partial<SaisieEvenement>): string` ; `retirerOccurrence(ics, occurrence): string` ; `methode(ics, 'REQUEST' | 'CANCEL'): string`.

- [ ] **Step 1: Essais** : événement simple ; journée entière sur trois jours (fin exclue) ; toutes les semaines à 9 h de part et d'autre du dernier dimanche de mars → 9 h à Paris chaque fois ; `EXDATE` ; occurrence déplacée par `RECURRENCE-ID` ; série sans fin bornée par la fenêtre, 2 000 occurrences au plus ; fuseau Windows (« Romance Standard Time ») ou inconnu → heure de Paris ; sans `DTEND` → durée nulle ou journée ; texte échappé (`\n`, `\,`) ; adresse `mailto:` en majuscules ; lien de visio trouvé dans `CONFERENCE`, `X-GOOGLE-CONFERENCE`, `URL`, le lieu ou la description (Meet, kMeet, Teams, Zoom). Aller-retour `ecrireIcs` → `lireIcs` ; `modifierIcs` d'une occurrence laisse les autres intactes et garde les propriétés inconnues ; `SEQUENCE` augmente ; un fichier illisible lève `IcsIllisible` sans son contenu.
- [ ] **Step 2: Rouges** (`npx vitest run src/agenda/ical.test.ts`, module absent). **Step 3: Écrire. Step 4: Verts. Step 5: Commit** « Agenda : lire et écrire le format des agendas ».

### Task 2: Les tables et la copie

**Files:** Create `src/agenda/schema.ts`, `src/agenda/copie.ts`, `src/agenda/copie.test.ts`, `src/agenda/lecture.ts` ; Modify `src/db/metier-tables.ts`, migration.

**Interfaces:**
- Tables : `agendas` (`sorte` `moi|relie|os`, `source` `google|infomaniak|lien|os`, `cle`, `nom`, `nom_choisi`, `couleur`, `affiche`, `suivi`, `droits` `modification|lecture|occupe`, `principal`, `genre` `simple|salle|feries`, `lien`, `repere`, `releve_le`, `erreur`, `supprime_le`) ; `agenda_objets` (`agenda_id`, `cle`, `uid`, `version`, `ics` ; hors Google) ; `agenda_evenements` (les champs de `EvenementLu`, plus `agenda_id`, `event_id`, `supprime_le`), unique (`agenda_id`, `uid`, `occurrence`).
- `suivi` : cet agenda compte dans mes rendez-vous et mes heures prises (l'ancien réglage `calendriers`). `affiche` : visible à l'écran.
- Produces: `SourceAgenda = { fournisseur: 'google' | 'infomaniak'; adresse(): Promise<string>; agendas(): Promise<AgendaLu[]>; evenements(cle: string, repere: string | null, fenetre): Promise<{ complet: boolean; lus: EvenementLu[]; objets?: ObjetLu[]; retires: string[]; repere: string | null }> }` ; `ranger(tx, agenda, lecture): Promise<void>` ; `passageAgenda(db, instance, source, maintenant): Promise<void>` ; `FENETRE = { avantJours: 400, apresJours: 550 }` ; `identifiant(uid, occurrence): string` (`ev:` + 22 caractères) ; `lireEvenements(tx, { du, au, agendas?: 'suivis' | 'affiches' }): Promise<Evenement[]>` au format actuel de `connecteurs/google/google.ts`.

- [ ] **Step 1: Essais** : première copie, puis changement d'heure, retrait, nouvel agenda, agenda disparu ; lecture incomplète → rien n'est retiré ; relecture vide alors que la copie avait plus de 20 événements à venir → passage refusé et dit, admis au second passage identique ; `event_id` gardé quand l'horaire change ; `event_id` d'un événement Google = son identifiant Google, ou l'identifiant `os:` qu'il porte ; doublon d'un même événement dans deux agendas suivis → une fois dans les rendez-vous, l'agenda principal gagne ; invitation déclinée absente des heures prises ; isolement entre instances ; la fenêtre avance d'un jour sans rien perdre du passé.
- [ ] **Step 2 à 5** : rouges, écrire, verts, commit « Agenda : une copie dans l'OS ».

### Task 3: Le lecteur Google

**Files:** Create `src/agenda/google.ts`, `src/agenda/google.test.ts`.

**Interfaces:** Produces `sourceGoogle(ctx, options): SourceAgenda & Ecrivain`. `Ecrivain = { creer(agenda, s, o): Promise<EvenementLu>; modifier(agenda, ev, portee, s): Promise<EvenementLu[]>; supprimer(agenda, ev, portee): Promise<Rendu>; rendre(agenda, r: Rendu): Promise<void> }` ; `Portee = 'occurrence' | 'serie'`.

- [ ] **Step 1: Essais** (fausses réponses) : pagination ; toute la fenêtre relue à chaque passage, sans repère ; `recurringEventId` et `originalStartTime` → série et occurrence ; `iCalUID` gardé ; droits `reader|writer|owner|freeBusyReader` ; création, `PATCH` d'une occurrence, de la série, suppression et retour (`status: confirmed`), tous avec `sendUpdates=none` et `If-Match` ; `412` → `ModifieAilleurs` ; autorisation d'écriture absente → la phrase existante « reconnectez le compte ».
- [ ] **Step 2 à 5** ; commit « Agenda : lire et écrire chez Google ».

### Task 4: Le lecteur Infomaniak (CalDAV)

**Files:** Create `src/agenda/caldav.ts`, `src/agenda/caldav.test.ts`, `test/caldav.ts` (sabre/dav en conteneur) ; Modify `src/connexions/brancher.ts`, `src/api/routes.ts`, `web/src/pages/parametres/Connexions.tsx`, `src/connecteurs/infomaniak/index.ts`.

**Interfaces:** Produces `sourceCaldav({ url, identifiant, motDePasse, fetch }): SourceAgenda & Ecrivain` ; `verifierAgenda(...)` ; connexion `kind: 'agenda'`, `fournisseur: 'infomaniak-agenda'` ; secrets `INFOMANIAK_AGENDA_ID`, `INFOMANIAK_AGENDA_MDP` (fichier de secrets de l'instance).

- [ ] **Step 1: Essais contre le vrai serveur** : découverte depuis `https://sync.infomaniak.com` (principal, puis dossier d'agendas), sans rien supposer des adresses ; les redirections et les adresses rendues restent sur le même serveur, sinon refus (le mot de passe ne part nulle part ailleurs) ; seuls les agendas qui acceptent `VEVENT` ; `sync-token`, repère expiré → liste complète ; `calendar-multiget` par 50 ; création avec `If-None-Match: *`, modification et suppression avec `If-Match` ; droits lus dans `current-user-privilege-set` ; `401` → « Infomaniak refuse cet identifiant ou ce mot de passe d'application » ; un objet illisible est passé, les autres sont copiés.
- [ ] **Step 2: Paramètres** : « Brancher l'agenda Infomaniak », identifiant et mot de passe d'application, avec la phrase « Ce n'est pas le mot de passe d'appareil des mails : créez un mot de passe d'application dans votre compte Infomaniak. ». Brancher l'un débranche l'autre sans rien effacer.
- [ ] **Step 3 à 5** ; commit « Agenda : lire et écrire chez Infomaniak ».

### Task 5: Tout ce qui lisait Google lit la copie

**Files:** Modify `src/pilotage/brief.ts`, `src/crm/taches.ts`, `src/conversion/rdv.ts`, `src/cockpit/agenda-pilote.ts`, `src/inbox/outils-mcp.ts`, `src/routines/outils-mcp.ts`, `src/routines/prealable.ts`, `src/prospection/creneaux-frais.ts`, `src/server.ts` (`startAgendas`, toutes les 5 minutes, et au lancement), `src/demo/service.ts` ; tests voisins. Create `src/agenda/acces.ts`.

**Interfaces:** Produces `agendaAJour(db, instance, deps): Promise<{ etat: 'ok' | 'non_configure' | 'erreur'; erreur?: string }>` (copie de moins de 10 minutes : rien ; plus vieille ou absente : un passage, partagé entre les demandes simultanées) ; `heuresPrises(tx, du, au): Promise<Intervalle[]>` (remplace `freeBusy`).

- [ ] **Step 1: Essais** : chaque usage donne le même résultat depuis la copie que par lecture directe, sur le même jeu d'événements ; fournisseur muet → la copie sert et l'état dit de quand elle date ; un rendez-vous créé dans l'OS et sa copie chez le fournisseur ne font qu'un ; déplacé sur le téléphone, le rendez-vous de l'OS prend la nouvelle heure.
- [ ] **Step 2 à 5** ; commit « Cockpit, Inbox et routines lisent l'agenda de l'OS ».

### Task 6: Changer de fournisseur

**Files:** Create `src/agenda/bascule.ts`, `src/agenda/bascule.test.ts` ; Modify `src/agenda/copie.ts`.

- [ ] **Step 1: Essais** : au premier passage complet du nouveau fournisseur, chaque occurrence reprend l'`event_id` de l'ancienne (même `uid` et même occurrence, à défaut même titre et mêmes heures) ; affichage, couleur et `suivi` suivent l'agenda du même nom ; les agendas de l'ancien fournisseur ne disparaissent qu'ensuite ; un événement absent du nouveau fournisseur mais lié à une fiche garde son `rendez_vous` ; coupure au milieu → rien n'est perdu, le passage suivant finit ; retour à Google possible.
- [ ] **Step 2 à 5** ; commit « Agenda : passer de Google à Infomaniak sans rien perdre ».

### Task 7: Contrôle de la PR A

- [ ] `npm run verify`, `TZ=UTC npx vitest run web/src`, relecture neuve, PR, CI, déploiement ; sur le serveur, comparer le nombre de rendez-vous des 7 derniers et 15 prochains jours avant et après (hors dépôt).

## PR B : le nouvel écran

### Task 8: Écrire depuis l'OS

**Files:** Create `src/agenda/gestes.ts`, `src/agenda/gestes.test.ts`, `src/agenda/routes.ts`, `src/agenda/routes.test.ts`, `src/agenda/prevenir.ts` ; Modify `src/app.ts`, `src/conversion/rdv.ts` (la création passe par ici).

**Interfaces:**
- `GET /api/i/:slug/agenda?du&au` → `{ agendas: AgendaVu[]; evenements: EvenementVu[]; etat; releveLe }` ; `EvenementVu` porte `client: { nom, teinte } | null`, `motif`, `statut` (`a_trier|rdv|ignore`), `reserve` (créneau de plus de 2 h ou marqué), `reponses`, `modifiable`.
- `GET …/agenda/evenements/:id` (fiche : invités, réponses, affaire, visio, compte rendu) ; `POST …/evenements` ; `PATCH …/evenements/:id` `{ portee, prevenir, version, …SaisieEvenement partielle }` ; `DELETE` ; `POST …/evenements/:id/annuler` `{ jeton }` ; `PATCH …/agendas/:id` ; `POST …/agendas` ; `DELETE …/agendas/:id` et son retour ; `GET …/agenda/libre?duree&du` (premiers créneaux libres).
- `prevenir` : un mail par la file d'envoi de la livraison 3, avec l'invitation jointe (`REQUEST` ou `CANCEL`) et une phrase : « Notre rendez-vous du mardi 5 janvier à 10 h est déplacé au jeudi 7 janvier à 14 h. »

- [ ] **Step 1: Essais** : créer, déplacer, étirer, supprimer, annuler (10 minutes) ; une occurrence ou toute la série ; chevauchement rendu dans la réponse, jamais bloquant ; salle déjà prise dite ; sans changement d'horaire, `prevenir` refusé ; verrou fermé ; version périmée → 409 « Ce rendez-vous a changé ailleurs. Le voici à jour. » ; double envoi du même formulaire → un seul événement ; lien au contact, à l'entreprise et à l'affaire repris des invités.
- [ ] **Step 2 à 5** ; commit « Agenda : créer, déplacer, annuler ».

### Task 9: Agendas reliés et agendas de l'OS

**Files:** Create `src/agenda/lien.ts`, `src/agenda/lien.test.ts`, `src/agenda/feries.ts`, `src/agenda/feries.test.ts`.

- [ ] **Step 1: Essais** : lien `webcal://` ou `https://`, relu toutes les 30 minutes avec `ETag` ; adresse privée, redirection vers une adresse privée, page qui n'est pas un agenda, fichier de plus de 5 Mo → refus clair ; une panne garde la dernière lecture ; jours fériés de France calculés (Pâques, Ascension, Pentecôte ; Alsace-Moselle en option) ; agenda simple ; salle : deux réservations qui se croisent sont signalées. Le lien n'est jamais rendu en entier par l'API.
- [ ] **Step 2 à 5** ; commit « Agenda : agendas des autres et agendas de l'OS ».

### Task 10: La semaine et le jour

**Files:** Create `web/src/agenda.ts` (API), `web/src/pages/agenda/` : `Agenda.tsx`, `Barre.tsx`, `Colonne.tsx` (petit mois et agendas), `Grille.tsx`, `Evenement.tsx`, `disposer.ts`, `agenda.css`, essais ; Modify `web/src/pages/Agenda.tsx`.

- [ ] **Step 1: Essais** de `disposer.ts` : chevauchements, rubans des autres agendas à droite, créneau réservé dessous, événement à cheval sur minuit, week-end vide étroit ; de l'écran : « V - Client x Hôte - Motif » affiché « Client », heure, motif ; pointillé sans réponse ; bandeau de la prochaine visio ; état vide, en panne, copie en cours ; vue jour à une colonne par agenda.
- [ ] **Step 2: Écrire** d'après la maquette `private/maquettes/messages-agenda.html` (hors dépôt). Reprendre `Annonce`, `Menu`, `Modal`, `useTouches` de Messages. Filtre par instance et tri des événements douteux gardés ; « Toutes les tâches » mène au tableau actuel.
- [ ] **Step 3 à 5** ; commit « Agenda : la semaine et le jour ».

### Task 11: Créer, déplacer, étirer

**Files:** Create `FicheEvenement.tsx`, `FormulaireEvenement.tsx`, `useGrille.ts`, `Prevenir.tsx`, essais.

- [ ] **Step 1: Essais** : clic dans une case → formulaire rempli ; tracé ; déplacement et étirement à la souris (pas de 15 minutes), au clavier depuis la fiche (« Modifier ») ; question « Prévenir » posée à l'écart, avec l'ancien et le nouvel horaire ; « Annuler » 10 secondes ; série : « Ce rendez-vous » ou « Toute la série » ; saisie commencée reprise après fermeture ; barre de la journée et créneaux libres ; refus du fournisseur → retour à la place d'origine et message.
- [ ] **Step 2 à 5** ; commit « Agenda : créer et déplacer dans la grille ».

### Task 12: Le mois, les tâches, les agendas, le téléphone

**Files:** Create `Mois.tsx`, `TachesAPlacer.tsx`, `AjoutAgenda.tsx`, essais.

- [ ] **Step 1: Essais** : mois avec « +3 autres » ; tâche glissée dans la grille ou placée au premier créneau libre dont l'heure est écrite sur le bouton ; afficher, afficher seul, renommer, couleur, retirer avec annulation ; ajout par lien ou agenda de l'OS, avec la phrase « Il n'existe que dans l'OS, ni sur votre téléphone ni chez d'autres personnes. » ; téléphone : un jour, balayage remplacé par des boutons, création par le bouton « + ».
- [ ] **Step 2 à 5** ; commit « Agenda : mois, tâches et agendas ».

### Task 13: Contrôle d'ensemble

- [ ] axe-core, clavier seul, 360, 768, 1280 et 1440 px, essai fictif complet (Google et Infomaniak), `docs/EXPLOITATION.md`, relecture neuve, PR B, déploiement, explication à Marc.

## Hors de cette livraison

- Page publique de prise de rendez-vous : l'OS n'est pas joignable d'Internet ; elle demande un choix d'hébergement.
- Rappels sonores : ils sont enregistrés dans l'événement et sonnent sur le téléphone ; l'OS affiche un bandeau.
- Rédiger et envoyer une invitation, lire les réponses reçues par mail, créer la salle : livraison 6.
- « Ce rendez-vous et les suivants » : une occurrence ou toute la série seulement.
