# Cockpit épuré

Maquette : `maquettes/cockpit-epure.html` (données fictives). Remplace l'écran décrit dans `2026-12-13-cockpit-refonte-design.md`.

## Intention

Marc doit savoir d'un coup d'œil ce qu'il peut faire maintenant, dans le temps dont il dispose. L'OS organise, Marc choisit et coche. La page actuelle montre trop d'informations, et le programme se trompe sur le temps libre.

Trois causes constatées sur l'écran en service :

- les créneaux que Marc se réserve pour travailler sont comptés comme des rendez-vous, donc rien ne s'y place ;
- les journées entières « off » et les vacances sont ignorées, et des tâches y restent prévues ;
- les tâches n'ont presque jamais de durée, et il peut y en avoir une trentaine par jour, surtout des mails de relance.

## Ce que Marc a décidé

- L'écran s'inspire d'un cockpit qu'il connaît : un bandeau de repères, puis trois colonnes À faire, En cours et Fait.
- Le reste peut être caché ou s'ouvrir en fenêtre.
- Les créneaux « B - Marc… » et « V - Marc » sont du temps de travail, à remplir avec ses tâches.

Le reste du document est proposé par l'agent, à confirmer à la relecture.

## Périmètre

Cockpit de Mon activité seulement. Le cockpit d'un mandat ne change pas.

Non-objectifs : écrire dans l'agenda Google, envoyer un mail sans validation, estimer les durées par IA, changer le menu de gauche, supprimer une fonction existante.

À éviter : un écran plus joli qui se trompe encore sur le temps disponible, ou une liste de trente cartes.

## L'écran

1. **En-tête** : la date, le titre « Aujourd'hui » et un bouton « Plus ».
2. **Bandeau de trois repères**, chacun ouvre une fenêtre :
   - prochain rendez-vous : la liste des rendez-vous et créneaux réservés du jour ;
   - Inbox et son nombre à traiter : la fenêtre actuelle ;
   - cap du mois : le bloc actuel et ses réglages. Sans objectif, le repère dit « À définir ».
3. **« J'ai devant moi »** : 15 min, 30 min, et « Jusqu'à HH h MM », présélectionné.
   - La borne est le prochain vrai rendez-vous, sinon la fin des heures de travail.
   - Une durée qui dépasse la borne n'est pas proposée.
   - Pendant un rendez-vous, l'écran l'annonce et calcule à partir de sa fin.
   - Après les heures de travail, 15 et 30 min restent proposées, sans présélection de la journée.
4. **À faire** : cinq cartes au plus, qui tiennent dans le temps choisi, moins la durée des tâches en cours.
   - Une carte porte l'espace, le titre, la durée (« environ 15 min »), la raison de l'urgence s'il y en a une, une case à cocher, un bouton principal et « Demain ».
   - Le bouton dit « Commencer ». Il dit « Ouvrir … » pour une séance, et « Confier la mission » pour une tâche de mission.
   - « Commencer » met la carte en cours, sans changer d'écran. « Ouvrir … » met la séance en cours et ouvre son écran. « Confier la mission » ouvre la fenêtre existante, sans passer par En cours.
   - « Demain » n'existe que sur les tâches. Un sujet reste dans l'Inbox et une séance est recalculée chaque jour.
   - Un clic sur la durée permet de la corriger sur place.
   - Un champ ajoute une tâche à Mon activité pour aujourd'hui.
   - « Plus tard (N) », replié, liste le reste du jour avec les mêmes actions. Une urgence qui ne tient pas y figure en tête, et une ligne visible hors du repli le signale.
5. **En cours** : une seule carte à la fois (tâche, sujet ou séance), avec « Terminé » et « Remettre à faire ». Un lien ouvre ce qui sert à la traiter quand il existe : la fiche du contact ou de l'affaire, le sujet dans l'Inbox, l'écran de la séance. Commencer une autre tâche remet la première dans À faire, et un message le dit.
6. **Fait** : les cinq derniers éléments terminés du jour (tâches, sujets et séances), puis un lien pour tout voir.
7. **Message après une action** : « Terminé » et « Reporté » s'annulent pendant quelques secondes.

Le menu « Plus » ouvre : Planifier la semaine, Relances, État commercial, Activité récente, Temps par espace, Prospection du jour, Missions confiées, Enregistrements et Mandat du jour. Les contenus actuels sont repris tels quels.

Les alertes n'apparaissent que si elles demandent une action (semaine à valider, rendez-vous à confirmer, agenda en erreur, invitation inconnue, mission en attente d'une réponse) : une ligne sous le bandeau, la plus importante d'abord, puis « et N autres ».

La frise horaire, la carte « Maintenant » et les onglets du bas disparaissent de la page. La frise fait doublon avec l'écran Agenda.

### États

- **Chargement** : la structure de la page, sans saut d'affichage.
- **Programme indisponible** : un message et « Réessayer ». Le menu « Plus » et l'Inbox restent utilisables.
- **Agenda en erreur ou non connecté** : les durées de 15 et 30 min restent ; « Jusqu'à » vise la fin des heures de travail, avec l'alerte.
- **Jour off** : « Rien n'est prévu aujourd'hui », le nombre de tâches et deux boutons, « Reporter à <jour> » (les tâches seulement) et « Travailler quand même ». Rien n'est reporté sans ce clic.
- **Rien ne tient** : une phrase le dit et « Plus tard » s'ouvre.
- **Tout est fait** : une phrase le dit.

Au téléphone, les colonnes s'empilent dans l'ordre En cours (si elle est occupée), À faire, Fait.

## Les règles de l'agenda

Une seule fonction pure classe chaque événement. Elle sert au jour et à la planification de la semaine, pour que les deux disent la même chose.

| Événement | Classement |
|---|---|
| Titre « P - … x … » | présence chez un mandat, n'occupe aucun créneau (inchangé) |
| Titre « B - Marc » ou « V - Marc », seul ou suivi de « - thème », sans « x » isolé | créneau réservé : du temps de travail |
| Journée entière avec le mot « off », « congé(s) » ou « vacances », et le prénom du pilote ou rien d'autre (« Marc off », « Congés ») | jour off |
| Autre journée entière | ignorée (inchangé) |
| Tout le reste | rendez-vous, occupe son créneau |

- Le prénom vient d'un réglage du déploiement, pas du code. Casse, accents et espaces ne comptent pas.
- « Vacances de Noël » ou l'absence d'une autre personne ne vident pas la journée : ces lignes viennent souvent d'un calendrier scolaire ou partagé.
- Un jour off l'emporte sur une présence, pour l'affichage seulement.
- Un rendez-vous à l'intérieur d'un créneau réservé garde sa place, et le temps restant autour est libre.
- Le texte après « B - Marc - » est le thème. Pendant un créneau « Commerce », les relances et les séances de prospection passent devant, après les tâches à heure fixée, celles validées dans la semaine et les retards. Un thème inconnu ne change rien.
- L'OS a déjà une règle ailleurs : un événement de plus de deux heures est un créneau. Elle n'est pas reprise ici, car un long rendez-vous client serait pris pour du temps libre.

Le « x » et le thème sont des propositions de l'agent, présentées à Marc avant la rédaction, sans objection de sa part.

## Le choix des cartes

Le serveur renvoie les candidats du jour déjà triés. L'écran applique le temps choisi, ce qui rend le changement immédiat. Les deux calculs sont des fonctions pures.

**Candidats** : tâches ouvertes échues au plus tard aujourd'hui dans tous les espaces du périmètre, sujets à traiter de l'Inbox, et séances du jour non faites. Les réunions et déjeuners sont exclus, comme aujourd'hui.

**Ordre** :

1. tâche avec une heure fixée aujourd'hui ;
2. tâche validée dans la semaine ;
3. tâche en retard, sauf les mails ;
4. thème du créneau en cours ;
5. prospection, si elle est en retard sur son rythme ;
6. mandat du jour ;
7. échéance la plus ancienne, puis ordre d'arrivée.

Les rangs 1 et 3 sont les urgences signalées à l'écran. Un mail de relance en retard n'en est pas une : sinon les anciennes relances prendraient les cinq places chaque jour. Il remonte par son échéance, ou pendant un créneau « Commerce ».

**Remplissage** : dans cet ordre, une carte entre si elle tient dans le temps restant, jusqu'à cinq cartes. Une carte trop longue est sautée. Si elle était urgente, l'écran le signale.

**Durées par défaut** : mail 5 min, appel 10 min, sujet de l'Inbox 5 min, autre tâche 30 min (60 aujourd'hui). La durée saisie l'emporte toujours. Temps par espace et Planifier la semaine utilisent les mêmes valeurs, donc leurs totaux baisseront.

## Données et échanges

- Une colonne s'ajoute à `cockpit_jours` pour la carte en cours (genre, identifiant, espace, heure de début). Elle est sur le serveur pour suivre Marc du poste au téléphone. Une migration est nécessaire.
- La durée se corrige dans l'OS seul. Aujourd'hui, modifier une tâche venue de HubSpot passe par une écriture HubSpot, même pour sa durée : il faut un chemin local, comme celui des dates décalées.
- « Demain » réutilise le report existant : jour ouvré suivant, dans l'OS seul, en sautant désormais les jours off connus de l'agenda. Le bouton affiche le vrai jour (« Jeudi », « Lundi »).
- « Terminé » suit le circuit actuel, y compris ses verrous d'écriture vers HubSpot. Un refus s'affiche, et la carte revient. En simulation, la tâche est faite dans l'OS et l'écran dit que HubSpot n'a pas été modifié.
- Annuler « Terminé » rouvre la tâche par le même circuit. Si l'annulation est refusée, l'écran le dit.
- « Fait » lit les dates déjà enregistrées des tâches et des sujets. Les séances n'ont pas d'heure aujourd'hui : la même migration l'ajoute.
- Chaque candidat porte aussi le lien vers sa fiche, absent des données actuelles.

## Approches considérées

- **A. Trois colonnes et temps disponible (retenue par Marc sur maquette)** : proche de l'écran qu'il aime, et répond à « que faire maintenant ». Demande de revoir le calcul du jour.
- **B. Trois colonnes seules** : plus rapide à faire, mais trente tâches par jour y referaient une page lourde.
- **C. Une seule tâche à l'écran** : le plus épuré, mais Marc perd la vue d'ensemble et le choix.

## Livraisons

1. **Le temps juste et le nouvel écran** : classement de l'agenda, jours off, durées, choix des cartes, tâche en cours, bandeau, colonnes, menu « Plus ».
2. **Les relances regroupées** : les tâches de type mail d'un même espace forment une carte « Relancer N contacts », limitée à ce qui tient dans le temps choisi. Son bouton ouvre la séquence de relance existante sur ces contacts. Rien ne part sans Marc.

Avant la livraison 2, les mails apparaissent un par un, cinq au plus.

## Vérification

- Tests écrits avec le code : classement des événements, jour off, rendez-vous dans un créneau réservé, ordre, remplissage, urgence écartée, changement d'heure, une seule tâche en cours, durée locale d'une tâche HubSpot.
- Tests d'écran pour chaque état ci-dessus, au clavier compris. Les fenêtres rendent le focus au bouton d'origine.
- Contrôle visuel dans le navigateur à 375, 768 et 1280 px, dans les quatre ambiances, avec mesure des contrastes.
- `npm run verify` vert, puis essai réel par Marc sur une journée avec un créneau réservé et un jour off.

**Réussite** : en ouvrant le cockpit, Marc peut commencer une tâche en un clic, sans ouvrir une autre rubrique.

## Laissé au réalisateur

Découpage des composants, nom des champs, détail visuel dans la charte existante, et devenir du code de placement horaire s'il n'a plus d'usage (choix : conservé jusqu'à l'essai réel, puis retiré à part, pour pouvoir revenir en arrière).
