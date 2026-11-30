# Version essentielle : un OS allégé pour un autre pilote

## Intention

Un second pilote utilise l'OS en local sur son Mac. Il lui faut un cockpit centré sur sa journée et
son activité commerciale, sans les réglages et outils qui ne le concernent pas.

## Objectifs

- Une version allégée, activable espace par espace, dans la même application.
- Une installation neuve et vide sur un autre Mac, avec un seul espace et aucune donnée existante.

## Hors périmètre

Connexion de la messagerie, de l'agenda et de la prospection ; routines automatiques (sans elles,
« À traiter » ne se remplit qu'à la main) ; application d'enregistrement ; reprise de données d'un
autre poste ; accès à distance. Un espace sans l'option ne change en rien.

## Approches

1. **Option par espace (retenue)** : un module `essentiel`, avec le mécanisme `instance:module`
   existant. Une seule application à maintenir ; quelques conditions dans l'interface.
2. Copie séparée de l'application : liberté totale, mais chaque correction est à refaire deux fois.
3. Suppression pour tout le monde : le premier pilote perdrait des fonctions qu'il utilise.

## Ce que change le module `essentiel`

| Élément                                                                  | Comportement                                                                                          |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| Console de log en bas d'écran (avec les jauges de consommation IA)       | masquée                                                                                               |
| Boutons Claude et ChatGPT de l'en-tête                                   | masqués ; leurs réglages ne changent pas                                                              |
| Choix du thème                                                           | masqué ; le thème enregistré, sinon le thème par défaut, reste appliqué                               |
| Bouton « Pas à pas »                                                     | masqué                                                                                                |
| « Inbox »                                                                | devient « À traiter » : bandeau, fenêtre, boutons d'ajout et de mise à jour, messages qui y renvoient |
| « SalesNav »                                                             | devient « Prospection » : ligne de l'état commercial et sous-section du Radar                         |
| Ligne « Prospection » sans aucune activité sur 7 jours, ou sans chiffres | affiche « pas encore connectée »                                                                      |

Le reste du cockpit est conservé : date, « À traiter », enregistrements, prochain rendez-vous et
agenda, indicateurs du jour, état commercial, « À faire maintenant », activité récente, prospection
du jour. La recherche, le bouton d'ajout rapide et le menu de gauche ne changent pas.

## Installation sur un nouveau Mac

- Une variable `DEMO` (`off` pour ne pas charger les démos dans une base vide ; défaut inchangé),
  déclarée dans `.env.example` et `compose.yaml`.
- Espace créé par les commandes existantes : `instance:create` (type `propre`, puisque c'est
  l'activité de ce pilote) puis `instance:module --module essentiel --on`.
- Notice pas à pas dans `docs/EXPLOITATION.md`, pour une personne non développeuse : Docker Desktop,
  récupération du code, `.env`, démarrage, création de l'espace, mise à jour, sauvegarde.
- Le bouton d'enregistrement est conservé ; il ne fonctionne qu'une fois l'application Mac installée.

## Vérification

Tests d'interface avec et sans le module, test du démarrage avec `DEMO=off`, `npm run verify`, puis
contrôle dans le navigateur sur un espace fictif. La notice est suivie sur une base vide.
