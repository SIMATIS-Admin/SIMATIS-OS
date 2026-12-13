# Plan d'action : un Gantt aussi beau que les rendus clients

Date : 13 décembre 2026. État : **validé par Marc** (maquette montrée le 13/12, « Oui, lance-la »).
Dépôt public : aucun nom de client ici ; les exemples sont fictifs.

## Intention

Le Gantt du module Plan d'action contient les bonnes informations mais se lit comme un tableur :
barres rectangulaires, en-têtes gris, chaque passage « je mène » puis « l'équipe tient » éclaté sur deux
sous-lignes grises, jalons rangés à part en bas, « Cliquer pour placer » affiché même en lecture. Marc
veut retrouver à l'écran, et dans l'export PDF, le rendu des plannings qu'il envoie à ses clients
(planning synthétique sur douze mois, A3 paysage).

## Objectifs

- **Bandeaux de phases** colorés au-dessus des mois (bleu marine, puis vert, en alternance), titre en
  capitales et sous-titre : le libellé « Semestre 1 : installer… » se coupe au premier « : ».
- **Mois sur deux lignes** : `M1` (ou le mois) en gras, puis le mois abrégé (ou l'année) en petit.
- **Chantiers** : numéro dans une pastille ronde, titre en gras, sans bandeau gris.
- **Barres en pilule**, couleur du camp responsable du moment (SIMATIS bleu marine, client vert, tiers
  gris-bleu, sans responsable gris clair). Retard : contour rouge. Faite : estompée. Avancement saisi :
  partie hachurée claire au début de la barre.
- **Mode Synthèse (par défaut)** : une action qui a des sous-actions est dessinée sur **sa propre ligne**
  avec les barres de ses sous-actions, et les sous-actions n'ont pas de ligne. Le mode **Détail** remet
  une ligne par sous-action (comportement actuel).
- **Jalons sur la ligne de leur action** (losange orange). Un jalon d'une sous-action va sur la ligne de
  l'action en Synthèse. Les jalons sans action restent dans le bloc du bas, **une ligne par libellé**
  (quatre « Bilan trimestriel » = une ligne, quatre losanges).
- **Jalon de type « décision »** : trait orange vertical pointillé sur toute la hauteur, avec son
  libellé dans une pastille orange sous le diagramme.
- **Aujourd'hui** : trait rouge fin, pastille « aujourd'hui » sous le diagramme.
- **Deux modes d'usage** : « Présentation » (par défaut, lecture seule, propre) et « Édition » (glisser,
  étirer, placer : comportement actuel, poignées visibles au survol). Plan figé : pas d'Édition.
- **Tenir dans la largeur** : en zoom mois, la largeur d'un jour s'adapte à la place disponible (entre
  2 et 4 px), pour voir douze mois sans faire défiler sur un écran de bureau.
- **Action continue sans fin** (rituel) : sa barre va jusqu'au bout du diagramme.
- **Légende** en pilules, limitée aux camps présents dans le plan, plus jalon, décision et retard.
- **Export PDF** : même dessin (Synthèse, lecture seule), en-tête au style des rendus (surtitre en
  capitales, titre, phrase de démarrage) et pied de page « SIMATIS Conseil & Formation ».

## Non-objectifs

- Pas de nouvelle donnée en base, pas de migration, pas de changement d'API.
- Pas de changement du tableau, du RACI, du suivi, du partage ni du miroir client.
- Pas de logo image dans l'OS (l'export garde un en-tête texte).

## Anti-objectifs

- Perdre une fonction existante du Gantt : glisser, étirer, placer, replier les chantiers, écart avec la
  référence (fantômes), dates du contrat et dépassements, zoom semaine, M1/dates.
- Montrer une note privée dans le dessin ou l'export.
- Deux dessins différents à entretenir : l'écran et le PDF restent le même composant.

## Approches

| Approche | Pour | Contre |
| --- | --- | --- |
| **1. Redessiner le Gantt actuel (retenue)** | un seul dessin pour l'écran, l'édition et le PDF ; tout l'existant conservé | refonte d'un composant testé, tests à adapter |
| 2. Vue « Présentation » séparée | aucun risque pour l'édition | deux dessins qui divergent |
| 3. Bibliothèque de Gantt | moins de code | rendu générique, perte des couleurs par responsable et des dates du contrat |

Décision de Marc : approche 1.

## Règles de calcul (à tester)

- Synthèse, couleur d'une sous-action sans responsable R : elle prend le responsable de son action
  parente au même moment (même découpage par périodes que l'action).
- Synthèse, une action avec sous-actions dont aucune n'est datée : on dessine l'action elle-même.
- Synthèse, glisser : on glisse la barre de la sous-action dessinée (même identifiant qu'en Détail).
- Jalons « décision » : jamais dans une ligne, toujours en trait vertical.

## Laissé au constructeur

Tailles exactes (hauteur de ligne, pastilles, marges), teintes exactes dans la palette existante,
emplacement des réglages dans la barre d'outils.
