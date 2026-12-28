# Messages, Agenda et Visio : conception

Réécrite d'un seul tenant le 27 décembre 2026, puis reprise le 28 pour l'Inbox : ses fonctions actuelles, tri et assistant compris, ont été inventoriées et son écran redessiné. Elle tient compte de plusieurs relectures indépendantes de la maquette et remplace les versions précédentes. Rien n'est encore codé.

## Intention

Marc quitte Google pour Infomaniak sans changer sa façon de travailler. Il retrouve dans l'OS toute la philosophie de Gmail et de Google Agenda, avec en plus ce que Google ne fait pas : tout échange est relié au client, à son entreprise et à l'affaire en cours.

Infomaniak, parce que des clients y sont déjà ou y passent : même fournisseur, donc agendas partagés et visios au même endroit.

Le partage des rôles : **les Mails contiennent les échanges, l'Inbox contient les décisions, l'Agenda contient le temps.**

### Ce qui serait un échec

- Traiter deux fois le même sujet, une fois dans Mails, une fois dans Inbox.
- Perdre en route un libellé, une fonction de l'Inbox ou une fonction de l'Agenda actuel.
- Un écran plus lent que Gmail, au point d'y retourner.
- Un mail parti sans que Marc l'ait voulu.

## Décisions de Marc

| Sujet | Décision |
| --- | --- |
| Disposition | Une section « Messages », deux onglets de classeur en haut : Mails, puis Inbox |
| Mails | Conversations, libellés, archivage et recherche comme dans Gmail |
| Agenda | Philosophie de Google Agenda, à la place de l'écran actuel |
| Fournisseur | Infomaniak pour les mails, l'agenda et les visios de Marc ; sa seconde boîte, peu utilisée, reste chez Google et hors de ce chantier |
| Signatures | Images PNG, gérées dans l'OS, visibles en bas de chaque message |
| Agendas | Reliés (associé, équipe) ou propres à l'OS (jours fériés, salle) |
| Visio | Invitation simple depuis l'agenda, pas de serveur de visio à nous |
| Enregistrement | Bouton Autis visible chez Marc seulement ; l'enregistrement libre reste |
| Compte rendu | Enregistré d'office, marqué « Rédigé par Claude, non relu » |
| Lien au CRM | Mails, rendez-vous et transcriptions reliés au contact, à l'entreprise et à l'affaire |

Le reste de ce document est proposé et attend son accord.

## Principes d'interface

1. **Une seule recherche.** Celle de la barre du haut couvre les mails, les personnes et les affaires. Dans Messages, les mails viennent d'abord. Pas de seconde barre dans l'écran.
2. **Ce qui attend une réponse passe devant.** La boîte de réception a deux parties : « À répondre », puis « Le reste ».
3. **La fiche client à côté du mail.** Affaire, prochain rendez-vous, tâches, dernier échange, sans changer d'écran.
4. **Rien ne part sans un clic de Marc.** Claude propose, toujours signalé par la même marque.
5. **Tout s'annule.** Archiver, déplacer, supprimer, envoyer : un message posé dans le bas du menu, où il ne couvre rien, propose d'annuler pendant 10 secondes. Il reste tant que la souris ou le curseur est dessus. Sur téléphone, il s'affiche en haut.
6. **Le message dit exactement ce qui a été fait** : « Tâche créée pour jeudi, affaire passée en Négociation », pas « C'est fait ».
7. **Rien d'écrit ne se perd.** Réponse, compte rendu, notes de visio ou invitation commencés sont gardés, visibles et repris là où ils en étaient.
8. **Un geste principal par écran.** Un seul bouton plein ; le reste est discret ou rangé dans un menu.
9. **La charte de l'OS, sans variante.** Couleurs, boutons, menu, console et icônes existants. Aucun emoji.
10. **Des phrases, pas des codes.** Dans une case d'agenda, « V - Client x Hôte - Motif » s'affiche « Client », puis l'heure et le motif. Le nom complet reste dans la fiche et chez l'invité.
11. **Une couleur, un client.** La couleur d'un client est la même dans ses mails et dans l'agenda. Les autres libellés sont gris tant que Marc ne choisit pas une couleur ; les agendas ont leurs propres teintes.

## Référence visuelle

Une maquette cliquable, gardée hors du dépôt, fixe la disposition, les gestes et les textes. En cas d'écart avec ce document, demander à Marc. Elle couvre l'ordinateur, le téléphone et les états rares (chargement, première copie, panne, vide).

## Mails

### Philosophie reprise de Gmail

- La **conversation** est l'unité : une ligne, et toute action porte sur elle entière. Un nouveau message la ramène dans la boîte.
- Des **libellés**, pas des dossiers : plusieurs par conversation. Archiver, c'est sortir de la boîte ; rien ne se perd.
- **Traiter vite** : sélection multiple, actions au survol, raccourcis de Gmail (`j`, `k`, `e`, `r`, `c`, `s`, `x`, `u`, `/`), annulation.
- Attendus aussi : répondre à tous, transférer, brouillon enregistré tout seul, envoi programmé, spam, corbeille, libellés créés, renommés et colorés, filtres qui classent à l'arrivée.
- Non repris : onglets automatiques et marqueur « Important », calculés par Google.

### Écran

- **Colonne de gauche** : Nouveau mail, Boîte de réception, Suivis, En attente, Envoyés, Brouillons, puis « Plus de dossiers ». Un chiffre foncé compte les non lus, un chiffre gris le total. Les libellés sont en deux groupes : Clients, reliés à une entreprise de la base, et les autres. En bas, les boîtes affichées et les signatures.
- **Liste** : expéditeur, objet, extrait, libellés, pièce jointe, date. L'objet commence toujours au même endroit. « Réponse prête » signale une proposition de Claude.
- **Conversation** : messages anciens repliés, dernier ouvert, texte cité masqué. La réponse s'écrit dessous, sans fenêtre : à l'expéditeur ou à tous, avec une mise en forme réduite.
- **Fiche client**, ouverte d'office quand la place le permet, repliable. Fermée, son bouton signale une tâche en retard. Ses tâches sont celles de l'Agenda, avec leur créneau. Adresse inconnue : « Créer le contact » ou « Relier à une fiche existante ».
- **Nouveau mail** : fenêtre en bas à droite, qui laisse la boîte visible. Copie et copie cachée à la demande. La boîte d'envoi choisit sa signature ; si l'une ne correspond pas à l'autre, l'OS le signale. Fermer garde le brouillon.
- Avant l'envoi, l'OS signale un objet vide ou une pièce jointe annoncée et absente ; un second clic envoie quand même. Un transfert sans destinataire ne part pas.
- **Mettre en attente** : la conversation revient à la date choisie, ou seulement si personne n'a répondu au bout de trois jours.
- **Rendez-vous repéré** dans un mail (« jeudi à 10 h me convient ») : l'OS vérifie le créneau et propose de créer la visio. L'invitation part dans la même conversation et sert de réponse : la conversation dit si le lien a été envoyé et sort de « À répondre ».

« À répondre » est une règle, sans IA : le dernier message vient de l'extérieur, d'une personne et non d'un automate. La conversation en sort quand Marc répond, archive, ou indique qu'il n'y a pas de réponse à faire.

### Signatures

Un seul registre pour tout l'OS, celui des campagnes de prospection, étendu aux mails. Par signature : nom, image PNG ou JPEG, boîte, largeur, lien au clic, texte de remplacement. Choix distinct pour les nouveaux messages et les réponses, modifiable à chaque mail.

Rendu : image incorporée au message, largeur écrite en attribut (Outlook ignore `max-width`), image réduite à deux fois la largeur affichée. Les images réelles sont des données de l'instance, jamais du dépôt.

### Plusieurs boîtes

Marc peut avoir plusieurs adresses. Chaque boîte appartient à une instance et y reste cloisonnée. Dans son espace, il affiche une boîte ou toutes. Une réponse part toujours de la boîte qui a reçu le message. Sa seconde boîte reste à part : elle garde son fonctionnement actuel, une lecture seule dans l'historique des fiches, et n'entre pas dans la section Messages pour l'instant. Le montage doit seulement ne pas l'interdire plus tard. Copier la boîte fournie par un client demande l'accord de ce client.

### Libellés hors de Gmail

Infomaniak range par dossiers : un message à plusieurs libellés y serait copié plusieurs fois. Les libellés vivent donc dans l'OS, repris de Gmail avec leurs couleurs avant la bascule. Côté Infomaniak, une conversation archivée est rangée dans le dossier d'un seul libellé, pour rester lisible depuis le téléphone. Un déplacement fait depuis le téléphone met à jour l'OS.

### Affichage sûr

Un mail est un contenu non fiable : aucun script, isolement du reste de l'OS, images distantes bloquées jusqu'à accord, adresse réelle des liens visible.

## Inbox

### Sa place

**Ce qui se règle en répondant à un mail reçu reste dans Mails. L'Inbox reçoit tout le reste** : suites de visio, comptes rendus à écrire, relances et premiers mails préparés, propositions et rapports à produire, messages LinkedIn, questions d'un partenaire, idées. Un sujet n'existe qu'à un endroit : un rendez-vous repéré dans un mail se règle dans la conversation.

### Un seul squelette pour les deux intercalaires

Même colonne à gauche, même liste, même lecture, même fiche client, mêmes mots et mêmes touches. Seuls changent le contenu et les deux ajouts propres à l'Inbox : ce que Claude propose, et la demande à Claude.

- **Un client choisi dans un intercalaire le reste dans l'autre.** Une ligne fait le pont : « 2 conversations avec ce client dans vos mails », « 2 décisions à prendre pour ce client dans l'Inbox ». Choisir une vue sans client libère l'autre intercalaire.
- **Colonne** : Ajouter une entrée ; À décider, Suivis, En attente, Traitées, Faites par Claude ; les clients ; les natures ; en bas, le rangement par Claude, avec ses heures et « Ranger maintenant ».
- **Une seule ligne de fraîcheur** à droite des intercalaires, avec le détail par source (mails, site et partenaires, LinkedIn, tri) et les lancements à la main. Elle remplace les trois boutons actuels.

### Liste

- **Rangée par échéance** : En retard, Aujourd'hui, Cette semaine, Plus tard, Sans date. Dans un groupe, ce que Claude a déjà préparé passe devant. L'ordre d'arrivée reste possible. La priorité de 1 à 5 disparaît : presque toutes les entrées portent la même. Une étoile, comme dans les mails, suffit à suivre.
- Une ligne sur deux niveaux : qui et quelle entreprise ; le sujet et la raison ; à droite, **la décision attendue** (« Relire et envoyer », « Choisir les suites », « À écrire »), et la date promise. Elle est en brun quand Claude a préparé le travail, en gris quand tout reste à faire. Une date que le titre du groupe donne déjà n'est pas répétée. Une entrée jamais ouverte est en gras.
- **Quand quelqu'un attend une réponse** (test rempli, message LinkedIn, question d'un partenaire), l'échéance est posée d'office au lendemain ouvré, et se modifie. Sans cela, ces entrées tomberaient dans « Sans date », tout en bas.
- **Un seul compteur**, le même sur le menu, l'intercalaire et « À décider » : tout ce qui n'est pas en attente, y compris ce que Claude propose de ranger.
- Au survol d'une ligne, sur une sélection ou en haut d'une entrée, les mêmes gestes dans le même ordre : sans suite, en attente, tâche. Les icônes ne cachent ni la décision ni la date. Fermer un menu en cliquant à côté ne décide de rien.
- Au doigt : glisser vers la droite classe sans suite, vers la gauche fait revenir demain, comme dans les Mails.
- Au clavier, une touche n'agit que sur la ligne désignée. Z annule la dernière action.

### Ce que Claude propose a une seule forme

Un bandeau en tête de liste : « Claude propose d'en ranger 6 : 3 tâches à créer, 2 à classer sans suite, 1 doublon à retirer ». Il remplace les cinq paquets actuels.

- « Voir les 6 » déplie les lignes, cochées d'avance, puis « Valider les 6 » les applique : jamais d'un clic à l'aveugle. Chaque décision se change sur place, et le bouton dit combien partent.
- **Au-delà de huit lignes** (retour de congés), elles se rangent par sorte de décision, chacune validée à part.
- Une ligne décochée reste à Marc : elle rejoint la liste et n'est plus reproposée.
- Une entrée est dans le bandeau ou dans la liste, jamais dans les deux.

### Demander à Claude

- Une ligne fixe, écrite ou dictée : au pied de la liste, elle porte sur la liste ou la sélection ; dans une entrée, juste au-dessus du bouton principal, elle porte sur cette entrée. Au téléphone, elle se replie derrière une icône.
- La réponse s'affiche au-dessus de la demande : des changements à valider ou à écarter, un ordre conseillé avec « Commencer », ou un résumé. Rien ne s'applique sans clic, et Claude n'envoie jamais.
- Une demande incomprise reste écrite, pour être corrigée.
- Pendant qu'il réécrit un texte, l'envoi est fermé, mais on peut passer à une autre entrée. « Revenir au texte d'avant » reste proposé.

### Entrée ouverte

En haut, les gestes communs. En bas, un pied fixe : la demande à Claude, **un seul bouton plein**, adapté à la nature de l'entrée, et le nom de la suivante. Après une décision, la suivante s'ouvre ; hors revue, la dernière ramène à la liste. La fiche client garde sa place d'une entrée à l'autre, même sans client. Le second clic d'un double-clic ne touche pas l'entrée suivante.

| Nature | Ce que montre l'entrée | Bouton principal |
| --- | --- | --- |
| Suite de visio | Résumé, compte rendu, actions cochées avec la phrase entendue, modifiables | Valider ces choix |
| Mail à envoyer | Mail complet avec objet et signature, dernier échange, réponses au test | Envoyer, tout de suite ou plus tard |
| Message LinkedIn | Message reçu, réponse préparée | Copier et ouvrir LinkedIn, puis « L'avez-vous envoyée ? » |
| Question d'un partenaire | Question, réponse préparée | Envoyer la réponse |
| Compte rendu à écrire | Notes prises pendant la visio, texte ou dictée | Mettre au propre, relire, puis ranger |
| Enregistrement libre | Écoute, passages utiles, contacts probables avec la raison | Ranger chez ce client |
| Proposition, rapport | Pièces sur lesquelles Claude s'appuiera | Faire préparer par Claude |
| Idée | Note | Garder au second cerveau |

- **Passer en revue** enchaîne les entrées de la vue, avec un avancement (« 3 faites, 8 restantes ») et « Passer cette entrée ». Au bout, un écran dit ce qui a été décidé, ce qui a été passé, et ce qui reviendra.
- **Corriger** : titre, nature et client se corrigent au même endroit, pour toute entrée ; l'échéance se change sur l'entrée même.
- **Mettre en attente n'est pas changer l'échéance.** L'entrée quitte la liste et revient cet après-midi, demain, lundi ou à une date choisie : le même menu que dans les Mails. L'OS prévient, avant et après, si ce retour tombe après la date promise.
- **LinkedIn** : l'OS ne voit pas ce qui part de là. La question « L'avez-vous envoyée ? » attend donc sur l'entrée, même si Marc la quitte.
- **Compte rendu en deux temps** : Claude met les notes au propre et propose des suites ; rien n'est rangé avant relecture, et les notes d'origine se reprennent. « Ranger tel quel » reste possible.
- **Faire préparer** met l'entrée en attente ; elle revient quand le document est prêt à relire.
- **Mail envoyé depuis l'Inbox** : il apparaît dans Envoyés et dans l'historique des fiches, comme un autre.
- Les notes de visio ne partent jamais chez le client. Le compte rendu s'ouvre sans quitter l'Inbox, et les cases cochées sont gardées.
- **Traitées** garde ce que Marc a décidé, par jour et par rangement ; **Faites par Claude**, ce qui l'a été sans lui. Une ligne s'ouvre sur place et se remet à décider ; un rangement entier aussi. La tâche créée disparaît alors. Un mail parti se relit, il ne se reprend pas.

### Ajouter

Une seule zone : écrire, dicter ou coller un échange. Claude trouve le client, la date et la nature, et dit ce qu'il a trouvé. L'entrée s'ouvre ensuite, prête à corriger. Depuis la vue d'un client, il est repris. « Ajouter tel quel » garde le texte sans passer par Claude.

### Quand Claude ne répond pas

Claude passe par le poste de Marc. Poste éteint, l'OS le dit : les entrées continuent d'arriver, ce qui est déjà préparé reste valable ; la demande et « Faire préparer » sont fermées, tout le reste se décide. Rien n'attend en silence.

### Ce qui existe déjà et se garde

Tri, acquittement par lot, assistant, sélection multiple, dossier de rendez-vous, réponses de campagne et de partenaire, transfert vers un autre espace, niveaux d'autonomie : les services restent, l'écran change. L'Inbox affiche les espaces de Marc ensemble ; le filtre par client remplace le filtre par mandat.

### Ce qui l'alimente

Quand la donnée est dans l'OS, le repérage devient une règle immédiate, sans IA et sans dépendre du poste. Claude garde ce qui demande de lire, juger ou rédiger.

| Aujourd'hui | Ensuite |
| --- | --- |
| « Répondre à… » par mail sans réponse | Plus d'entrée : « À répondre » dans Mails, réponse préparée dans la conversation |
| Brouillon oublié | Plus d'entrée : repère dans Brouillons |
| « Rédiger le compte rendu » | Seulement pour un rendez-vous sans enregistrement |
| Résumé de visio à enregistrer | Compte rendu rangé d'office |
| Rapprochement Wispr Flow | Seulement pour les réunions tenues hors de l'OS |
| Rendez-vous confirmé dans un mail | Dans la conversation seulement, avec « Visio à créer » |
| Notification LinkedIn | Déposée à l'arrivée du mail ; lecture du texte complet inchangée |
| Devis, diagnostics, idées, second cerveau, partenaires | Inchangé |

**Suite de la visio** : au plus une entrée par visio, et seulement s'il y a quelque chose à décider. Une tâche déjà connue est avancée, jamais recréée ; terminée, elle n'est plus proposée. Elle réutilise `dossier-rdv.ts` et `suite-rdv.ts`. La note du second cerveau attend toujours son accord.

Autres routines :

- **Nettoyage des tâches** : sans objet pour les relances envoyées depuis l'OS, l'envoi clôt la tâche et propose la suivante.
- **Relance quotidienne** : lit l'historique et les créneaux dans l'OS ; rédige toujours, sans rien envoyer.
- **Sur événement** : la séquence s'arrête par une règle à l'arrivée de la réponse.
- **Les autres** : inchangées.

Garde-fous :

- Une règle ne remplace une étape de routine que dans les instances dont les mails sont copiés dans l'OS.
- Quelques jours de comparaison avant chaque bascule : la règle doit trouver au moins ce que trouvait la routine. Mêmes clés de sujet, donc pas de doublon.
- Le Cockpit additionne les mails « À répondre » et les décisions : rien ne disparaît de sa vue.

## Agenda

### Écran

- Vues jour, semaine et mois. Créer d'un clic ou en traçant dans la grille, déplacer, étirer. Les mêmes choix existent dans une fenêtre, pour le clavier et le téléphone.
- **Semaine** : les rendez-vous de Marc au premier plan, ceux des autres en rubans étroits à droite du jour. Un ruban ne prend de la place qu'à ses heures, pour garder les noms de clients lisibles. En vue **jour**, une colonne par agenda.
- Un week-end vide prend moins de place.
- **Créneau réservé** (production, prospection) : hachuré, sous les rendez-vous. Il ne bloque pas une invitation mais se voit.
- **Invitation sans réponse** : contour pointillé.
- **Prochaine visio** : un bandeau rappelle dans combien de temps, avec « Rejoindre ».
- **Tâches à placer** : repliables à droite, à glisser dans la grille, où le créneau visé se dessine, ou à placer d'un clic au premier créneau libre, dont l'heure est écrite sur le bouton. Quand la place manque, la colonne des agendas se replie.
- **Déplacer ou supprimer** un rendez-vous avec invités demande s'il faut les prévenir. Le mail parle alors du changement seul, avec l'ancien et le nouvel horaire. La question se pose à l'écart du rendez-vous, déjà dessiné à son nouvel horaire ; pour une durée, elle donne la nouvelle heure de fin. Sans changement d'horaire, aucun mail n'est proposé. Un chevauchement se dit avant de valider.
- Repris de l'écran actuel : filtre par instance, tri des événements douteux, retards.
- **Répétition** (chaque semaine, tous les quinze jours, chaque mois) et **toute la journée**.
- Repris de Google Agenda, à détailler dans le plan de cette livraison : rappels, modification d'une seule occurrence ou de toute la série, réponses des invités, page de prise de rendez-vous.

### Trois sortes d'agendas

- **Mes agendas** : ceux de Marc chez son fournisseur.
- **Agendas reliés** : ceux d'autres personnes, avec leur accord. Lecture ou modification. Par partage, ou par lien d'abonnement en lecture seule. Tant que la personne n'a pas accepté, l'agenda est marqué « en attente ».
- **Agendas de l'OS** : agenda simple, salle à réserver (une double réservation est signalée), jours fériés calculés. Ils n'existent que dans l'OS, ni sur le téléphone ni chez d'autres personnes ; l'écran de création le dit.

Un nouvel événement va dans l'agenda de Marc. Un autre agenda se choisit à la création, parmi ceux qu'il peut modifier, et le contrôle des créneaux en tient compte. Le dernier choix n'est pas retenu, pour ne rien ranger au mauvais endroit sans le voir.

Pour chacun : afficher, afficher seul, renommer, changer la couleur, supprimer ou ne plus relier, avec annulation.

## Visio

### Inviter

Une fenêtre, deux moitiés : à gauche les réglages, à droite le mail tel qu'il sera reçu.

- Choisir une personne remplit le prénom, l'adresse, l'entreprise et le nom de l'événement, selon `src/visio/nomenclature.ts`. Le nom et le message restent modifiables.
- **Message retouché** : seuls la date, l'heure, le thème et la formule de fin suivent encore les réglages, le reste appartient à Marc. Si une date écrite à la main contredit le créneau, l'OS le signale, propose de corriger, et retient l'envoi au premier clic.
- La journée choisie s'affiche en une barre : ce qui est pris, où tombe le créneau, et des créneaux libres proposés.
- Message prérédigé : « Bonjour Prénom, », « Comme convenu ensemble, voici ci-dessous le lien pour notre visio du… ». Puis le bouton « Rejoindre la visio » et la signature.
- **Déjà convenu, ou proposé.** « Comme convenu » n'est écrit que si c'est vrai. Si le client avait confirmé une autre heure, l'OS le rappelle, propose de la reprendre, et le mail devient une proposition : « Je vous propose plutôt le… Est-ce possible pour vous ? ». Marc peut choisir la formule. Un « comme convenu » resté dans un texte retouché est signalé et retient l'envoi au premier clic.
- **Accord pour l'enregistrement** : une phrase du message le demande, présente par défaut. La retirer décoche l'accord : l'OS rappelle alors de le demander à voix haute avant d'enregistrer.
- « Envoyer l'invitation » crée la salle, le mail, l'événement d'agenda et le lien au client. « Enregistrer sans envoyer » reste possible.
- Le même écran sert à un rendez-vous sur place ou par téléphone.
- Fermer une invitation commencée propose de la reprendre.
- **Visio immédiate** : une salle tout de suite, lien à copier.

### Pendant

Un écran d'entrée permet de vérifier caméra et micro et dit si l'invité est là. La visio est celle de kMeet, avec ses propres commandes. L'OS ajoute autour : « Enregistrer avec Autis » (durée, pause, arrêt), et un volet visible par Marc seul avec les points à aborder, ses notes et le texte en direct. L'enregistrement ne démarre jamais seul. **Pendant un partage d'écran, le volet est masqué.** Quitter est réversible : « Revenir » reste proposé.

Autis tourne sur le Mac : depuis un téléphone, l'OS le dit au lieu de proposer le bouton. L'adresse actuelle (`visio-simatis://enregistrer?rdv=`) ne sait que démarrer ; pause et arrêt sont à ajouter.

### Après

Quitter pour de bon arrête l'enregistrement. Le compte rendu (en bref, décidé, suites, notes, transcription) est rédigé puis rangé d'office dans les trois fiches. La mention « Rédigé par Claude, non relu » reste jusqu'à relecture ou correction ; rien ne la réclame. « En bref », « Décidé » et « Suites » se corrigent ensemble, avec ajout et retrait de lignes ; une correction abandonnée se reprend. Il n'écrase jamais un texte écrit à la main. Un enregistrement vide ou trop court n'en produit pas : la décision « Rédiger le compte rendu » revient.

### Salle

L'API `POST /1/kmeet/rooms` planifie la salle (attente, mot de passe). À défaut, une adresse `kmeet.infomaniak.com/<identifiant long et aléatoire>` suffit. Un lien reçu d'un tiers (Meet, Teams, Zoom) s'ouvre tel quel, avec les mêmes notes.

## Relié au CRM

- Rapprochement par toutes les adresses du contact (`contact_emails`). Le contact entraîne son entreprise. L'affaire se relie seule quand une seule est ouverte ; sinon Marc choisit.
- Une conversation apparaît dans l'historique des trois fiches, sans copie de son contenu. Mails internes, automatiques et lettres d'information n'en créent pas.
- Une seule activité par rendez-vous, mise à jour, jamais dupliquée. Notes, transcription et compte rendu y sont portés.
- Un lien se corrige à la main et le choix manuel n'est jamais écrasé.
- Une boîte n'alimente que les fiches de son instance. Rien n'est écrit dans un CRM externe sans le double verrou.

**À corriger d'abord** : `creerVisio` (`src/visio/service.ts`) n'utilise l'entreprise choisie que pour le titre, sans enregistrer le lien.

## Montage

- **Infomaniak** reçoit, envoie et filtre. **Le serveur de l'OS** garde une copie complète, comprise dans la sauvegarde chiffrée. L'OS n'est pas un serveur de messagerie.
- Mails par IMAP et SMTP, agendas par CalDAV : le même moteur servira aux boîtes des clients.
- Première copie en tâche de fond, les plus récents d'abord, utilisable aussitôt. Puis mise à jour continue et sur demande.
- Infomaniak injoignable : l'OS affiche la copie, dit de quand elle date, garde les envois et les fait partir au retour.
- **Une copie, deux lecteurs.** Tout l'écran travaille sur la copie ; seul un petit lecteur change selon le fournisseur. Le lecteur Gmail vient d'abord : l'OS a déjà l'autorisation, et lui seul donne les libellés, leurs couleurs et les conversations exactes. Le lecteur Infomaniak (IMAP) arrive avec la livraison 3. À la bascule, les messages se reconnaissent par leur identifiant universel (`Message-ID`) : libellés et liens aux fiches restent.
- Le connecteur Google reste, pour les instances qui l'utilisent et pour la seconde boîte.
- Les mails n'apparaissent ni dans les journaux ni dans les exports. Déconnecter une boîte propose d'effacer sa copie.

### Approches écartées

- **Deux colonnes, ou une seule liste** mêlant mails et Inbox : écartées par le choix des deux onglets.
- **Inbox en deux volets**, liste étroite et détail : les lignes étaient trop courtes pour lire la raison, et l'écran ne ressemblait plus aux Mails.
- **Entrées présentées une par une** : rapide pour trier, mais on ne voit plus l'ensemble. « Passer en revue » en garde l'avantage.
- **Lecture en direct à chaque écran** : rien à stocker, mais lent et sans libellés.
- **Webmail libre intégré** : rapide à poser, mais étranger aux fiches et à la charte.
- **Infomaniak seul dès la première livraison** : retenu au départ, abandonné le 28 décembre. Marc aurait dû importer sa boîte avant de rien voir, puis lire une copie figée jusqu'à la bascule. Les libellés sont de toute façon à lire dans Gmail, et l'import Infomaniak les transforme en dossiers, avec un même mail compté plusieurs fois.
- **Serveur de messagerie ou de visio maison** : trop lourd à tenir pour une seule personne.

## Livraisons

Chacune est utilisable seule et aura son plan.

1. **Lire** : section Messages, onglets, copie de la boîte actuelle, conversations, libellés, recherche, fiche client. Lecture seule. Aucun préalable pour Marc.
2. **Inbox** : son nouvel écran, sur les services existants. Aucun préalable.
3. **Traiter** : lecteur Infomaniak, écrire, répondre, classer, mettre en attente, signatures, réponse préparée. Préalable : l'offre Infomaniak ouverte et une adresse créée. Essais au début : kMeet affiché dans l'OS (sinon dans un onglet, les notes restant dans l'OS), son capté par Autis, invité sans compte sur ordinateur et téléphone, droits de modification d'un agenda partagé.
4. **Basculer** la messagerie : SPF, DKIM et DMARC avant les MX, période de double réception, copie des originaux et des pièces jointes sur le serveur. Tout ce qui lit Gmail directement passe d'abord sur la copie : notifications LinkedIn, rapprochement de la base, mails des fiches (qui ne lisent la seconde boîte que si la première est chez Gmail).
5. **Agenda** : les trois sortes d'agendas, les gestes, les tâches, à la place de l'écran actuel.
6. **Visio** : invitation, salle, Autis, compte rendu d'office.
7. **Alléger** les routines de l'Inbox, étape par étape.

La correction de `creerVisio` part seule, avant la livraison 1.

### Livraison 1 en détail

- « Messages » entre Cockpit et Agenda dans le menu ; la pastille de l'Inbox y passe. Le signal du Cockpit reste et mène à l'onglet Inbox ; sa fenêtre disparaît et son bouton d'ajout y mène aussi. Les anciens liens fonctionnent.
- L'écran s'ouvre sur le dernier onglet utilisé. Chaque onglet et chaque conversation a son adresse : le bouton Retour fonctionne.
- L'Inbox actuelle s'ouvre dans son onglet, telle quelle ; son nouvel écran vient à la livraison 2, sur le squelette des Mails. En version essentielle, elle garde son nom, « À traiter ».
- Aucune écriture dans la boîte. Ouvrir une conversation ne la marque pas comme lue dans Gmail ; l'écran le dit une fois. « Répondre dans Gmail » en attendant la livraison 3.
- Marc lance la copie d'un bouton. Gmail limite la lecture à une centaine de mails par minute, routines comprises : la première copie avance à 60, soit 3 600 à l'heure, les 30 derniers jours d'abord, et l'écran sert dès les premières minutes. Ensuite, une mise à jour par minute.
- « À répondre » se limite aux mails adressés à Marc depuis moins de 30 jours, sinon tout l'ancien courrier y figurerait. « Pas de réponse à faire » en sort une conversation, sans rien changer dans Gmail.
- Seule l'instance de Marc copie ses mails. Ailleurs, l'onglet Mails le dit.
- La recherche passe par une fonction de la base : avec la séparation entre instances, un index ordinaire n'est pas utilisé (1,65 s sur 40 000 mails fictifs, contre 1 ms).
- L'OS vérifie à chaque passage que le compte connecté est bien celui de la boîte copiée : deux boîtes ne se mélangent jamais.

## États

Chargement (silhouettes des lignes), première copie avec progression, boîte vide, libellé vide, recherche sans résultat, boîte non branchée, fournisseur injoignable, envoi gardé, Claude à l'arrêt, retour de congés (une soixantaine d'entrées), tout est décidé, compte rendu en cours, contact inconnu, visio quittée, agenda relié en attente.

## Vérification

- Tests : regroupement en conversations, libellés multiples, règle « À répondre », recherche, mises à jour et suppressions, isolement entre instances, neutralisation du HTML, conflits de créneau et de salle, invitation (texte retouché, date contradictoire, heure différente de celle confirmée), tâche proposée déjà existante, compte rendu jamais écrasé, notes privées jamais envoyées, mise en attente distincte de l'échéance, entrée jamais à la fois dans le bandeau et dans la liste, ligne décochée jamais reproposée, annulation exacte d'un lot, remise à décider qui retire la tâche créée, échéance d'office au lendemain ouvré, envoi fermé pendant une réécriture, touche sans effet hors de la ligne désignée.
- Accessibilité : clavier seul, axe-core sans erreur, contrastes AA, cibles de 24 px au moins sur ordinateur et 40 px sur téléphone.
- Navigateur : 360, 768, 1280 et 1440 px, avec des données fictives.

## Encore à vérifier

- L'accord des participants avant tout enregistrement : règle exacte à confirmer à la source avant la livraison 6.
- L'adresse affichée dans l'image de signature d'une seconde boîte, à confirmer par Marc.

## Laissé au constructeur

Noms des composants, des tables et des routes, moteur de recherche (celui de la base de préférence), découpage en PR. Les polices, encore chargées chez Google, passent en local à cette occasion.
