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
  panel: "12px"
  inset: "10px"
spacing:
  compact: "8px"
  related: "12px"
  row: "14px"
  group: "16px"
  panel: "20px"
  page: "32px"
components:
  button-primary:
    backgroundColor: "{colors.navy}"
  button-stop:
    backgroundColor: "{colors.danger}"
  button-open:
    textColor: "{colors.muted}"
    typography: "{typography.callout}"
  recorder-panel:
    backgroundColor: "{colors.papyrus}"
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
    backgroundColor: "{colors.surface}"
    padding: "{spacing.page}"
  empty-state:
    textColor: "{colors.muted}"
---

# Design System: Autis

Autis est un carnet vocal privé commun au Mac et au téléphone : enregistrer, relire, conserver, interroger son second cerveau à voix haute, et envoyer volontairement une note dans son Inbox. L’ergonomie reste calme, inspirée de Wispr Flow, avec la marque existante marine, menthe et papyrus.

## Cadre commun

L’application Mac conserve une navigation latérale étroite de 120 pt, une icône et un nom par rubrique : Enregistrements, Le scribe, Classeur, puis Réglages et le lien vers l’OS en bas. Ce sont les rubriques du carnet, que la page retire alors de sa colonne (`rubriques=appli`). Avec la colonne des dossiers, les menus occupent un peu plus d’un tiers de la largeur minimale ; le scribe n’a pas de colonne et prend toute la largeur. Le changement de fonction ne déplace pas cette navigation et ne recharge pas le carnet. Changer de fonction ne termine pas une capture. Pendant un enregistrement du carnet, la barre de menus et le bandeau du carnet permettent de revenir à l’enregistrement ; les démarrages de captures concurrentes restent bloqués.

Les visios s’enregistrent dans un bandeau d’une ligne, en haut d’Enregistrements : le rendez-vous en cours, ou celui qui commence dans les dix minutes, est déjà choisi, et un choix manuel l’emporte. Pendant la prise, le bandeau reste visible dans toutes les rubriques, avec le temps, Pause et Terminer ; deux niveaux montrent le micro et le son du Mac, et un micro sans aucun son pendant dix secondes déclenche un avertissement. « N visios en préparation » ouvre celles qui ne sont pas encore dans la liste ; si une transcription ou une relecture a échoué, le bouton dit « à vérifier ». Une fois relues, les visios se cherchent, se renomment et se rangent dans la liste du carnet, avec les autres enregistrements.

Le raccourci global ouvre la fenêtre et le scribe écoute ; un second appui envoie la question, ou coupe la réponse. Le micro ne sert qu’à une chose à la fois : une visio ou une session fait taire le scribe, qui reste disponible par écrit. Une fenêtre fermée ne laisse pas de micro ouvert.

Les Réglages du Mac sont l’unique entrée des réglages : « Scribe et relecture » ouvre le panneau du carnet, qui retire alors son propre bouton (`reglages=appli`).

Le carnet utilise la même interface web dans WKWebView et sur téléphone. Avec `cadre=mac`, il retire son bloc de marque pour éviter un second logo et affiche une colonne de dossiers de 240 px ; la liste des enregistrements occupe la zone principale et la note ouverte prend sa place. La fenêtre Mac accepte un minimum de 980 × 600 pt. L’en-tête de contenu mesure 60 pt ; les contenus natifs et l’éditeur partagent une largeur de lecture maximale de 680 pt et des marges de 32 pt (24 px sur petit écran).

« Enregistrer » est le seul geste vocal du carnet : en bas de la liste sur téléphone, sous le pouce ; en haut de la colonne sur Mac. Rien n’est à choisir avant de parler. Pendant une prise, le dock montre le temps cumulé, pauses comprises, et le niveau capté ; il prévient après six secondes sans aucun son. Partout, la liste et la note s’affichent successivement ; le retour nomme le dossier et retrouve la position et la recherche. Le dock occupe une ligne propre ; il ne recouvre ni texte, ni action, ni focus. Les contenus longs défilent au-dessus du dock.

## Couleurs et marque

- Marine `#0C376B` : action principale native et fond d’enregistrement.
- Menthe `#9FF7E8` : commande « Enregistrer » du web, avec texte encre ; accent lisible en sombre.
- Papyrus `#F7F5EF` : navigation globale et panneaux calmes.
- Blanc `#FFFFFF` : lecture et en-tête.
- Encre `#17324D`, secondaire `#526579`, contour `#D8E1E6`.
- Les variantes sombres du frontmatter sont communes aux surfaces natives et web.

La couleur accompagne toujours un libellé ou une forme. Le logo utilise le papyrus existant ; les pictogrammes de commande sont des traits SVG sur le web et des SF Symbols sur Mac. Les assets restent dans `Resources/Autis/` et `web/public/autis/`. Aucun chargement de police externe.

## Typographie et composants

Les polices système évitent un décalage entre le carnet et les écrans natifs. Les titres de page sont semibold, autour de 28 pt ; texte de lecture 16 pt, commandes et contexte 14 pt, métadonnées 12 pt. `AutisIdentite` porte les tailles natives communes ; les styles du carnet sont dans `web/src/autis/autis.css`.

Les boutons ont une hauteur minimale de 44 pt/px, un rayon de 8 pt/px et un retour de pression sans déplacement. `BoutonAutis` partage ces règles entre visios et réglages. Les panneaux ont un rayon de 12 pt et un contour fin ; les erreurs un rayon de 10 pt. Les sélecteurs, dialogues de confirmation, menus et interactions clavier restent natifs sur Mac.

Le carnet sépare les outils de texte (Copier, Partager, Archiver) de la destination « Second cerveau · Inbox · Envoi sur demande ». Une version déjà envoyée est signalée ; une correction affiche « À renvoyer » et propose une mise à jour. Aucun envoi ne découle d’une navigation, d’une sauvegarde ou d’une capture.

## Trier et renommer

Toucher la ligne, extrait compris, ouvre la note ; sa durée suit sa date. Une recherche porte sur tous les dossiers, l’annonce dans son titre et propose les archives à part. Chaque ligne porte Renommer, Ranger et « ⋯ » (Archiver, Supprimer). Le nom se modifie sur place : Entrée ou sortie enregistre, Échap annule. Ranger ouvre une fenêtre près de la commande, ou un panneau en bas sous 760 px, avec les dossiers récents, une recherche et la création. Un rangement ou un archivage s’annule depuis la barre placée au-dessus du dock ; la suppression garde sa confirmation. Le glisser-déposer vers la colonne reste un raccourci du Mac, jamais le seul moyen.

« Sélectionner » remplace les gestes de ligne par des cases à cocher et le dock par une barre Ranger / Archiver. « Trier à la suite » occupe la zone principale avec un enregistrement à la fois : nom, texte, dossiers, puis Archiver et Passer en bas, toujours à la même place. Choisir un dossier enregistre le nom, range et avance ; un échec n’avance pas.

## États et accessibilité

La sauvegarde indique l’emplacement réel : appareil, Mac mini, ou brouillon en conflit. Les états de transcription et d’envoi sont explicites, les erreurs préservent la saisie. Les archives sont consultables et restaurables. Les actions indisponibles restent désactivées et une configuration manquante est expliquée.

Les contrôles ont un nom accessible ; les icônes décoratives sont masquées. Le focus web reste visible et les zones défilantes réservent une marge au focus. Les boutons ne reposent pas sur le seul survol. Le thème sombre est vérifié séparément ; les mouvements sont neutralisés sous `prefers-reduced-motion`.

## Sources et continuité

Sources de vérité : `Sources/VisioMac/VueAppli.swift`, `BandeauVisio.swift`, `VueReglages.swift`, `IdentiteAutis.swift`, et le carnet `web/src/autis/`. Le sidecar historique de documentation représente l’ancienne présentation et ne remplace pas ces sources.

Le bundle `os.simatis.visio`, le schéma `visio-simatis://` et la signature locale existante sont conservés. Les règles de capture, la bibliothèque commune et les protections de l’envoi au second cerveau sont indépendantes de cette présentation.
