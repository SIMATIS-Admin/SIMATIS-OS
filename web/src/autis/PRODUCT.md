# Autis web

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Utilisateur individuel sur iPhone et Mac, connecté à son réseau privé Tailscale.

## Product Purpose

Dicter, relire et conserver des notes, puis les envoyer volontairement dans l’Inbox du second cerveau. Interroger ce second cerveau à voix haute et entendre sa réponse.

## Operating Context

Bibliothèque commune à l’application Mac et au téléphone, avec les mêmes commandes de relecture et d’envoi au second cerveau. Hébergement sur le serveur Mac mini. Fonctionnement indépendant du MacBook. Application web installable depuis Safari ; un seul bouton « Enregistrer » pour une idée comme pour une longue réunion, avec maintien de l’écran allumé lorsque le système l’autorise.

## Capabilities and Constraints

Sauvegarde progressive sur l’appareil et le serveur, transcription locale sur le serveur, file persistante, pause et reprise, fusion réversible avec originaux conservés, renommage, suppression synchronisée, synthèse sur demande, ou automatique avec le titre si le réglage est allumé, prochaines actions transformées en tâches de l’OS une par une, note rattachée à une fiche de l’OS, export Markdown versionné et protection contre les doublons. L’utilisateur confirme la destination Inbox. Aucun envoi spontané. Le web ne fournit pas de clavier système iOS ni de garantie d’enregistrement écran verrouillé.

## Brand Commitments

Nom Autis, identité existante et ergonomie épurée inspirée de Wispr Flow, déjà choisies par l’utilisateur. Reprendre le système de `apps/visio-mac/DESIGN.md` ; adapter la composition au téléphone sans changer la marque.

## Evidence on Hand

Identité dans `apps/visio-mac/Resources/Autis/`. Toutes les notes de démonstration sont fictives. Les résultats d’essais réels sur iPhone restent à recueillir.

## Rubriques

- **Enregistrements**, l’arrivée : enregistrer, et retrouver tout ce qui a un son, visios comprises, quel que soit le dossier.
- **Le scribe** : une conversation mains libres avec le second cerveau, écrite et dite. Écoute et voix par Mistral, réponse par Claude, aucun son conservé. L’échange ne se garde que sur demande, comme une note ordinaire.
- **Classeur** : les dossiers, « À trier », le tri à la suite et les archives, pour les enregistrements comme pour les notes gardées du scribe.

Au téléphone, les rubriques sont en bas de l’écran et laissent la place à la note ouverte. Dans un navigateur sur Mac, elles sont en tête de la colonne des dossiers ; dans l’application Mac, sa navigation les porte.

## Interface commune

Navigation globale Mac fixe entre les trois rubriques et les réglages ; les visios s’enregistrent dans un bandeau au-dessus des enregistrements. La liste occupe la zone principale. Renommer, ranger et archiver se font depuis la liste, avec annulation du rangement et de l’archivage. L’éditeur partage ses commandes avec le téléphone. Le dock d’enregistrement réserve sa place dans la fenêtre. Une note ouverte se lit en pleine page : titre, synthèse, puis texte entier, sans cadre défilant ; ranger, copier et envoyer restent collés en haut pendant la lecture. L’état de la version envoyée s’affiche sous l’action d’envoi.

## Product Principles

- Trier sans ouvrir : nommer et ranger un enregistrement depuis la liste, un par un ou plusieurs d’un coup.
- Conserver les notes avant traitement.
- Rendre visible l’état réel de la sauvegarde et de l’envoi.
- Préserver les corrections de l’utilisateur.
- Envoyer au second cerveau uniquement sur action explicite.
