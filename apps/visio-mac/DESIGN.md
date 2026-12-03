---
name: Autis
description: "La mémoire de vos échanges — identité de l’application macOS."
colors:
  navy: "#0C376B"
  mint: "#9FF7E8"
  papyrus: "#F7F5EF"
  surface: "#FFFFFF"
  ink: "#17324D"
  muted: "#526579"
  line: "#D8E1E6"
  success: "#1B6B5E"
  danger: "#B42332"
  danger-bg: "#FFF0F1"
  night: "#101D2D"
  night-surface: "#192C42"
  night-text: "#E9F2FC"
  night-muted: "#ACC0D3"
  night-line: "#344B63"
  night-danger: "#FFB4B9"
  night-danger-bg: "#48222C"
typography:
  brand:
    fontFamily: "Manrope"
    fontWeight: 800
  title:
    fontFamily: "system-ui"
    fontWeight: 600
  body:
    fontFamily: "system-ui"
  callout:
    fontFamily: "system-ui"
  caption:
    fontFamily: "system-ui"
rounded:
  panel: "14px"
  inset: "10px"
spacing:
  compact: "8px"
  related: "12px"
  row: "14px"
  group: "16px"
  panel: "20px"
  page: "24px"
components:
  button-primary:
    backgroundColor: "{colors.navy}"
  button-stop:
    backgroundColor: "{colors.danger}"
  button-open:
    textColor: "{colors.surface}"
    typography: "{typography.callout}"
  recorder-panel:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.panel}"
    padding: "{spacing.panel}"
  detail-panel:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.inset}"
    padding: "{spacing.group}"
  error-banner:
    backgroundColor: "{colors.danger-bg}"
    textColor: "{colors.danger}"
    rounded: "{rounded.inset}"
    padding: "{spacing.row}"
  header:
    backgroundColor: "{colors.navy}"
    padding: "{spacing.page}"
  empty-state:
    textColor: "{colors.muted}"
---

# Design System: Autis

## Overview

**Creative North Star: "Le scribe moderne des échanges"**

Autis associe un papyrus au trait, un point menthe et le mot « autis » pour évoquer la mémoire des échanges. Le marine structure la marque ; les surfaces claires et les détails égyptiens originaux rendent l’ensemble calme, fiable et attentif. Le nom rédactionnel reste « Autis » et la signature est « La mémoire de vos échanges. ».

Ce document décrit la présentation réellement implémentée dans l’application macOS existante. Les surfaces natives utilisent les contrôles macOS SwiftUI/AppKit et les polices système. Les styles HTML du sidecar sont seulement une représentation du système pour le panneau de documentation, pas l’application. Le CSS du kit de marque propose une réutilisation web future ; il ne décrit pas une refonte de SIMATIS OS.

**Key Characteristics:**

- Papyrus au trait et point menthe ; mot-symbole vectorisé.
- En-tête marine, fond papyrus ou nuit et surfaces de lecture sobres.
- Commandes et comportements visuels macOS familiers.
- Nil décoratif en en-tête et lotus dans l’état vide.

Sources applicatives : `Sources/VisioMac/IdentiteAutis.swift`, `VueAppli.swift`, `BarreDeMenus.swift` et `Resources/Autis/`. Le frontmatter expose le sous-ensemble de tokens réellement employé ; les longueurs y sont encodées en px pour la portabilité du format, avec les mêmes valeurs numériques que les points SwiftUI. Les fontes système gardent leurs tailles sémantiques, sans taille CSS imposée. Le fichier `Resources/Autis/autis-tokens.json` contient aussi des propositions pour d’autres supports : leur présence ne prouve pas leur usage dans l’app.

## Colors

Le marine et la menthe portent l’identité ; les neutres réservent la place au contenu.

### Primary

- **Marine** (`navy`) : en-tête permanent, marque et teinte des actions en apparence claire.
- **Menthe** (`mint`) : point du logo, Nil à faible opacité et indicateur associé à la durée ; teinte des actions et signe positif en apparence sombre.

### Secondary

- **Vert lisible** (`success`) : état de résumé disponible et motifs papyrus/lotus en clair.
- **Danger** (`danger`, `night-danger`) : arrêt de l’enregistrement, suppression et message d’erreur. Le fond d’erreur utilise la paire `danger-bg` / `night-danger-bg`.

### Neutral

- **Papyrus / nuit** (`papyrus`, `night`) : fond principal de fenêtre selon l’apparence.
- **Surface / surface nuit** (`surface`, `night-surface`) : panneau d’enregistrement et zone de détail.
- **Encre / texte nuit** (`ink`, `night-text`) : texte courant.
- **Secondaire / secondaire nuit** (`muted`, `night-muted`) : contexte, date et aide.
- **Trait / trait nuit** (`line`, `night-line`) : contours et séparateurs fins.

Les variantes sombres remplacent leurs homologues claires via l’apparence macOS, sans sélecteur de thème ajouté. L’en-tête conserve le marine, le logo inverse et les textes blancs. Les rampes tonales du sidecar sont des interpolations OKLCH destinées au panneau de documentation, sans usage applicatif. Les teintes natives, le focus et les états désactivés sont composés par macOS ; le frontmatter ne prétend pas figer leur rendu final.

**The Meaning Before Color Rule.** Un état est nommé par du texte ou identifié par une forme ; la couleur seule ne porte pas le sens. Le point du logo reste un signe de marque.

## Typography

**Display Font:** Manrope (800), incorporée en tracés dans le mot-symbole ; aucune police chargée à l’exécution pour le logo.

**Body Font:** police système macOS, via les styles sémantiques SwiftUI.

**Character:** une marque géométrique et arrondie accompagnée d’une interface native lisible. Les tailles, métriques et interlignages des styles système ne sont pas remplacés par la rampe web du kit.

### Hierarchy

- **Marque** : asset de logo horizontal inverse dans l’en-tête (166 × 44 pt), nom accessible « Autis ».
- **Title** : `.title3` semibold pour les titres de section et le titre de l’enregistrement.
- **Body** : `.body` pour contenu, résumé et transcript ; medium pour l’annonce d’état vide, semibold pour les titres des éléments de liste.
- **Callout** : `.callout` pour contexte, signature, messages et commandes secondaires ; semibold pour les sous-titres de lecture.
- **Caption** : `.caption` pour dates, état de traitement et source audio.
- **Durées et compteurs** : `.callout.monospacedDigit()` ; durée semibold. Le transcript reste proportionnel et sélectionnable, avec supplément d’espacement de ligne (4 pt).

**The Brand Asset Rule.** Le mot-symbole utilise l’asset fourni ; Manrope vectorisée appartient à la marque, les polices système appartiennent à l’interface macOS.

## Layout

La fenêtre macOS est redimensionnable, initialement (620 × 760 pt) et au minimum (480 × 560 pt). Un en-tête fixe précède un défilement vertical. Le contenu centré est limité à (760 pt), avec marges (24 pt), grands espacements verticaux (24 pt), groupes (16 pt) et panneaux rembourrés (20 pt). Les espacements plus fins (8, 12 et 14 pt) rapprochent icônes, libellés et lignes de détail. Les quelques ajustements locaux plus fins restent locaux, sans élargir artificiellement l’échelle.

Les titres longs autorisent plusieurs lignes. Les commandes Voir/Masquer gardent leur largeur intrinsèque ; les commandes principales remplissent la largeur disponible. L’état vide est centré et respirant ; la liste garde des séparateurs horizontaux. Aucun breakpoint web n’est implémenté dans cette fenêtre. Les seuils du kit externe ne sont pas des contraintes natives.

## Elevation & Depth

La couche personnalisée ne définit aucune ombre. Le contraste entre fond et surface, le contour de panneau (1 pt) et les séparateurs (1 pt) donnent la profondeur. La fenêtre, les menus, les boutons et les dialogues héritent des effets natifs macOS. Aucun token d’ombre ou de mouvement décoratif ne découle du kit web : l’application n’ajoute pas d’animation décorative.

**The Quiet Surface Rule.** Les panneaux restent plats ; les fonds, contours et séparateurs structurent la lecture sans ombre décorative ajoutée.

## Shapes

Le papyrus au trait et son point menthe constituent le symbole de marque. Utiliser les SVG/PNG fournis dans `Resources/Autis/`, sans déformer le lettrage. Les panneaux ont des coins doux (14 pt), les détails et erreurs des coins plus serrés (10 pt). Les contrôles gardent la géométrie native ; le rayon de commande web du kit ne leur est pas appliqué.

Les dessins SwiftUI papyrus et lotus partent d’une grille (24 × 24), avec terminaisons et jonctions arrondies. Le papyrus du panneau occupe (32 × 32 pt), avec trait (1,7 pt) ; le lotus vide (46 × 46 pt), trait (1,5 pt). La frise Nil comprend deux lignes ondulées, une période (40 pt), un trait (1 pt) et une menthe à opacité (23 %) ; elle est rognée dans une bande d’en-tête (10 pt). Ce décor ne reçoit ni clic ni lecture accessible. Ces motifs sont des créations contemporaines de marque, sans prétention de traduction archéologique.

## Components

**The Native Controls Rule.** Les commandes, menus, sélecteurs, confirmations et indicateurs de progression conservent leur rendu et leur interaction macOS. Les valeurs CSS de représentation ne deviennent pas des mesures natives.

### Buttons

Les commandes principales utilisent `.borderedProminent` et `.controlSize(.large)`, avec largeur disponible et contenu de hauteur minimale (24 pt). La teinte Enregistrer est marine en clair et menthe en sombre ; Arrêter l’enregistrement emploie le danger adapté au thème. Pendant une opération, le contrôle se désactive et affiche un `ProgressView` si nécessaire. Survol, pression, focus et désactivation sont natifs, sans transition CSS imposée.

Ouvrir l’OS est `.bordered`, blanc sur marine, en callout medium. Voir/Masquer utilise la commande native régulière. Supprimer est une commande sans bordure avec SF Symbol de corbeille, teinte danger, aide et libellé accessible ; sa zone de contenu est au moins (24 × 24 pt). La confirmation de suppression reste native.

### Inputs / Fields

Le choix du rendez-vous est un `Picker` natif en taille large. Son menu, son clavier et son focus sont macOS. Aucun champ de saisie libre ni puce de filtre n’est ajouté ; le sidecar représente ce sélecteur par un élément HTML `select` uniquement pour la documentation.

### Cards / Containers

Le panneau d’enregistrement combine surface, contour fin, rayon panneau et padding panneau. Le détail de résumé/transcript utilise une surface avec rayon inset et padding group. Les enregistrements se lisent en lignes avec séparateurs, sans carte décorative pour chaque entrée. Les titres, dates, états et actions restent groupés.

### Navigation

La navigation existante passe par Ouvrir l’OS, le menu de barre macOS et le menu du Dock. Il n’y a ni barre latérale ni navigation mobile ajoutée. L’icône de repos est un papyrus monochrome template (19 × 19 pt), adapté par le système. Pendant l’enregistrement, le menu emploie le SF Symbol `record.circle.fill` en rouge système et la durée ; le badge du Dock affiche aussi la durée. Cette convention de signalement native ne modifie pas le point du logo.

### Signature : en-tête, lotus et messages

L’en-tête marine associe logo inverse, signature et double Nil discret. Une durée explicite accompagnée d’un point menthe apparaît pendant la capture. L’état vide associe lotus, annonce et explication. Une erreur associe SF Symbol d’avertissement, message sélectionnable et fond danger ; le chargement d’un détail utilise un indicateur de progression nommé.

La migration est visuelle : le bundle ID `os.simatis.visio`, le schéma `visio-simatis://` et l’identité historique de signature locale restent stables. Aucun nom technique de capture ou d’intégration n’est renommé pour suivre le nom commercial.

## Do's and Don'ts

### Do:

- **Do** utiliser les assets de marque fournis et préserver leurs proportions.
- **Do** conserver les libellés, raccourcis, commandes natives, confirmations et fonctions existants.
- **Do** adapter ensemble fond, surface, texte, bordure et couleurs sémantiques aux apparences claire et sombre.
- **Do** garder le résumé, le transcript et les messages d’erreur sélectionnables.
- **Do** masquer les décors aux lecteurs d’écran et conserver les libellés accessibles des commandes.

### Don't:

- **Don’t** substituer des symboles égyptiens aux SF Symbols des commandes usuelles.
- **Don’t** utiliser la menthe comme petit texte sur une surface blanche.
- **Don’t** traiter le point du logo comme un voyant d’enregistrement.
- **Don’t** placer un motif derrière un texte de lecture ni ajouter de texture ou d’ombre au logo.
- **Don’t** renommer le bundle, le schéma d’URL ou l’identité de signature locale pour appliquer cette identité visuelle.
- **Don’t** importer les polices, breakpoints, animations et mesures CSS proposés pour le web comme des règles déjà implémentées dans l’application native.
