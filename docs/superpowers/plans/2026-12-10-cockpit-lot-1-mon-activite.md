# Cockpit, lot 1 « Mon activité » — plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** dans le cockpit de Mon activité, un programme du jour construit automatiquement (rendez-vous,
tâches de tous les espaces, actions de l'Inbox, séances minutées de prospection et de marketing),
dosé par l'objectif de facturation récurrente, avec le mandat du jour lu dans l'agenda.

**Architecture :** un module serveur `src/cockpit/` fait de fonctions pures (présence, objectif et
rythme, placement du programme) et d'un service qui rassemble les données existantes (agenda Google
en lecture, tâches du périmètre, sujets de l'Inbox, activités de prospection, publications). Le
programme est calculé **sur le serveur** (toujours allumé, `simatis-mini`), enregistré une fois par
jour dans `cockpit_jours`, et recalculé seulement sur « Réorganiser la suite ». Claude n'intervient
que pour proposer les taux du secteur, par une routine de l'exécuteur.

**Tech Stack :** TypeScript, Fastify, Drizzle (PostgreSQL), Zod, React, Vitest (+ Testing Library).

**Spec :** `docs/superpowers/specs/2026-12-10-cockpit-pilotage-design.md` (lot 1 du tableau
« Livraisons proposées »).

## Global Constraints

- Dépôt public : aucun nom de client, aucun montant réel, dans le code, les tests, les démos et les
  commits. Données fictives uniquement (« Mandat A », « Verrerie Alpha »…).
- L'agenda Google est **lu, jamais écrit** : aucun appel d'écriture vers Google dans ce lot.
- Le cockpit lit les autres modules (Prospection, SalesNav, Marketing, Inbox, CRM) sans les modifier.
- Fuseau `Europe/Paris` pour tous les jours, semaines et heures (`zoned`, `jourDe`, `decaler`).
- Interface en français, charte actuelle (`styles.css`, `interface.css`, `cockpit.css`,
  `icons.tsx`), aucun emoji, pas d'animation décorative.
- L'objectif ne compte que le **récurrent des mandats** ; les revenus exceptionnels sont affichés à
  côté et n'entrent pas dans le calcul.
- Fichiers « chauds » (`src/db/metier-tables.ts`, `drizzle/meta/_journal.json`, `package.json`) :
  une seule session à la fois. Avant la tâche 4, `git worktree list` et `git diff --stat origin/main`
  dans le worktree `plan-action` ; si la migration y est en cours, attendre ou prévenir Marc.
- `npm run verify` vert avant chaque commit ; vérification dans le navigateur pour l'interface.

## Décisions de ce plan (prises dans le cadre laissé au constructeur)

- **Programme calculé sur le serveur, pas par une routine Claude** : le placement est déterministe et
  testable, et le serveur tourne en continu ; la contrainte « poste éteint » de la spec disparaît pour
  le planning du jour. Une minuterie du serveur prépare le programme à **7 h 45** les jours ouvrés ;
  s'il manque à l'ouverture du cockpit, il est calculé à ce moment.
- **Mandats actifs et panier** : lus dans les **affaires récurrentes gagnées** de Mon activité
  (`opportunites.modeFacturation = 'recurrent'`, `clos = 'gagne'`, `montant` mensuel, en cours entre
  `debutEngagement` et `debutEngagement + dureeEngagementMois`), déjà tenues pour la Gestion. Cela
  remplace le « montant saisi par espace » des choix de la spec (spec mise à jour en tâche 10).
- **Entonnoir de l'objectif**, cinq étapes fixes et quatre taux : `contact → reponse → rdv →
  proposition → signe`.
  - contact = mails de prospection envoyés (`prospection_occurrences.envoyeAt`) + demandes et
    messages SalesNav envoyés (`salesnav_actions` `demande_envoyee`, `message_envoye`) ;
  - reponse = occurrences à l'état `reponse` ou `rdv` + `salesnav_actions` `reponse_recue` ;
  - rdv et proposition = affaires de Mon activité ayant atteint l'étape du pipeline choisie dans les
    réglages (`objectif.etapes.rdv`, `objectif.etapes.proposition`) ;
  - signe = affaires récurrentes gagnées.
  - Un taux est **mesuré** quand l'étape de départ compte au moins **10** éléments sur les 180
    derniers jours ; sinon on garde la valeur saisie, ou à défaut l'estimation de Claude.
- **Tâche ou action** : une tâche CRM de type `appel` ou `email`, ou de durée inférieure à 30 min, est
  une **action** ; sinon c'est une **tâche** (durée `dureeMinutes`, à défaut 60 min). Un sujet de
  l'Inbox est une action de 5 min.
- **Séances** : `mails` (Campagnes), `salesnav` (Radar), `marketing` (Publications). Temps unitaires
  par défaut : mail 6 min, demande SalesNav 3 min, publication 10 min (réglables). SalesNav plafonné
  par le `quotaJour` de `salesnav_reglages`. Répartition mails / SalesNav selon la part des 28
  derniers jours, 50/50 sans historique.
- **Jour chez un mandat** : les séances de Mon activité sont réduites de moitié (minimum 15 min),
  sauf si le rythme réel de la semaine est sous 50 % du nécessaire (durée pleine).
- **Heures de travail** par défaut 08:30–18:00, réglables. Un bloc d'actions de 20 min ouvre la
  journée, un second à 13:30 s'il reste des actions.
- Les messages et missions du relais arrivent déjà dans l'Inbox (sujets) : le lot 1 les lit là.

## Review Focus

1. **Agenda non connecté ou en erreur** : le programme se construit quand même, sans rendez-vous, avec
   un avertissement visible (`agenda: 'non_configure' | 'erreur'`) — test en tâche 6.
2. **Invitation « P - » au nom inconnu** : le jour reste Mon activité, le nom inconnu est signalé,
   rien n'est deviné ; deux présences le même jour : la plus longue l'emporte, l'autre est signalée —
   tests en tâche 1.
3. **Débordement** : plus de travail que de capacité → les éléments en trop vont dans `debordement`,
   jamais supprimés en silence — test en tâche 5.
4. **Bornes de jour et changement d'heure** : un événement « journée entière » a une date de fin
   exclusive ; le 28 mars 2027 (passage à l'heure d'été) le programme garde les bonnes heures — tests
   en tâches 1 et 5.
5. **Objectif incalculable** : aucun mandat ni panier, ou un taux à 0 → `rythme: null` avec une
   raison lisible, jamais `Infinity` ni `NaN` — test en tâche 2.

---

### Task 1 : Mandat du jour lu dans l'agenda

**Files :**
- Create : `src/cockpit/presence.ts`
- Test : `src/cockpit/presence.test.ts`
- Modify : `src/instances/schema.ts` (`InstanceConfig`)

**Interfaces :**
- Consumes : `Evenement` (`src/connecteurs/google/google.ts`).
- Produces :
  - `InstanceConfig.agenda?: { nom: string }` (mandat : son nom dans les titres « P - »).
  - `type Presence = { slug: string | null; evenement: Evenement | null; inconnus: string[]; autres: string[] }`
  - `mandatDuJour(evenements: Evenement[], mandats: { slug: string; nomAgenda: string }[], jour: string): Presence`
  - `lireNomPresence(titre: string): string | null`

- [ ] **Step 1 : tests qui échouent** — `lireNomPresence('P - Verrerie Alpha x SIMATIS')` →
  `'Verrerie Alpha'` ; `'P - Verrerie Alpha x SIMATIS - Journée salon'` → `'Verrerie Alpha'` ;
  `'p-verrerie alpha X simatis'` → `'verrerie alpha'` ; `'Point Verrerie'` → `null`.
  `mandatDuJour` : un événement journée entière le 2027-01-12 (fin 2027-01-13) et le mandat
  `{ slug: 'verrerie-alpha', nomAgenda: 'Verrerie Alpha' }` → `slug: 'verrerie-alpha'` ; le même
  événement interrogé pour le 2027-01-13 → `slug: null` (fin exclusive) ; titre « P - Inconnue x
  SIMATIS » → `slug: null, inconnus: ['Inconnue']` ; deux présences (journée entière et 9 h–12 h) →
  la journée entière l'emporte, l'autre slug dans `autres` ; comparaison sans casse ni espaces
  superflus.
- [ ] **Step 2 :** `npx vitest run src/cockpit/presence.test.ts` → FAIL (module absent).
- [ ] **Step 3 :** implémenter `lireNomPresence` (regex `^\s*P\s*-\s*(.+?)\s+x\s+`, insensible à la
  casse) et `mandatDuJour` (jour comparé en Paris ; durée la plus longue gagne) ; ajouter `agenda` à
  `InstanceConfig` avec un commentaire.
- [ ] **Step 4 :** relancer → PASS.
- [ ] **Step 5 :** `npm run verify` puis commit « Cockpit : mandat du jour lu dans l'agenda ».

### Task 2 : Objectif d'activité et rythme nécessaire

**Files :**
- Create : `src/cockpit/objectif.ts`
- Test : `src/cockpit/objectif.test.ts`
- Modify : `src/instances/schema.ts` (`InstanceConfig.objectif`)

**Interfaces :**
- Produces :
  - `ETAPES_OBJECTIF = ['contact', 'reponse', 'rdv', 'proposition', 'signe'] as const` et
    `type EtapeObjectif = (typeof ETAPES_OBJECTIF)[number]`
  - `type OrigineTaux = 'estime' | 'saisi' | 'mesure'`
  - `type ObjectifActivite = { mensuel: number; dateCible: string; dureeMoyenneMois: number; panierDefaut: number; taux: { de: EtapeObjectif; valeur: number; origine: 'estime' | 'saisi'; source?: string }[]; etapes: { rdv: string | null; proposition: string | null }; tempsUnitaire: { mail: number; demande: number; publication: number }; heures: { debut: string; fin: string }; exceptionnels: { mois: string; montant: number; libelle: string }[] }`
    stocké dans `InstanceConfig.objectif?: Partial<ObjectifActivite>` ; `OBJECTIF_DEFAUT` donne
    `dureeMoyenneMois: 12`, `tempsUnitaire { mail: 6, demande: 3, publication: 10 }`,
    `heures { debut: '08:30', fin: '18:00' }`, le reste vide.
  - `type AffaireRecurrente = { montant: number | null; debutEngagement: string | null; dureeEngagementMois: number }`
  - `mandatsActifs(affaires: AffaireRecurrente[], jour: string): { nombre: number; recurrentMensuel: number; panier: number | null }`
  - `type TauxEffectif = { de: EtapeObjectif; valeur: number; origine: OrigineTaux }`
  - `tauxEffectifs(objectif: ObjectifActivite, mesures: Partial<Record<EtapeObjectif, { depart: number; arrivee: number }>>): TauxEffectif[]` (seuil 10)
  - `type Rythme = { mandatsNecessaires: number; manque: number; signaturesParMois: number; parSemaine: Record<EtapeObjectif, number>; entretien: boolean }`
  - `calculerRythme(objectif: ObjectifActivite, actifs: ReturnType<typeof mandatsActifs>, taux: TauxEffectif[], jour: string): { rythme: Rythme } | { rythme: null; raison: string }`

- [ ] **Step 1 : tests qui échouent** (valeurs fictives) :
  - `mandatsActifs` : affaires 3 000 (début 2026-12-01, 12 mois) et 2 000 (début 2025-01-01, 12 mois)
    au 2027-01-10 → `{ nombre: 1, recurrentMensuel: 3000, panier: 3000 }`.
  - `tauxEffectifs` : mesure `{ depart: 9, arrivee: 3 }` → reste `saisi` ; `{ depart: 12, arrivee: 3 }`
    → `{ valeur: 0.25, origine: 'mesure' }`.
  - `calculerRythme` : objectif 9 000, panier 3 000, 1 actif, date cible à 4 mois, durée 12, taux
    tous à 0,5 → `mandatsNecessaires 3`, `manque 2`, `signaturesParMois` = 2/4 + 1/12 ≈ 0,583,
    `parSemaine.signe` ≈ 0,583 × 12/52, `parSemaine.contact` = `parSemaine.signe` / 0,5⁴,
    `entretien false`.
  - 3 actifs sur 3 nécessaires → `entretien true`, `signaturesParMois` = 3/12.
  - aucun actif et `panierDefaut` 0 → `{ rythme: null, raison: 'Panier moyen inconnu : saisissez-le dans les réglages.' }` ;
    un taux à 0 → `rythme: null` avec raison « Taux … à 0 » ; date cible passée → manque réparti sur 1 mois.
- [ ] **Step 2 :** lancer → FAIL.
- [ ] **Step 3 :** implémenter (panier = `actifs.panier ?? objectif.panierDefaut` ; mois restants =
  max(1, mois entiers jusqu'à `dateCible`) ; semaine = mois × 12/52).
- [ ] **Step 4 :** PASS.
- [ ] **Step 5 :** `npm run verify`, commit « Cockpit : objectif d'activité et rythme nécessaire ».

### Task 3 : Mesures réelles de l'entonnoir et du rythme

**Files :**
- Create : `src/cockpit/mesures.ts`
- Test : `src/cockpit/mesures.test.ts` (base de test, `setupTestApp`)

**Interfaces :**
- Consumes : `ObjectifActivite`, `EtapeObjectif`, `AffaireRecurrente` (tâche 2) ; tables
  `prospectionOccurrences`, `salesnavActions`, `salesnavReglages`, `opportunites` ;
  `conversionRates`/rangs d'étapes de `src/crm/pipeline.ts`.
- Produces :
  - `compterEntonnoir(db: Executor, instance: Instance, objectif: ObjectifActivite, depuis: Date, jusqua: Date): Promise<Partial<Record<EtapeObjectif, { depart: number; arrivee: number }>>>`
  - `rythmeReel(db: Executor, instance: Instance, debut: Date, fin: Date): Promise<{ mails: number; demandes: number; reponses: number; rdv: number; propositions: number; signes: number }>`
  - `affairesRecurrentes(db: Executor, instance: Instance): Promise<AffaireRecurrente[]>`
  - `quotaSalesnav(db: Executor, instance: Instance): Promise<number>`

- [ ] **Step 1 : tests qui échouent** sur une instance `propre` fictive : 4 occurrences `envoye`, 1
  `reponse`, 3 `salesnav_actions demande_envoyee`, 1 `reponse_recue` → `rythmeReel` donne
  `mails 5` (les occurrences `reponse` ont aussi été envoyées), `demandes 3`, `reponses 2` ;
  `compterEntonnoir` donne `contact { depart: 8, arrivee: 2 }` ; une affaire récurrente gagnée
  remonte dans `affairesRecurrentes`, une affaire `spot` gagnée non ; une autre instance n'est jamais
  comptée (cloisonnement).
- [ ] **Step 2 :** FAIL.
- [ ] **Step 3 :** implémenter avec `withInstance` ; rdv et proposition selon `objectif.etapes`
  (étape la plus loin atteinte, comme `conversionRates`), étape non réglée → pas de mesure.
- [ ] **Step 4 :** PASS.
- [ ] **Step 5 :** verify, commit « Cockpit : mesures réelles de l'entonnoir ».

### Task 4 : Table des jours du cockpit

**Files :**
- Create : `src/cockpit/schema.ts`, `src/cockpit/jours.ts`, migration générée `drizzle/NNNN_*.sql`
- Modify : `src/db/metier-tables.ts`
- Test : `src/cockpit/jours.test.ts`

**Interfaces :**
- Produces :
  - table `cockpit_jours` : `id`, `metierColumns()`, `jour date not null`, `mandatChoisi text null`
    (slug forcé par le sélecteur ; `'mon-activite'` force Mon activité), `programme jsonb null`
    (`Programme`, tâche 5), `seancesFaites jsonb not null default []` (`CleSeance[]`), `genereAt
    timestamptz null` ; index unique `(instance_id, jour)` ; `instanceIsolation('cockpit_jours')`.
  - `type JourCockpit = typeof cockpitJours.$inferSelect`
  - `lireJour(db: Executor, instance: Instance, jour: string): Promise<JourCockpit | null>`
  - `ecrireJour(db: Executor, instance: Instance, jour: string, patch: Partial<Pick<JourCockpit, 'mandatChoisi' | 'programme' | 'seancesFaites'>>): Promise<JourCockpit>` (upsert)

- [ ] **Step 0 :** vérifier qu'aucune autre session ne touche aux fichiers chauds (Global Constraints).
- [ ] **Step 1 : tests qui échouent** : upsert puis relecture ; deux instances, même jour → lignes
  distinctes et invisibles l'une pour l'autre ; `seancesFaites` vide par défaut.
- [ ] **Step 2 :** FAIL.
- [ ] **Step 3 :** schéma, ajout à `metier-tables.ts`, `npm run db:generate`, fonctions.
- [ ] **Step 4 :** PASS ; `npm test` passe le contrôle `migrations-check`.
- [ ] **Step 5 :** verify, commit « Cockpit : table des jours ».

### Task 5 : Placement du programme du jour

**Files :**
- Create : `src/cockpit/programme.ts`
- Test : `src/cockpit/programme.test.ts`

**Interfaces :**
- Consumes : `Rythme` (tâche 2).
- Produces :
  - `type CleSeance = 'mails' | 'salesnav' | 'marketing'`
  - `type TacheOuverte = { id: string; titre: string; type: 'appel' | 'email' | 'tache' | 'reunion' | 'echeance' | 'dejeuner'; echeance: Date | null; dureeMinutes: number | null }`
    (les colonnes de `taches` ; `reunion` et `dejeuner` sont ignorées, l'agenda les porte déjà)
  - `type Element = { id: string; espace: string; genre: 'rdv' | 'tache' | 'action' | 'bloc' | 'seance'; titre: string; debut: string | null; minutes: number; source: { type: 'tache' | 'sujet' | 'evenement' | 'seance'; id: string; slug: string }; retard: boolean; objectif?: number; ecran?: string }`
    (`ecran` : `#/<slug>/prospection`, `#/<slug>/radar` ou `#/<slug>/publications`)
  - `type Programme = { jour: string; espaceDuJour: string; elements: Element[]; aPlacer: Element[]; debordement: Element[]; genereAt: string }`
  - `type EntreesProgramme = { jour: string; maintenant: Date; heures: { debut: string; fin: string }; espaceDuJour: string; slugMonActivite: string; evenements: Evenement[]; taches: (TacheOuverte & { slug: string })[]; sujets: { id: string; titre: string; slug: string }[]; seances: { cle: CleSeance; slug: string; objectif: number; minutes: number }[] }`
  - `construireProgramme(e: EntreesProgramme): Programme`
  - `seancesDuJour(rythme: Rythme | null, opts: { joursOuvres: number; partMails: number; quotaSalesnav: number; publicationsAArbitrer: number; tempsUnitaire: ObjectifActivite['tempsUnitaire']; jourChezMandat: boolean; enRetard: boolean; slug: string }): EntreesProgramme['seances']`
- Règles de placement (ordre) : les rendez-vous (événements horaires hors « P - ») sont fixes ; bloc
  d'actions de 20 min au début des heures de travail ; tâches dans les créneaux libres, retards
  d'abord puis échéance, celles du mandat du jour avant les autres espaces ; séances l'après-midi
  (à partir de 14:00, sinon au premier créneau libre) ; second bloc d'actions à 13:30 s'il en reste ;
  ce qui ne tient pas → `debordement`. Rien n'est placé avant `maintenant` (sert à « Réorganiser »).

- [ ] **Step 1 : tests qui échouent** :
  - journée vide 08:30–18:00, une tâche de 2 h et 3 actions → bloc 08:30 (20 min, 3 actions), tâche
    08:50 ; un rendez-vous 09:00–10:00 → la tâche part à 10:00.
  - tâche en retard placée avant une tâche du jour ; tâche du mandat du jour avant une tâche de Mon
    activité.
  - 12 h de tâches → le surplus dans `debordement`, la somme placée ≤ capacité.
  - l'événement « P - … » n'occupe aucun créneau.
  - `maintenant` à 15:10 → rien avant 15:10.
  - le 2027-03-28 (heure d'été), 08:30 Paris reste 08:30 dans `debut`.
  - `seancesDuJour` : rythme 20 contacts/semaine, 5 jours, part mails 0,5, quota 10, chez un mandat,
    pas en retard → 4 contacts par jour, 2 mails (12 min, réduits de moitié à 6, relevés au
    minimum de 15 min) et 2 demandes (6 min, 3, relevés à 15 min) ;
    `enRetard: true` → durées pleines ; `publicationsAArbitrer: 0` → pas de séance marketing ;
    `rythme: null` → seule la séance marketing éventuelle.
- [ ] **Step 2 :** FAIL.
- [ ] **Step 3 :** implémenter (fonctions pures, `zoned` pour les heures).
- [ ] **Step 4 :** PASS.
- [ ] **Step 5 :** verify, commit « Cockpit : placement du programme du jour ».

### Task 6 : Service et routes du cockpit

**Files :**
- Create : `src/cockpit/service.ts`, `src/cockpit/routes.ts`
- Modify : `src/app.ts` (enregistrement + minuterie 7 h 45)
- Test : `src/cockpit/routes.test.ts`

**Interfaces :**
- Consumes : tâches 1 à 5 ; `perimetre` (`src/instances/service.ts`) ; `rendezVous`
  (`src/pilotage/brief.ts`) ; tâches ouvertes du jour comme dans `getBrief` ; sujets `a_traiter` de
  l'Inbox ; `marketingPublications` du jour sans `valideeLe` ni `publieeLe` ; `marquerFait`.
- Produces (routes, instance `propre` seulement ; 404 sinon) :
  - `GET /api/i/:slug/cockpit/jour?jour=AAAA-MM-JJ` → `{ programme: Programme; presence: Presence; agenda: 'ok' | 'non_configure' | 'erreur'; ouJenSuis: { rythme: Rythme | null; raison?: string; reel: Awaited<ReturnType<typeof rythmeReel>>; actifs: ReturnType<typeof mandatsActifs>; objectifMensuel: number; exceptionnelsDuMois: number; taux: TauxEffectif[] }; seancesFaites: CleSeance[]; mandats: { slug: string; nom: string }[] }`
    (calcule et enregistre le programme s'il manque ; sinon renvoie l'enregistré, plus les nouveaux
    sujets et tâches arrivés depuis dans `aPlacer`).
  - `POST /api/i/:slug/cockpit/jour/mandat` `{ jour, slug: string | null }` → force l'espace du jour,
    recalcule.
  - `POST /api/i/:slug/cockpit/jour/reorganiser` `{ jour }` → recalcule à partir de maintenant.
  - `POST /api/i/:slug/cockpit/jour/seances/:cle/fait` `{ jour, fait: boolean }`.
  - `GET` / `PUT /api/i/:slug/cockpit/objectif` (Zod : montants entiers ≥ 0, taux 0–1, heures
    `HH:MM`, dates `AAAA-MM-JJ`) ; `PUT /api/i/:slug/cockpit/noms-agenda` `{ noms: { slug, nom }[] }`
    (écrit `config.agenda` des mandats du périmètre).
  - `preparerJourneesDuMatin(db: Database, deps: ConnexionDeps, maintenant: Date): Promise<number>`
    appelée par une minuterie d'`app.ts` (même modèle que les autres `setInterval`), une fois par
    jour ouvré à partir de 07:45 Paris, pour chaque instance `propre`.

- [ ] **Step 1 : tests qui échouent** (Fastify + base de test, agenda simulé) :
  - agenda non connecté → 200, `agenda: 'non_configure'`, programme construit sans rendez-vous.
  - une tâche ouverte d'un mandat du périmètre apparaît avec son `slug` ; une instance hors périmètre
    n'apparaît pas.
  - deuxième `GET` le même jour → même programme (enregistré), un sujet ajouté entre-temps est dans
    `aPlacer`.
  - `POST …/mandat` puis `GET` → `espaceDuJour` forcé ; `POST …/reorganiser` → aucun élément avant
    maintenant ; `POST …/seances/mails/fait` → `seancesFaites` contient `mails`.
  - `PUT objectif` invalide (taux 1,5) → 400 ; valide → relu à l'identique.
  - instance `mandat` → 404 sur toutes les routes.
  - aucune requête d'écriture vers Google (le faux client ne reçoit que des lectures).
  - `preparerJourneesDuMatin` un samedi → 0 ; un lundi à 07:50 → 1, puis 0 au second passage.
- [ ] **Step 2 :** FAIL.
- [ ] **Step 3 :** implémenter le service (assemblage), les routes, l'enregistrement et la minuterie.
- [ ] **Step 4 :** PASS.
- [ ] **Step 5 :** verify, commit « Cockpit : service et routes du programme du jour ».

### Task 7 : Taux du secteur proposés par Claude

**Files :**
- Modify : `src/routines/schema.ts` (`CleRoutine` + enum `'objectif'`), `src/routines/params.ts`
  (entrée du catalogue, `concerne` : instance `propre` seulement, pas de planification), `src/routines/outils-mcp.ts`
- Create : `runner/skills/estimer-entonnoir/SKILL.md`
- Test : `src/routines/routines.test.ts` (ou `src/cockpit/outils-mcp.test.ts`)

**Interfaces :**
- Produces :
  - routine `{ cle: 'objectif', nom: 'Taux de l’entonnoir', skill: 'estimer-entonnoir' }`, lancée à
    la demande depuis les réglages (`demanderExecution(tx, 'objectif', 'pilote')`).
  - outil MCP `proposer_taux_entonnoir`, input `{ taux: { de: EtapeObjectif; valeur: number (0–1); source: string }[] }` (4 éléments, un par étape de départ sauf `signe`) : écrit chaque taux
    dans `config.objectif.taux` avec `origine: 'estime'`, **sans écraser** un taux `saisi`.
  - outil MCP de lecture `contexte_objectif` : réglages, mesures et activité des 180 derniers jours
    (chiffres seulement).
  - la skill : lit le contexte, cherche des ordres de grandeur du secteur (conseil et accompagnement
    commercial des PME), cite ses sources, appelle `proposer_taux_entonnoir`. Aucun nom ni montant
    réel dans le fichier.

- [ ] **Step 1 : tests qui échouent** : l'outil écrit 4 taux `estime` ; un taux déjà `saisi` reste
  inchangé ; une valeur 1,2 est refusée ; `concerne('objectif', mandat)` → `false`.
- [ ] **Step 2 :** FAIL.
- [ ] **Step 3 :** implémenter catalogue, outils, skill.
- [ ] **Step 4 :** PASS.
- [ ] **Step 5 :** verify, commit « Cockpit : taux du secteur proposés par Claude ».

### Task 8 : Écran du jour dans le cockpit

**Files :**
- Modify : `web/src/api.ts` (types et appels des routes de la tâche 6), `web/src/pages/Cockpit.tsx`,
  `web/src/cockpit.css`
- Create : `web/src/pages/cockpit/Journee.tsx`, `web/src/pages/cockpit/OuJenSuis.tsx`
- Test : `web/src/pages/cockpit/Journee.test.tsx`, `web/src/pages/Cockpit.test.tsx`

**Interfaces :**
- Consumes : routes de la tâche 6 ; `POST /api/i/:slug/taches/:id/fait` (avec le `slug` de l'espace de
  la tâche) ; action de l'Inbox existante pour cocher un sujet.
- Produces : `fetchJourCockpit(slug, jour)`, `choisirMandatDuJour(slug, jour, mandat)`,
  `reorganiserJour(slug, jour)`, `marquerSeance(slug, jour, cle, fait)` dans `api.ts` ;
  `<Journee slug />`, `<OuJenSuis donnees />`.
- Disposition (schéma de la spec) : en-tête « date · Mandat du jour : [sélecteur] » ; colonne
  « Programme » (heure, titre, durée, espace en étiquette pour les autres espaces, case à cocher ;
  séance : objectif « 8 mails » et bouton « Ouvrir » vers `ecran`) ; « À placer » et « Débordement »
  repliés sous le programme ; bouton « Réorganiser la suite de la journée » ; colonne « Où j'en
  suis » : récurrent du mois / objectif, mandats x / y, rythme de la semaine réel / nécessaire par
  étape (taux marqués estimé, saisi ou mesuré), exceptionnels du mois ; avertissement si l'agenda est
  absent ou si un nom « P - » est inconnu. Seulement pour une instance `propre` : le cockpit d'un
  mandat reste celui d'aujourd'hui. Le bandeau « À traiter » et les sections du Brief restent en
  dessous.

- [ ] **Step 1 : tests qui échouent** (API simulée) : le programme s'affiche dans l'ordre des heures ;
  cocher une tâche d'un mandat appelle `taches/:id/fait` avec le slug du mandat ; le bouton « Ouvrir »
  d'une séance pointe vers `#/<slug>/prospection` ; changer le sélecteur appelle
  `choisirMandatDuJour` puis recharge ; `rythme: null` affiche la raison ; `agenda: 'erreur'` affiche
  l'avertissement ; une instance `mandat` n'affiche pas `<Journee>`.
- [ ] **Step 2 :** FAIL.
- [ ] **Step 3 :** implémenter (composants, styles dans `cockpit.css`, icônes existantes).
- [ ] **Step 4 :** PASS.
- [ ] **Step 5 :** verify, commit « Cockpit : écran du programme du jour ».

### Task 9 : Réglages de l'objectif

**Files :**
- Create : `web/src/pages/cockpit/ReglagesObjectif.tsx`
- Modify : `web/src/api.ts`, `web/src/pages/cockpit/OuJenSuis.tsx` (bouton « Réglages »)
- Test : `web/src/pages/cockpit/ReglagesObjectif.test.tsx`

**Interfaces :**
- Consumes : `GET`/`PUT …/cockpit/objectif`, `PUT …/cockpit/noms-agenda`, lancement de la routine
  `objectif` (route existante de lancement des routines).
- Produces : une fenêtre (`Fenetre`) avec : objectif mensuel récurrent, date cible, durée moyenne
  d'un mandat, panier par défaut ; les quatre taux (valeur en %, origine, source au survol, bouton
  « Demander à Claude ») ; étapes du pipeline pour rdv et proposition ; temps unitaires ; heures de
  travail ; revenus exceptionnels (ajout, suppression) ; pour chaque mandat du périmètre, son « nom
  dans l'agenda ».

- [ ] **Step 1 : tests qui échouent** : enregistrer envoie les valeurs saisies ; un taux modifié à la
  main passe en `saisi` ; « Demander à Claude » lance la routine et affiche « demandé » ; un taux à
  150 % est refusé avant envoi.
- [ ] **Step 2 :** FAIL.
- [ ] **Step 3 :** implémenter.
- [ ] **Step 4 :** PASS.
- [ ] **Step 5 :** verify, commit « Cockpit : réglages de l'objectif ».

### Task 10 : Vérification, spec et livraison

**Files :**
- Modify : `docs/superpowers/specs/2026-12-10-cockpit-pilotage-design.md` (choix « mandats actifs »
  et « planning du matin calculé sur le serveur », conformes à ce plan)

- [ ] **Step 1 :** `npm run verify` vert.
- [ ] **Step 2 :** navigateur (serveur de dev en tâche de fond suivie, instance de démonstration
  fictive) : un jour Mon activité et un jour avec une invitation « P - Mandat A x SIMATIS » simulée ;
  sélecteur, cocher, « Ouvrir », « Réorganiser », réglages ; capture d'écran.
- [ ] **Step 3 :** mettre la spec à jour, commit ; `git fetch && git rebase origin/main`, verify,
  PR, revue de code, CI verte, merge, reconstruction sur `simatis-mini` (AGENTS.md, « Livraison »).
- [ ] **Step 4 :** second cerveau : organigramme (« Cockpit : programme du jour », `à essayer`),
  feuille de route, structure, `log.md` ; commit et push du second cerveau.
- [ ] **Step 5 :** expliquer à Marc, pas à pas, comment essayer : régler l'objectif et les noms
  d'agenda, demander les taux à Claude, ouvrir le cockpit un jour Simatis puis un jour client.
