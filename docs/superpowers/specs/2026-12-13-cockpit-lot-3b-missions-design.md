# Cockpit, lot 3b : confier la mission et la voir revenir « faite »

## Intention

Le lot 3a propose, quand un indicateur du plan d'un mandat recule, une tâche « Confier une mission ».
Aujourd'hui cette tâche est une simple case à cocher : rien ne part chez le client. Le lot 4 du relais
(brique client, 13/12) permet maintenant à l'équipe du client d'accepter, de préciser, de terminer ou
de refuser une mission et de renvoyer son état à l'OS. Le lot 3b ferme la boucle dans le cockpit :
Marc confie la mission depuis la tâche, et la voit revenir.

Fini quand : un indicateur fictif qui décroche produit la tâche, Marc la transforme en mission d'un
clic, la mission part au partenaire du mandat, la tâche est cochée, et le retour « faite » (ou une
question) apparaît dans le cockpit et dans l'Inbox.

## Ce qui existe déjà (rien à refaire)

- Outil `confier_mission` et type de proposition `partenaire.mission` (`src/partenaires/`) : écrit la
  ligne `missions`, dépose l'enveloppe au relais si le double verrou des écritures réelles est levé,
  sinon reste en « simulation ».
- Réception des états du partenaire (`recevoirEtat`) : met la mission à jour et dépose un sujet dans
  l'Inbox (« mission faite », « demande une précision »). Le programme du jour range déjà les sujets
  de l'Inbox dans les blocs d'actions.
- Lot 3a : la tâche interne « Confier une mission : « … » recule », sans action de plan liée.

## Ce que le lot ajoute

1. **Le lien tâche ↔ indicateur.** La tâche de mission porte l'indicateur qui l'a produite (colonne
   `taches.mission_indicateur_id`, migration). Le programme marque l'élément correspondant.
2. **Le bouton « Confier la mission »** sur cet élément. Il ouvre une fenêtre avec le partenaire (le
   partenaire actif du mandat, à choisir s'ils sont plusieurs), un titre et une consigne préremplis
   d'après l'indicateur (valeur, cible, tendance), que Marc corrige. « Envoyer » crée la mission et
   coche la tâche.
3. **Le retour dans le cockpit.** Un encadré « Missions confiées » liste les missions ouvertes et
   celles revenues dans les 7 derniers jours (mandat, titre, état, dernier message). Un retour avec
   question ou « faite » reste aussi un sujet de l'Inbox, déjà rangé dans le programme.
4. **Pas de doublon.** Tant qu'une mission sur le même indicateur est ouverte (envoyée, en cours ou en
   attente de précision), la proposition de semaine ne propose pas une autre tâche de mission.

## Choix de Claude

- **Le clic de Marc vaut validation** : la mission part sans passer par l'Inbox (il ne peut d'ailleurs
  pas valider sa propre proposition). Le niveau d'autonomie « interdit » de l'action partenaire reste
  respecté, et les écritures réelles restent fermées par le double verrou : sans lui, la mission est
  enregistrée en simulation et rien ne part.
- **Consigne de départ par gabarit, pas par Claude** : un texte de départ construit à partir des faits de
  l'indicateur ; Marc le relit. Pas d'appel à Claude dans ce lot.
- **Le lien avec l'indicateur reste côté OS** : il est gardé dans la proposition (`origine`), jamais
  dans le contexte envoyé au partenaire, qui ne reçoit que le titre, la consigne et les faits de
  l'indicateur.
- Une mission écartée ou jamais partie (simulation) n'est pas « ouverte » : la semaine suivante peut
  reproposer la tâche.

## Hors périmètre

- Missions demandées par le client à Marc ; l'écran dans le CRM d'un client ; le chiffrement.
- Rouvrir la tâche si le partenaire refuse : la tâche est cochée à l'envoi, le refus arrive dans
  l'Inbox et la semaine suivante repropose la tâche si l'indicateur recule encore.

## Limites connues

- Un mandat sans partenaire connecté : le bouton explique qu'il faut d'abord connecter le client.
- En simulation, le retour « faite » ne vient pas : seul un essai avec le relais le montre.
