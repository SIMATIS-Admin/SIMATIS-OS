# Refonte ergonomique du cockpit

Maquette validée par Marc le 13/12 : `maquettes/cockpit-refonte.html`.

## Intention

Le cockpit doit répondre en cinq secondes à « qu'est-ce que je fais maintenant ? ».
Aujourd'hui, deux mises en page sont collées l'une sous l'autre : une moitié en haut, une pleine largeur en bas. Des chiffres apparaissent en double, l'action principale se trouve en bas de page, deux listes déroulantes se ressemblent et les barres d'objectif restent vides.
Règle : chaque information n'apparaît qu'une fois.

## Ce qui change (cockpit de Mon activité)

1. **En-tête** : la date, un seul sélecteur « Mandat du jour » (« d'après l'agenda » ou « choisi par vous »), le bouton Réorganiser et des pastilles de signal.
   - Pastille « Semaine à valider » : ouvre la validation de la semaine.
   - Pastille « Inbox N » : ouvre l'Inbox dans sa fenêtre.
   - Les alertes de l'agenda et de présence restent sous l'en-tête.
2. **Carte « Maintenant »** : l'élément en cours, sinon le prochain de la journée.
   - Pour un bloc d'actions : les actions à cocher et la progression « N sur M faites ». Le gros bouton nomme la prochaine action à faire et la coche.
   - Pour une séance : le bouton « Ouvrir … » mène à son écran.
   - Pour un rendez-vous : le bouton ouvre l'agenda.
   - Une ligne « Ensuite : HH:MM titre » annonce l'élément suivant.
3. **Ma journée** : la frise actuelle, sans le filtre « Espace affiché ». Le travail des autres mandats porte une étiquette à leur nom. « À placer » et « Ne tient pas aujourd'hui » restent repliés.
4. **Colonne de droite** :
   - **Cap du mois** : le montant sur l'objectif, une jauge et seulement les étapes en retard sur le rythme. Les cinq étapes, les taux et leurs sources s'ouvrent d'un clic. Sans objectif, un état vide propose « Définir l'objectif ».
   - **Commercial** : l'état du Radar, du Pipeline et de Sales Navigator, déjà en place.
5. **Onglets du bas** : Relances (l'aide à la relance), Activité récente, Temps par espace, Prospection du jour, Enregistrements.

Le cockpit d'un mandat reprend l'en-tête simple (date et pastille Inbox), le bloc Commercial et les mêmes onglets, sans Temps par espace. L'encart du prochain rendez-vous et les repères du brief restent sur ce cockpit, puisqu'il n'a pas de frise.

## Non-objectifs

- Pas de nouvelle donnée serveur. Les actions n'ont pas de canal : le bouton ne peut pas dire « Appeler ». Il dit « Faite : <titre> ».
- Pas de changement du menu de gauche, même si ses liens apparaissent en double (à traiter à part).

## Approches considérées

- **A. Réorganiser les composants existants (choisie)** : `Cockpit` assemble la page. `Journee` fournit l'en-tête, la carte et la frise. `OuJenSuis` devient « Cap du mois ». Le brief se découpe en onglets. Les écrans et les routes restent les mêmes : le risque est faible et les tests existants s'adaptent.
- B. Réécrire un nouveau composant à partir de zéro : il faudrait dupliquer la logique de cochage et de report, ce qui ferait plus de risques et plus de tests à refaire.
- C. Ne toucher qu'au CSS : impossible de supprimer les doublons ou de déplacer l'action principale.

## Livraisons

1. En-tête et pastilles, carte Maintenant, frise sans filtre.
2. Cap du mois, colonne de droite et onglets du bas.
