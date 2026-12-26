# Section « Messages » : Mails et Inbox — design

Charte actuelle, icônes du jeu existant, aucun emoji.

## Intention (Marc)

Quitter Google pour Infomaniak et traiter ses mails depuis l'OS, dans l'esprit de Gmail. Une nouvelle section réunit les mails et l'Inbox actuelle, sous deux onglets « type classeur » placés en haut : Mails d'un côté, Inbox de l'autre. L'Agenda suivra la même philosophie et prendra la place de l'actuel.

## Cap et découpage

Ce document détaille la livraison 1. Chacune des suivantes aura sa propre conception.

1. **Section Messages** : deux onglets, l'Inbox actuelle, les fils récents en lecture.
2. **Copie locale des mails** sur le serveur de l'OS, lecture complète et recherche.
3. **Traitement** : répondre, envoyer, archiver, pièces jointes, raccourcis clavier.
4. **Agenda** relié à Infomaniak : jour, semaine, mois, création au clic, déplacement au glisser. Remplace l'écran actuel et garde les tâches à côté. Déplacer ou annuler un rendez-vous avec invités demande confirmation.
5. **Liens** : fiche du contact à côté du mail, tâche, rendez-vous, mandat, réponse préparée par Claude.

Principe commun, proposé à Marc : Infomaniak reçoit et envoie ; l'OS garde une copie complète, sauvegardée. L'OS n'est pas un serveur de messagerie. Le connecteur Google reste, pour les instances qui l'utilisent.

## Constat

- L'Inbox n'a plus d'entrée de menu : elle s'ouvre en fenêtre depuis le Cockpit, et son compteur s'affiche sur le Cockpit.
- L'OS lit déjà les fils récents d'une boîte Gmail ou Infomaniak (dernier message, extrait, lien vers le webmail). Rien n'est copié en base.

## Approches

- **A (retenue par Marc) : deux onglets de classeur.** Toute la largeur pour lire ; une seule liste visible à la fois, compensée par le compteur de chaque onglet.
- **B : deux colonnes côte à côte.** Tout visible, mais listes étroites et lecture en fenêtre. Écartée par Marc.
- **C : une seule liste mêlant mails et Inbox.** Écartée : l'Inbox contient les décisions à prendre, les mails contiennent tout.

## Livraison 1

### Menu

- « Messages » (icône `inbox`) est épinglé en haut du menu, entre Cockpit et Agenda, dans toutes les instances.
- La pastille de l'Inbox quitte le Cockpit pour Messages.

### Onglets

- Deux onglets de classeur en haut de l'écran : **Mails** à gauche, **Inbox** à droite. L'onglet actif est relié à la page qu'il ouvre, sans trait entre les deux ; l'autre est en retrait.
- L'onglet Inbox porte son nombre d'entrées à traiter. En version essentielle, il garde son nom actuel, « À traiter ».
- L'écran s'ouvre sur le dernier onglet utilisé, Mails la première fois. Chaque onglet a son adresse, donc le bouton Retour du navigateur fonctionne.
- Au clavier : flèches gauche et droite, rôles `tablist`, `tab` et `tabpanel`. Sur téléphone, les deux onglets se partagent la largeur.

### Onglet Inbox

L'Inbox actuelle, inchangée : tri, paquets, sélection, filtre par mandat, ajout manuel. Le bouton d'ajout et le filtre s'affichent dans l'en-tête quand cet onglet est ouvert.

### Onglet Mails

- Les fils des 30 derniers jours, 100 au plus, du plus récent au plus ancien : correspondant, objet, extrait, date.
- Trois filtres : Tous, À répondre (le dernier message n'est pas de moi et n'est pas automatique), Automatiques.
- Un clic ouvre la conversation dans le webmail, dans un nouvel onglet du navigateur. La lecture dans l'OS arrive à la livraison 2.
- Lecture seule : rien n'est marqué comme lu, classé, ni copié en base.
- Un bouton Actualiser ; pas de relève automatique.
- États prévus : chargement, aucun mail, boîte non branchée (lien vers Paramètres > Connexions), boîte injoignable (message clair et Réessayer).
- Une instance de démonstration n'affiche que des mails fictifs.

### Cockpit

- Le signal « Inbox, N à traiter » reste et mène à l'onglet Inbox ; la fenêtre disparaît.
- Le bouton d'ajout du Cockpit mène à l'onglet Inbox, formulaire ouvert.
- Les anciens liens vers l'Inbox ouvrent cet onglet.

## Hors périmètre

Envoi, archivage, recherche, lecture complète, notifications, seconde boîte, changement de messagerie ou de domaine.

## Ce qui serait un échec

- Traiter deux fois le même sujet, une fois dans Mails, une fois dans Inbox.
- Perdre une fonction de l'Inbox en la déplaçant.
- Un écran plus lent que Gmail au point d'y retourner : l'Inbox s'affiche sans attendre la lecture des mails.

## Vérification

- Tests : onglets (clavier, adresse, mémoire), filtres, états d'erreur, isolation entre instances, compteur, anciens liens, ajout depuis le Cockpit.
- Contrôle dans le navigateur, ordinateur et téléphone, avec des données fictives.

## Laissé au constructeur

Noms des composants et des routes, style exact des onglets dans la charte, forme de l'API de lecture des fils.
