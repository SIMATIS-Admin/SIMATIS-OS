# Autis, livraison 2 : l’application Mac

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** L’application Mac montre les trois rubriques du carnet, réunit les visios aux enregistrements et remplace la dictée par le scribe, raccourci compris.

**Architecture:** Le scribe existe déjà dans le carnet web, que l’application affiche dans une WKWebView. L’application garde la navigation et la capture des visios ; elle envoie des ordres au carnet (un évènement `autis-appli`) et le carnet lui rend son état (messages WebKit). Aucune écoute ni lecture du scribe n’est réécrite en Swift.

**Tech Stack:** Swift 6 (mode 5), SwiftUI, WebKit, Carbon (raccourci) ; React, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-28-autis-assistant-design.md`, sections « Trois rubriques », « Ne change pas » et « Application Mac ».

## Global Constraints

- « La navigation de l’application reprend les trois rubriques. « Dictée dans les apps » laisse la place au « scribe », et « Visio » rejoint « Enregistrements ». »
- « Le raccourci existant (⌃⌥ Espace, réglable) amène la fenêtre et commence l’écoute. »
- « L’assistant est indisponible pendant une visio ou une session : le micro est déjà pris. »
- « La barre flottante, l’insertion et la demande d’accès Accessibilité sont retirées. Les dictées encore en attente sur le Mac sont envoyées avant le retrait de leur file. »
- `src/dictee` et `web/src/dictee` ne changent pas.
- macOS 15 minimum, bundle `os.simatis.visio`, schéma `visio-simatis://` et certificat de signature inchangés.
- L’application 0.1.1 déjà installée doit continuer de fonctionner avec le nouveau carnet : tout ajout côté web dépend d’un paramètre d’adresse ou d’un message que l’ancienne version n’emploie pas.
- L’autorisation du micro par WebKit reste `.prompt` : aucun réglage de sécurité n’est assoupli.
- Textes en français, typographie du carnet (`’`, `«  »`).

## Review Focus

1. Raccourci pressé pendant que le Mac mini est injoignable : au retour de la connexion, le micro ne s’ouvre pas de lui-même (tâches 1 et 2, délai de 10 s).
2. Visio démarrée pendant que le scribe écoute ou parle : il se tait et rend le micro (tâche 1).
3. Raccourci pendant un enregistrement du carnet ou une visio : rien n’est coupé, l’écran explique (tâche 1).
4. Fenêtre fermée pendant l’écoute : le micro se referme (tâches 1 et 3).
5. Réglages du Mac ouverts pendant que le carnet change d’état : l’écran ne se referme pas seul (tâche 2).

---

### Task 1: Le carnet reçoit les ordres de l’application

**Files:**
- Create: `web/src/autis/appli.ts`
- Modify: `web/src/autis/Autis.tsx`, `web/src/autis/scribe/Scribe.tsx`, `web/src/autis/scribe/conversation.ts`, `web/src/autis/autis.css`
- Test: `web/src/autis/Autis.appli.test.tsx`, `web/src/autis/scribe/conversation.test.ts`

**Interfaces:**
- Consumes: `Rubrique`, `rubriqueDemandee` (`Rubriques.tsx`), `ConversationScribe`.
- Produces, pour la tâche 3 :
  - évènement `autis-appli`, `detail` : `{ordre:'rubrique', valeur:'enregistrements'|'scribe'|'classeur'}`, `{ordre:'parler'}`, `{ordre:'taire'}`, `{ordre:'visio', valeur:boolean}` ;
  - messages : `autisPret` (`true` au montage, une fois l’écoute des ordres en place), `autisRubrique` (`'reglages'` ou la rubrique), `autisScribe` (`true` hors repos) ; `autisCapture` et `autisDuree` inchangés ;
  - adresse `?cadre=mac&reglages=appli&rubriques=appli` : le carnet retire ses propres rubriques, et sa colonne dans « Le scribe ».
  - `ConversationScribe.geste(): void`.

- [ ] **Step 1: Tests de `geste()`** dans `conversation.test.ts`, avec les outils factices déjà présents : au repos, il ouvre l’écoute ; pendant `ecoute`, il envoie la question (`terminer` appelé) ; pendant `lecture`, il coupe la voix et rouvre l’écoute ; pendant `ouverture`, `transcription` et `reflexion`, il ne change rien.
- [ ] **Step 2: Les voir échouer** : `npx vitest run web/src/autis/scribe/conversation.test.ts` → « geste is not a function ».
- [ ] **Step 3: Écrire `geste()`**, puis relancer → vert.
- [ ] **Step 4: Tests de la liaison** dans `Autis.appli.test.tsx` (bibliothèque et serveur factices des tests voisins, `webkit.messageHandlers` simulé) :
  - `annonce qu’il est prêt, puis chaque changement de rubrique` : `autisPret(true)` ; `autisRubrique('enregistrements')`, puis `'scribe'` après l’ordre ; `'reglages'` après l’évènement `autis-reglages`.
  - `laisse la navigation à l’application` : avec `rubriques=appli`, aucune navigation « Rubriques », et pas de colonne dans le scribe ; sans ce paramètre, la navigation reste (version 0.1.1).
  - `ouvre le scribe et écoute au raccourci` : ordre `parler` → rubrique du scribe, `geste` appelé une fois quand le serveur est prêt.
  - `n’ouvre pas le micro pour une demande trop ancienne` : serveur prêt 11 s après l’ordre → aucun `geste`.
  - `n’interrompt pas un enregistrement` : ordre `parler` pendant une visio ou une prise → rubrique du scribe, explication affichée, aucun `geste`.
  - `se tait quand une visio commence` : `{ordre:'visio', valeur:true}` pendant l’écoute → `arreter`, « Parler » absent, « Enregistrer » désactivé ; une reprise depuis le dock affiche « Terminez la visio en cours pour enregistrer dans le carnet. »
  - `se tait quand la fenêtre se ferme` : ordre `taire` → `arreter`.
  - `ignore un ordre inconnu ou une rubrique inconnue`.
- [ ] **Step 5: Les voir échouer** : `npx vitest run web/src/autis/Autis.appli.test.tsx`.
- [ ] **Step 6: Écrire `appli.ts`** : `prevenirAppli(nom, valeur)`, `suivreAppli(recevoir: (ordre: OrdreAppli) => void): () => void` (valide le `detail`, rend la fonction d’arrêt), type `OrdreAppli`.
- [ ] **Step 7: Brancher `Autis.tsx`** : état `visio`, `demande: number | null` (date de l’ordre `parler`) passée à `Scribe`, qui la consomme dans un effet dès que le serveur est prêt ; `DEMANDE_VALABLE_MS = 10_000`. `microPris` compte aussi `visio`. Un ordre `rubrique` reçu pendant `preparation` ne change rien et renvoie la rubrique réelle.
- [ ] **Step 8: Tout le carnet** : `npx vitest run web/src/autis` → vert ; `npx tsc --noEmit -p web` et lint sans erreur.
- [ ] **Step 9: Commit** « Autis : le carnet suit l’application Mac ».

### Task 2: Noyau Swift de la navigation et des ordres

**Files:**
- Create: `apps/visio-mac/Sources/VisioCore/Carnet.swift`
- Test: `apps/visio-mac/Tests/VisioCoreTests/CarnetTests.swift`

**Interfaces:**
- Produces:
  - `public enum RubriqueAutis: String, CaseIterable, Sendable { case enregistrements, scribe, classeur }`
  - `public enum OrdreCarnet: Equatable, Sendable { case rubrique(RubriqueAutis), parler, taire, visio(Bool) }` avec `public var javascript: String`
  - `public struct NavigationAutis: Equatable, Sendable { public enum Lieu { case rubrique(RubriqueAutis), reglagesMac, reglagesCarnet } ; public private(set) var lieu ; public var carnetVisible: Bool ; public var rubrique: RubriqueAutis? ; public var dansLesReglages: Bool ; public mutating func aller(_:) ; public mutating func ouvrirReglagesMac() ; public mutating func ouvrirReglagesCarnet() ; public mutating func recu(_ valeur: String) }`
  - `public struct DemandeScribe: Sendable { public mutating func demander(_ maintenant: Date) ; public mutating func prendre(_ maintenant: Date) -> Bool }`, valable 10 s, une seule fois.

- [ ] **Step 1: Tests** : le JavaScript exact de chaque ordre (`window.dispatchEvent(new CustomEvent('autis-appli',{detail:{"ordre":"rubrique","valeur":"scribe"}}))`) ; `recu("classeur")` déplace depuis une rubrique, jamais depuis `reglagesMac` ; `recu("reglages")` puis `recu("scribe")` ouvre et referme les réglages du carnet ; une valeur inconnue ne change rien ; `DemandeScribe` : prise à 9 s vraie, à 11 s fausse, deuxième prise fausse.
- [ ] **Step 2: Les voir échouer** : `apps/visio-mac/test.sh --filter CarnetTests` → ne compile pas.
- [ ] **Step 3: Écrire `Carnet.swift`**, relancer → vert.
- [ ] **Step 4: Commit** « Autis Mac : navigation et ordres du carnet ».

### Task 3: Le scribe remplace la dictée

**Files:**
- Create: `Sources/VisioMac/PontCarnet.swift` (lien avec la WKWebView), `Sources/VisioMac/VueReglages.swift`
- Rename: `RaccourciDictee.swift` → `RaccourciScribe.swift`
- Delete: `Dictaphone.swift`, `BarreDictee.swift`, `CibleInsertion.swift`, `VueDictaphone.swift`, `VisioCore/CaptureDictee.swift`, `VisioCore/DicteeClient.swift`, `VisioCore/NotesAutis.swift` et leurs tests
- Modify: `Modele.swift`, `BarreDeMenus.swift`, `VueAppli.swift`, `VueBibliotheque.swift`, `PropositionReunion.swift`, `OsClientTests.swift`, `build.sh`

**Interfaces:**
- Consumes: tâche 1 (messages et ordres), tâche 2 (types).
- Produces: `Modele.navigation`, `Modele.scribeActif`, `Modele.aller(_ r: RubriqueAutis)`, `Modele.parlerAuScribe()`, `Modele.ouvrirReglagesCarnet()`, `Modele.pont: PontCarnet`.

- [ ] **Step 1: Vérifier la file** `~/Library/Application Support/Autis/notes-en-attente` : vide. Sinon, laisser l’application installée l’envoyer d’abord.
- [ ] **Step 2: `PontCarnet`** (`@MainActor`) : `weak var vue: WKWebView?`, `pret: Bool`, `envoyer(_:)`. À `autisPret`, il renvoie la rubrique et l’état de la visio, puis `parler` si une demande est encore valable. Une navigation ou un processus web arrêté remet `pret`, `captureCarnet` et `scribeActif` à faux ; un processus arrêté recharge la page.
- [ ] **Step 3: WKWebView** : `mediaTypesRequiringUserActionForPlayback = []` (le raccourci n’est pas un appui dans la page), messages `autisPret`, `autisRubrique`, `autisScribe`, adresse avec `rubriques=appli`.
- [ ] **Step 4: Raccourci et menus** : ⌃⌥ Espace montre la fenêtre et appelle `parlerAuScribe()` ; un second appui envoie la question. La fermeture de la fenêtre envoie `taire`. Barre de menus : « Enregistrements », « Parler au scribe » ; titre « Autis · Scribe » quand il est actif. Réunion jamais proposée pendant que le scribe est actif ; écran gardé allumé.
- [ ] **Step 5: Réglages** : raccourci, micro, « Relecture et scribe » (carnet). Plus d’Accessibilité.
- [ ] **Step 6: Retirer la dictée** ; `grep -rni "dict" apps/visio-mac/Sources` ne rend plus que la commande vocale d’arrêt, s’il en reste. Version 0.2.0 (3), texte d’autorisation du micro à jour.
- [ ] **Step 7:** `apps/visio-mac/test.sh` → vert ; `swift build -c release` sans avertissement nouveau.
- [ ] **Step 8: Commit** « Autis Mac : le scribe remplace la dictée ».

### Task 4: Les visios dans « Enregistrements »

**Files:**
- Create: `Sources/VisioMac/BandeauVisio.swift`
- Modify: `VueAppli.swift`, `Modele.swift`

- [ ] **Step 1: Bandeau** au-dessus du carnet, dans « Enregistrements », et partout tant qu’une visio s’enregistre. Au repos : rendez-vous (celui du moment déjà choisi) et « Enregistrer la visio ». Pendant : titre, durée, niveaux « Micro » et « Son du Mac », « Mettre en pause », « Arrêter ». Messages d’erreur et micro muet dessous.
- [ ] **Step 2: Visios en préparation** : « N en préparation » ouvre une fenêtre attachée avec la liste actuelle (texte, relecture, suppression). « Dernières visios » disparaît : la liste du carnet les contient déjà.
- [ ] **Step 3: Blocages** : « Enregistrer la visio » désactivé pendant une prise du carnet, avec l’explication ; `Modele` envoie `visio(enregistre || occupe)` à chaque changement.
- [ ] **Step 4:** tests et construction comme en tâche 3, puis essai dans l’application avec un faux serveur local (fictif) : trois rubriques, raccourci, réglages, visio simulée, clair et sombre, 980 × 600.
- [ ] **Step 5: Commit** « Autis Mac : les visios rejoignent les enregistrements ».

### Task 5: Documentation

**Files:** `apps/visio-mac/DESIGN.md`, `docs/EXPLOITATION.md`, `web/src/autis/PRODUCT.md` si concerné.

- [ ] Décrire la navigation à trois rubriques, le bandeau visio et le raccourci ; retirer la dictée dans les applications et l’Accessibilité.
- [ ] `npm run verify`, commit, relecture neuve, une passe de corrections, PR, CI verte, merge, déploiement du serveur, puis installation de l’application avec l’accord de Marc (elle tourne sur son Mac).
