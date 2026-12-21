# Autis : trier et renommer simplement

Maquette : `maquettes/autis-tri-simple.html` (données fictives).

## Intention

Marc accumule des enregistrements et doit pouvoir les nommer et les ranger vite, sur Mac comme sur iPhone. Les fonctions existent depuis le 17 décembre, mais l'écran les rend pénibles.

Constats, avec douze enregistrements fictifs :

- Mac (1180 × 760) : deux enregistrements visibles sur douze, dans une colonne de 240 px ;
- téléphone (375 × 812) : la liste commence à 1187 px, sous les boutons et les dossiers ;
- plusieurs enregistrements du même jour portent le même nom, sans heure, ni extrait sur Mac ;
- renommer oblige à ouvrir, puis à passer par une fenêtre ;
- rien ne se fait à plusieurs, rien ne s'annule, rien n'enchaîne sur le suivant.

## Ce que Marc a validé

Renommer et ranger depuis la liste, dossiers repliables, annulation d'un rangement, sélection multiple, tri à la suite, titre modifiable directement dans la note. Sur iPhone : accueil compact, dossiers sur une ligne défilante, panneau de rangement en bas de l'écran. Marc utilise le carnet commun ajouté à l'écran d'accueil.

Le reste est proposé par l'agent, à confirmer à la relecture.

## Périmètre

Le carnet commun `web/src/autis/`, affiché par l'application Mac et par le téléphone.

Non-objectifs : projet iPhone natif, dictée, transcription, synthèse, envoi au second cerveau, noms proposés par l'IA, fusion ou suppression en lot.

À éviter : une liste plus chargée, un geste sans équivalent au clavier ou au toucher, un enregistrement perdu de vue après un rangement.

## Approches

1. **Liste dans la zone principale, note ouverte à sa place (retenue).** Même logique sur Mac et téléphone. On ne voit plus la liste et la note côte à côte.
2. Trois colonnes. La fenêtre Mac peut descendre à 980 pt, dont 208 pour la navigation : la note n'aurait plus la place.
3. Garder la liste dans la colonne de 240 px et y ajouter des boutons. Le manque de place, cause principale, resterait.

## L'écran

### Liste

    À trier (9)              [Trier à la suite] [Sélectionner]
    Rechercher…                                   Plus récents
    ----------------------------------------------------------
    Session · 21 déc. 10:42              Renommer  Ranger   ⋯
    On reprend la trame de la présentation, en trois…
    ----------------------------------------------------------

- **Mac** : la colonne de gauche garde Nouvelle note, Nouvelle session, « Tous », les dossiers et Archives. La liste occupe la zone principale et remplace « Une idée en tête ? », réservé à une bibliothèque vide. Le dock de dictée ne change pas.
- **Téléphone** : deux boutons d'enregistrement compacts côte à côte, puis les dossiers sur une ligne défilante, puis la liste. Le premier enregistrement est visible à l'ouverture.
- **Ligne** : nom, date et heure, premiers mots sur deux lignes au plus, état éventuel (transcription, à renvoyer). Un nom automatique (« Session du 21/12/2026 ») s'affiche « Session · 21 déc. 10:42 » ; le nom enregistré ne change pas.
- **Commandes** : icônes avec nom accessible, toujours visibles, 44 px au toucher. « ⋯ » contient Archiver ou Restaurer, et Supprimer…, qui garde sa confirmation.
- **Dossiers** : l'arbre, le renommage et la suppression d'un dossier vide restent. Le glisser-déposer reste sur Mac, de la liste vers la colonne.

### Renommer

Le nom devient un champ sur la ligne, texte sélectionné. Entrée ou sortie du champ enregistre, Échap annule. Un nom vide rétablit l'ancien. En cas d'échec, la saisie reste avec le message d'erreur.

### Ranger

Fenêtre près de la ligne sur Mac, panneau en bas sur téléphone :

- quatre dossiers récents, déduits des enregistrements modifiés le plus récemment ;
- recherche sans tenir compte des accents, avec le chemin complet ;
- À trier, et « Nouveau dossier », qui crée puis range en une fois.

Après le rangement : « Rangé dans Projets / Exemple · Annuler ». Le message reste jusqu'à sa fermeture ou l'action suivante. Annuler remet chaque enregistrement dans son dossier d'origine. L'archivage s'annule de la même façon. Le focus passe à la ligne suivante.

### Sélectionner

Cases à cocher, « Tout sélectionner » sur la vue affichée, puis Ranger, Archiver et Terminer. Les demandes partent une par une. Si certaines échouent, l'écran dit combien et les garde cochées.

### Trier à la suite

Proposé sur À trier dès qu'il contient un enregistrement. Un enregistrement à la fois : « 3 sur 9 », texte, écoute, champ du nom, dossiers. Choisir un dossier enregistre le nom, range et passe au suivant. Archiver, Passer, Annuler le dernier et Quitter restent disponibles. La file est fixée au départ, dans l'ordre de la liste. À la fin : le nombre rangé, archivé et passé.

### Note ouverte

Le titre porte un crayon et se modifie directement ; le bouton Renommer disparaît. « Déplacer vers » devient « Ranger », avec la même fenêtre. Fusionner et Supprimer passent dans « ⋯ ». Le retour retrouve la liste à la même position, avec les mêmes filtres.

## Règles

- Aucun changement du serveur ni des données : les routes de titre, dossier et archive suffisent. L'application Mac n'est pas à réinstaller.
- Hors ligne, ou pendant une capture, les commandes concernées sont désactivées et la raison est affichée.
- Un enregistrement en conflit ou pas encore sauvegardé ne se range pas, comme aujourd'hui.
- Renommer une note déjà envoyée l'affiche « À renvoyer », comme aujourd'hui. Aucun envoi automatique.
- Clavier complet, focus visible, annonces aux lecteurs d'écran, thèmes clair et sombre, mouvement réduit respecté.
- `apps/visio-mac/DESIGN.md` et `web/src/autis/PRODUCT.md` décrivent la nouvelle disposition.

## Livraison

1. Liste, renommage, rangement, annulation et note ouverte.
2. Sélection et tri à la suite.

## Critères de réussite

Mesurés avec les douze enregistrements fictifs du constat :

- Mac 1180 × 760 : au moins cinq enregistrements visibles sans défiler ;
- téléphone 375 × 812 : au moins deux visibles à l'ouverture ;
- renommer et ranger un enregistrement sans l'ouvrir ;
- tout se fait au clavier sur Mac et au toucher sur téléphone ;
- `npm run verify` vert, écrans contrôlés en clair et en sombre.

Essai réel par Marc : vider son dossier À trier, sur Mac puis sur iPhone.
