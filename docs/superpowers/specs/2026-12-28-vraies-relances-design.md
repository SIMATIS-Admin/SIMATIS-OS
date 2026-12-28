# De vraies relances, par petits lots

Livraison 2 de la proposition Cockpit et routines acceptée par Marc le 28/12/2026. La livraison 1 (`2026-12-28-routines-fiables-design.md`) a rendu les routines fiables ; celle-ci leur donne un travail utile.

## Intention

Quand Marc ouvre une relance, il trouve un mail écrit pour cette personne, avec la raison de la relance et des créneaux encore libres. Il relit, corrige, envoie. Il n'a jamais une pile de trente mails devant lui.

## Ce qui ne va pas aujourd'hui

- La fenêtre de relance sait afficher un texte préparé, mais rien ne le prépare : elle propose à tout le monde le même texte.
- Les relances à froid ont déjà leur mail, rédigé par la campagne, mais la tâche ne le dit pas. Le mail attend dans Prospection et la tâche dans le Cockpit.
- La tâche « touche 2 » reste ouverte quand la campagne envoie la touche 2 : elle n'est reliée à rien.
- Claude rédige les relances à froid sans voir le premier mail, que l'OS possède pourtant. Il le signale sur chacun, donc chacun est « à vérifier ».
- Un mail relu trop tard propose des créneaux passés, et rien n'empêche de l'envoyer.
- La routine de relance refuse un second brouillon le même jour seulement : un mail non relu en reçoit un nouveau chaque matin.
- Un contact à ne pas relancer (il a répondu, refusé, donné une date) n'est signalé que dans le rapport de la routine, que personne ne lit.

## Approches

1. **Tout passer par les campagnes** : un lot de tâches devient chaque matin une campagne. La rédaction et la relecture existent. Mais la relecture se fait sur un autre écran que le Cockpit, un contact à ne pas relancer n'y a pas de place, et les mandats n'ont pas de campagnes.
2. **Tout passer par la routine de relance**, y compris le froid. Mais un contact de la base vivante n'est pas dans le CRM, et un mail envoyé hors campagne casserait le décompte des touches.
3. **Chacun son moteur, un seul endroit pour les trouver** (retenue) : la routine prépare les relances des contacts du CRM ; la campagne garde le froid ; le Cockpit montre les deux.

## Ce qui est construit

### A. Les créneaux d'un mail (commun)

- Un créneau est une ligne du mail qui ne contient que lui : « Mardi 24 novembre à 15:00 », « jeudi 12 novembre à 9h30 ». Une date citée dans une phrase n'en est pas un.
- L'année se déduit du jour de la semaine : la plus proche de la date de lecture où ce jour tombe à cette date.
- **Aucun mail ne part avec un créneau passé**, ni depuis la fenêtre de relance, ni depuis une campagne. Le refus nomme le créneau.
- Toutes les 30 minutes, l'OS remplace les créneaux passés des mails en attente par de nouveaux, pris dans l'agenda. Le reste du texte ne change pas. Sans agenda, le mail garde ses créneaux et le refus d'envoi le protège.
- La fenêtre de relance garde la liste à puces d'un mail (elle la perdait en passant par le texte simple).

### B. Les relances de campagne

- À la création d'un lot, chaque mail est relié à la tâche « Relance à froid, touche N » de la même personne. Finaliser le mail ferme la tâche.
- Les mails déjà rédigés sont reliés de la même façon au même passage. Un nom porté par deux tâches ou deux mails n'est pas relié : l'OS ne devine pas.
- Le contexte donné à Claude contient les mails déjà envoyés à ce contact par les campagnes de l'OS.
- **Une campagne se valide par petits lots** : les mails relus partent, ceux à vérifier restent. Cocher des mails ne valide que ceux-là. Avant, un seul mail à vérifier retenait tous les autres.
- Dans le Cockpit, ces tâches forment une carte « Relire N relances de campagne », qui ouvre la campagne. Une tâche dont le mail n'est pas rédigé reste dans la carte des mails à traiter.

### C. Le lot de la routine

- L'OS choisit le lot, pas Claude : tâches de mail échues ou du jour dont le titre dit « relance » ou « relancer », un seul mail par adresse. Une autre tâche de mail (« Envoyer le devis ») reste le travail de Marc : une relance écrite à sa place la fermerait.
- **Le nombre maximal est celui des mails en attente de relecture**, pas celui des mails du jour. Huit par défaut (réglage `aRelire`, qui remplace l'ancien `max` de vingt par jour). Si Marc ne relit pas, la routine n'en ajoute pas.
- Ordre : affaire avancée d'abord (au-delà des deux premières étapes), puis la tâche la plus ancienne.
- Sont laissés de côté : un mail déjà prêt, un contact sans adresse, un contact qui a un rendez-vous à venir, une tâche à heure fixée ce jour-là. Deux fiches de même adresse comptent pour une personne, pour ces règles aussi.
- Pour chaque personne, Claude rend l'une des deux réponses :
  - **un mail**, avec la raison de la relance en une phrase ;
  - **« ne pas relancer »**, avec la raison et une suite : reporter à une date, ou clore. Clore n'est pas proposé quand le CRM est en lecture seule : l'OS ne pourrait pas le faire.
- Ce sont des propositions : rien n'est envoyé, reporté ni clos sans Marc. Chacune porte les tâches qu'elle règle, et vaut aussi pour une tâche échue depuis pour la même personne. Une relance se relit toujours, même quand l'OS a le droit de déposer seul les brouillons.
- **Une réponse non relue se périme** : après quatorze jours, quand ses tâches sont faites, ou quand la date de report conseillée est arrivée. La personne revient alors dans un lot.
- Un mail ou une décision rattachés à une tâche ne créent pas d'entrée dans l'Inbox : la tâche les porte, et l'Inbox en serait remplie chaque matin.
- La routine reçoit la méthode de relance de Marc (skill et fiche du second cerveau) dans Mon activité seulement. Elle n'est pas écrite pour les mandats.
- Claude n'y dispose que des outils de la relance : ni fichiers, ni web, ni brouillon libre. Le texte d'un mail lu n'est jamais une consigne.

### D. Le Cockpit et la fenêtre de relance

- Une carte « Relire N relances » pour ce qui est prêt. Elle passe devant les relances non préparées.
- Quand la routine est active dans l'espace, les autres relances vont dans « Plus tard », avec le rythme : « Claude en prépare 8 à la fois ». Un bouton lance la routine. Elles ne prennent plus de temps dans la journée.
- Quand la routine est en pause, en échec, ou demandée à un Mac éteint ou à un Claude déconnecté, rien ne change par rapport à aujourd'hui.
- La fenêtre montre la raison de la relance et ce que Claude demande de vérifier. Le mail écrit pour une personne ne s'ouvre jamais chez une autre, même si Marc corrige ensuite le contact de la tâche. Il ne ferme que les tâches de cette personne qui sont encore à faire ; un conseil ne touche qu'à ses relances. Pour un « ne pas relancer », elle montre la raison et trois gestes : accepter la suite proposée, relancer quand même, passer.

## Ce qui ne change pas

- L'écran du Cockpit : c'est la livraison 3. L'envoi annulable en fait partie.
- Marc envoie chaque mail lui-même. La routine, en pause sur SIMATIS, est remise en marche à la mise en service, avec son accord du 28/12/2026.
- Aucune table ni colonne nouvelle.

## Limites acceptées

- Le rattachement d'une relance à froid à sa tâche se fait par le nom et le numéro de touche, comme la fermeture des suivis aujourd'hui.
- La routine tourne sur le Mac : fermé à 7 h, le lot est prêt à son réveil.
