# Section « Messages » : Mails et Inbox — design

Charte actuelle, icônes du jeu existant, aucun emoji.

## Intention (Marc)

Quitter Google pour Infomaniak sans perdre sa façon de travailler : reproduire dans l'OS toute la philosophie de Gmail et de Google Agenda. Les mails se classent comme aujourd'hui dans Gmail et se traitent par conversation. Une nouvelle section réunit les mails et l'Inbox actuelle, sous deux onglets « type classeur » placés en haut : Mails d'un côté, Inbox de l'autre. L'Agenda suit la même philosophie et prend la place de l'actuel.

Pourquoi Infomaniak : des clients de Marc y sont déjà ou y passent. Même fournisseur, donc boîtes, agendas partagés et visios au même endroit, tout en gardant sa propre interface. L'OS vise donc Infomaniak d'abord ; Google n'est que le point de départ.

Usage constaté : quelques dizaines de libellés à plat (clients, fournisseurs, administration), une boîte de réception presque vide, moins de mille messages. Marc classe et archive.

## Cap et découpage

Ce document détaille la livraison 1. Chacune des suivantes aura sa propre conception.

1. **Lire** : section Messages, deux onglets, conversations, libellés, recherche. Lecture seule, sur une boîte Infomaniak où l'historique Gmail a été importé.
2. **Traiter** : toutes les actions de Gmail, listées plus bas.
3. **Basculer** la messagerie : reprise des libellés, changement de domaine, période de double fonctionnement.
4. **Agenda** : l'équivalent de Google Agenda, à la place de l'écran actuel.
5. **Relier** : fiche du contact à côté du mail, tâche, rendez-vous, mandat, réponse préparée par Claude.

Principe commun, proposé à Marc : Infomaniak reçoit, envoie et filtre le spam ; l'OS garde une copie complète, sauvegardée. L'OS n'est pas un serveur de messagerie. Le connecteur Google reste, pour les instances qui l'utilisent.

## La philosophie à reproduire

### Gmail

- **La conversation est l'unité.** Une ligne de liste = une conversation ; toute action porte sur elle entière. Un nouveau message la ramène dans la boîte de réception.
- **Des libellés, pas des dossiers.** Une conversation peut en porter plusieurs. La boîte de réception est un libellé comme un autre : archiver, c'est le retirer. Rien ne se perd, tout reste dans « Tous les messages ».
- **Chercher plutôt que ranger.** Recherche sur tout, avec les critères usuels : expéditeur, destinataire, objet, libellé, pièce jointe, dates, non lus.
- **Traiter vite.** Sélection multiple, raccourcis clavier, annulation après chaque action.
- Livraison 2 : répondre, répondre à tous, transférer, brouillon enregistré tout seul, signature, pièces jointes, annuler l'envoi, programmer l'envoi, mettre en attente, suivre, lu / non lu, spam, corbeille, libellés créés, renommés, colorés, et filtres qui classent à l'arrivée.

Non repris : les onglets automatiques (Promotions, Réseaux sociaux) et le marqueur « Important », calculés par Google. Le tri par Claude pourra en tenir lieu.

### Google Agenda

- Vues jour, semaine, mois et planning ; plusieurs agendas superposés, chacun sa couleur, affichés ou masqués.
- Clic sur un créneau pour créer, glisser pour déplacer, étirer pour changer la durée.
- Rendez-vous récurrents, invités et réponses, disponibilités, rappels, lieu, lien de visio, page de prise de rendez-vous.
- Les tâches de l'OS restent à côté, à glisser dans un créneau.
- Déplacer ou annuler un rendez-vous avec invités demande confirmation.
- Agendas partagés : modification à vérifier chez Infomaniak ; ceux restés chez Google peuvent n'être visibles qu'en lecture.

### Signatures

- Un seul registre pour tout l'OS : celui des campagnes de prospection (images nommées, une par défaut), généralisé aux mails.
- Par signature : nom, image PNG ou JPEG, boîte associée, largeur, lien ouvert au clic, texte de remplacement. Aperçu en situation.
- Choix par défaut distinct pour les nouveaux messages et pour les réponses ; changement possible message par message.
- La signature se place sous le texte, avant le message cité. Elle est visible pendant la rédaction, telle qu'elle partira.
- Rendu : image incorporée au message, largeur écrite en attribut (Outlook ignore `max-width`, seul réglage actuel des campagnes), image réduite à deux fois la largeur affichée, fond conservé en mode sombre.
- Ni image ni coordonnées réelles dans le dépôt : les signatures sont des données de l'instance.

### Agendas multiples

- **Mes agendas** : ceux de Marc chez son fournisseur.
- **Agendas reliés** : ceux d'autres personnes, avec leur accord. Droits affichés : libre ou occupé, lecture, modification. Par partage chez le même fournisseur, ou par lien d'abonnement, en lecture seule.
- **Agendas de l'OS** : créés dans l'OS et n'existant que là. Agenda libre, salle ou ressource (l'OS signale une double réservation), jours fériés calculés.
- Pour chacun : afficher, masquer, afficher seul, renommer, couleur, supprimer ou ne plus relier, avec annulation.
- Un agenda de l'OS n'est pas visible dans l'application calendrier du téléphone, ni par d'autres personnes. L'écran de création le dit.
- Un agenda en lecture seule ne se glisse pas et l'annonce à l'ouverture d'un rendez-vous.
- Les rendez-vous simultanés s'affichent côte à côte.

### Visio

Besoin : envoyer depuis l'agenda de l'OS une invitation avec un lien, que l'invité ouvre d'un clic ; prendre des notes pendant l'échange. Pas de serveur de visio à nous : kMeet (Infomaniak) remplace Google Meet.

- **Inviter** : « Nouvelle visio », ou la case « Ajouter une visio » d'un rendez-vous, ouvre une seule fenêtre. À gauche, les réglages ; à droite, le message tel que l'invité le recevra.
  - Client (cherché dans les fiches, il remplit prénom et adresse), thème, invités, date, début, durée. Le créneau signale un rendez-vous déjà posé.
  - Nom proposé par la règle déjà en service (`src/visio/nomenclature.ts`) : « V - Client x Hôte - Motif ». Modifiable ; une fois modifié à la main, il n'est plus recalculé.
  - Message prérédigé : « Bonjour Prénom, », « Comme convenu ensemble, voici ci-dessous le lien pour notre visio du … », le thème, « À bientôt, ». Modifiable ; changer le créneau, le client ou le thème ne remplace que ces éléments et garde les retouches.
  - Sous le message : bouton « Rejoindre la visio », lien en clair, mention d'un enregistrement possible, signature.
  - « Envoyer l'invitation » vaut confirmation, puisque le message complet est sous les yeux ; « Enregistrer sans envoyer » reste possible. L'invitation est un vrai événement d'agenda : l'invité peut l'accepter et le retrouver dans son propre agenda.
- **Visio immédiate** : crée la salle et copie le lien, sans invitation.
- **Rejoindre** : ouvre la salle, avec les notes à côté. L'enregistrement ne démarre pas seul.
- **Enregistrer avec Autis** : un bouton visible seulement dans l'OS, jamais dans la page de l'invité. Il lance Autis sur ce rendez-vous, par l'adresse déjà en service (`visio-simatis://enregistrer?rdv=`), avec durée, pause et arrêt. Quitter la visio arrête l'enregistrement. Texte en direct et compte rendu sont rattachés au rendez-vous. Autis doit être installé sur l'ordinateur utilisé ; l'enregistrement libre reste inchangé. Pause et arrêt depuis l'OS sont à ajouter : l'adresse actuelle ne sait que démarrer.
- **Salle** : l'API `POST /1/kmeet/rooms` la planifie dans l'agenda Infomaniak (salle d'attente, mot de passe). Une simple adresse `kmeet.infomaniak.com/<identifiant>` suffit sans API ; l'identifiant est alors long et aléatoire.
- **Lien reçu d'un tiers** (Meet, Teams, Zoom) : « Rejoindre » l'ouvre tel quel, avec les mêmes notes.
- **À essayer avant de construire** : affichage de kMeet dans l'OS (non documenté ; sinon, kMeet s'ouvre dans un onglet et les notes restent dans l'OS), capture du son par Autis, entrée d'un invité sans compte sur ordinateur et téléphone.

### Tout est relié au CRM

Exigence de Marc : mails, agenda et visio ne sont pas des outils à part. Tout échange avec une personne connue se retrouve dans sa fiche, celle de son entreprise et celle de l'affaire en cours, et inversement.

- **Rapprochement par adresse** : toutes les adresses d'un contact comptent (`contact_emails`). Le contact entraîne son entreprise. L'affaire se relie seule quand une seule est ouverte ; sinon l'OS la fait choisir.
- **Mail** : chaque conversation avec un contact connu apparaît dans l'historique des trois fiches, sans copie du contenu dans l'activité. Les mails internes, automatiques et les lettres d'information n'en créent pas.
- **Rendez-vous et visio** : le client choisi à la création est enregistré comme lien, pas seulement repris dans le titre. Les invités connus sont reliés aussi.
- **Transcription, notes et compte rendu** : portés par le rendez-vous, donc consultables depuis les trois fiches. Une seule activité par rendez-vous, mise à jour, jamais dupliquée.
- **Adresse inconnue** : rien n'est créé en silence. L'OS propose de créer le contact ou de rattacher l'adresse à une fiche ; les échanges passés avec cette adresse sont alors reliés.
- **Correction** : un lien se change ou se retire à la main, et le choix manuel n'est jamais écrasé.
- **Cloisonnement** : une boîte n'alimente que les fiches de son instance. Aucune activité n'est écrite dans un CRM externe sans le double verrou des écritures réelles.

État au 26 décembre 2026 : l'historique des mails se lit déjà dans les fiches (lecture directe, Gmail) ; les liens rendez-vous vers contact, entreprise et affaire existent, comme la transcription rattachée au rendez-vous. À corriger : `creerVisio` n'utilise l'entreprise choisie que pour le titre, sans créer le lien.

### Impact sur l'Inbox et ses routines

Principe : **Mails contient les échanges, Inbox contient les décisions.** Aujourd'hui la routine va chercher dehors (messagerie, agenda, Wispr Flow), à heure fixe et avec Claude. Quand la donnée est dans l'OS, le repérage devient une règle de l'OS, immédiate, sans IA et sans dépendre du poste. Claude garde ce qui demande de lire, juger ou rédiger.

| Aujourd'hui | Ensuite |
| --- | --- |
| Entrée « Répondre à… » par mail sans réponse | Plus d'entrée : repère « À répondre » dans Mails, avec la réponse préparée dans la conversation. Il part dès que Marc répond ou archive |
| Entrée par brouillon oublié | Plus d'entrée : repère dans Brouillons |
| Entrée « Rédiger le compte rendu » | Seulement pour un rendez-vous sans enregistrement ni compte rendu |
| Résumé de visio à enregistrer à la main | Compte rendu enregistré d'office dans le rendez-vous, marqué « Rédigé par Claude, non relu » |
| Rapprochement Wispr Flow | Seulement pour les réunions tenues hors de l'OS ; à retirer si Autis les couvre toutes |
| Rendez-vous confirmé dans un mail | Conservé : proposition affichée dans la conversation et dans l'Inbox |
| Notification LinkedIn | Déposée à l'arrivée du mail ; la lecture du texte complet dans Chrome reste |
| Devis, diagnostics, idées, second cerveau, messages partenaires | Inchangé |

**Compte rendu d'office (décidé par Marc le 26 décembre 2026)** : il s'enregistre sans validation et crée l'activité dans les fiches liées. La mention « Rédigé par Claude, non relu » reste jusqu'à ce que Marc le relise ou le corrige ; rien ne le lui réclame. Il n'écrase jamais un compte rendu déjà écrit à la main.

**Après une visio enregistrée**, au plus une entrée, « Suite de la visio », et seulement s'il y a quelque chose à décider : tâches annoncées, mail de suite, affaire à faire avancer. Elle réutilise le dossier existant (`dossier-rdv.ts`, `suite-rdv.ts`). Sans suite, aucune entrée. La note du second cerveau attend toujours l'accord de Marc.

Autres routines :

- **Nettoyage des tâches après relance** : n'a plus lieu d'être pour les relances envoyées depuis l'OS. L'envoi clôt la tâche et propose la suivante.
- **Relance quotidienne** : lit l'historique et les créneaux dans l'OS ; rédige toujours, sans rien envoyer.
- **Sur événement** : la séquence s'arrête à l'arrivée de la réponse, par une règle.
- **Base vivante** : rapprochement des réponses sur la copie locale ; leur classement par Claude reste.
- **Tri de l'Inbox** : conservé, sur beaucoup moins d'entrées.
- **Revue hebdomadaire, SalesNav, publications, entonnoir, questions partenaires** : inchangées.

Garde-fous :

- Une règle remplace une étape de la routine seulement dans les instances dont les mails sont copiés dans l'OS. Les autres gardent la routine actuelle.
- Bascule étape par étape, avec quelques jours de comparaison : la règle doit trouver au moins ce que trouvait la routine. Mêmes clés de sujet, donc pas de doublon.
- Les sujets déjà ouverts pour des mails restent jusqu'à leur traitement.
- Le Cockpit additionne les mails « À répondre » et les décisions de l'Inbox : rien ne disparaît de sa vue.
- Un enregistrement vide, trop court ou mal transcrit ne produit pas de compte rendu : l'entrée « Rédiger le compte rendu » revient.

## Libellés hors de Gmail

Infomaniak range par dossiers : à l'import, un libellé devient un dossier, et un message à plusieurs libellés est copié plusieurs fois. Les libellés vivent donc dans l'OS :

- l'OS les reprend directement de Gmail avant la bascule, avec leurs couleurs, y compris quand une conversation en porte plusieurs ;
- côté Infomaniak, une conversation archivée est rangée dans le dossier d'un seul de ses libellés, pour rester retrouvable depuis le téléphone ;
- un message déplacé depuis le téléphone met à jour l'OS.

Le détail de cette correspondance relève de la conception 2.

## Plusieurs boîtes

- Marc peut avoir une adresse chez un client en plus de la sienne. Chaque boîte est branchée sur l'instance concernée et y reste cloisonnée.
- Dans Mon activité, un sélecteur affiche sa boîte, celle d'un mandat, ou toutes, comme le filtre par mandat de l'Inbox. Chaque conversation indique alors sa boîte.
- Une réponse part toujours de la boîte qui a reçu le message.
- La copie locale d'une boîte fournie par un client demande l'accord de ce client. Sans accord, cette boîte n'est pas copiée.

La livraison 1 ne branche que la boîte de Marc, mais les données sont prévues pour plusieurs.

## Référence visuelle

Une maquette cliquable, gardée hors du dépôt, fixe les gestes et la disposition. Marc a validé la partie Mails le 26 décembre 2026.

## Constat

- L'Inbox n'a plus d'entrée de menu : elle s'ouvre en fenêtre depuis le Cockpit, et son compteur s'affiche sur le Cockpit.
- L'OS lit déjà les fils récents, sans rien copier. Trop lent et trop partiel pour des libellés, des conversations complètes et une recherche.
- L'autorisation Google actuelle permet de tout lire, libellés compris, mais ni d'archiver ni de classer. L'étendre demanderait une nouvelle validation de Google.
- Une boîte Infomaniak se lit déjà par l'OS, mais ni l'envoi, ni les dossiers, ni l'agenda ne sont pris en charge.

## Approches

Disposition :

- **A (retenue par Marc) : deux onglets de classeur.** Toute la largeur pour lire ; une seule liste visible à la fois, compensée par le compteur de l'onglet Inbox.
- **B : deux colonnes côte à côte.** Écartée par Marc.
- **C : une seule liste mêlant mails et Inbox.** Écartée : l'Inbox contient les décisions à prendre, les mails contiennent tout.

Source des mails :

- **A (proposée) : copie locale tenue à jour.** Affichage et recherche immédiats, libellés possibles, copie de sauvegarde. Il faut synchroniser.
- **B : lecture en direct à chaque écran.** Rien à stocker, mais lent, et dépendant du fournisseur pour les libellés.
- **C : intégrer un webmail libre existant.** Rapide à poser, mais étranger aux fiches, aux tâches et à la charte.

Fournisseur de départ :

- **A (proposée) : Infomaniak d'emblée.** Un seul moteur de synchronisation, qui servira aussi aux boîtes chez les clients. Il faut ouvrir le compte avant de commencer.
- **B : Gmail d'abord, Infomaniak ensuite.** Utilisable sans nouveau compte, mais deux moteurs à écrire, dont un jeté après la bascule.

## Livraison 1

### Menu et onglets

- « Messages » (icône `inbox`) est épinglé en haut du menu, entre Cockpit et Agenda. La pastille de l'Inbox quitte le Cockpit pour Messages.
- Deux onglets de classeur en haut de l'écran : **Mails** à gauche, **Inbox** à droite. L'onglet actif est relié à la page qu'il ouvre ; l'autre est en retrait.
- L'onglet Inbox porte son nombre d'entrées à traiter. En version essentielle, il garde son nom actuel, « À traiter ».
- L'écran s'ouvre sur le dernier onglet utilisé, Mails la première fois. Chaque onglet a son adresse : le bouton Retour fonctionne.
- Clavier : flèches gauche et droite, rôles `tablist`, `tab` et `tabpanel`.

### Onglet Inbox

L'Inbox actuelle, inchangée : tri, paquets, sélection, filtre par mandat, ajout manuel. Son écran ne change pas ; ce qui l'alimente s'allège ensuite, étape par étape (voir « Impact sur l'Inbox et ses routines »).

### Onglet Mails

- **Colonne de gauche** : Boîte de réception, Suivis, Envoyés, Brouillons, Tous les messages, Spam, Corbeille, puis les libellés de Marc par ordre alphabétique, avec leur couleur et leur nombre de conversations non lues.
- **Liste** : une ligne par conversation (participants, nombre de messages, objet, extrait, libellés, pièce jointe, date), non lues en gras, de la plus récente à la plus ancienne.
- **Conversation** : tous les messages dans l'ordre, les anciens repliés, le dernier ouvert, le texte cité masqué. Pièces jointes téléchargeables. Un bouton « Répondre dans le webmail » en attendant la livraison 2.
- **Recherche** en haut, sur tous les messages copiés, avec les critères cités plus haut.
- **Raccourcis** de Gmail pour naviguer : `j`, `k`, Entrée, `u`, `/`.
- Sur téléphone : liste, puis conversation en plein écran ; les libellés s'ouvrent dans un volet.
- Lecture seule : ouvrir une conversation dans l'OS ne la marque pas comme lue dans la boîte. L'écran le dit une fois, discrètement.

### Préalables

- Marc ouvre l'offre Infomaniak et crée son adresse. Le domaine n'est pas basculé : ses mails continuent d'arriver chez Google.
- L'historique est importé avec l'outil d'Infomaniak. L'OS lit une fois les libellés dans Gmail pour les rétablir à l'identique.
- Jusqu'à la bascule, l'onglet Mails montre donc l'état du dernier import, et le dit.

### Copie locale

- Première copie complète en tâche de fond, avec sa progression, puis mise à jour toutes les quelques minutes et sur demande (Actualiser).
- La copie suit la boîte : nouveaux messages, libellés modifiés, suppressions.
- Dans l'instance de Marc seulement ; les autres instances gardent la lecture en direct dans leurs fiches, et leur onglet Mails l'explique.
- Les mails sont cloisonnés par instance et compris dans la sauvegarde chiffrée. Ils n'apparaissent ni dans les journaux ni dans les exports. Une déconnexion propose d'effacer la copie.

### Affichage sûr

Un mail est un contenu non fiable : aucun script, isolement du reste de l'OS, images distantes bloquées jusqu'à « Afficher les images », adresse réelle des liens visible.

### Cockpit

- Le signal « Inbox, N à traiter » reste et mène à l'onglet Inbox ; la fenêtre disparaît. Le bouton d'ajout y mène aussi, formulaire ouvert.
- Les anciens liens vers l'Inbox ouvrent cet onglet.

### États prévus

Chargement, première copie en cours, libellé vide, recherche sans résultat, boîte non branchée (lien vers les Paramètres), boîte injoignable (la copie reste consultable, avec l'heure de la dernière mise à jour).

## Hors périmètre de la livraison 1

Toute écriture dans la boîte (répondre, classer, archiver), notifications, seconde boîte, changement de messagerie ou de domaine.

## Ce qui serait un échec

- Traiter deux fois le même sujet, une fois dans Mails, une fois dans Inbox.
- Perdre une fonction de l'Inbox ou un libellé en route.
- Un écran plus lent que Gmail au point d'y retourner.

## Vérification

- Tests : regroupement en conversations, libellés multiples, recherche, mise à jour et suppressions, isolation entre instances, neutralisation du HTML, onglets, anciens liens, ajout depuis le Cockpit.
- Contrôle dans le navigateur, ordinateur et téléphone, avec des données fictives.

## Laissé au constructeur

Noms des composants, des tables et des routes, style exact des onglets dans la charte, moteur de recherche (celui de la base existante de préférence), découpage en PR.
