# Marketing, deuxième version (conception)

Date : 29 novembre 2026. Statut : à valider par le pilote.

Complète `2026-11-29-marketing-publications-design.md`, qui reste valable pour tout ce qui n'est pas
modifié ici.

## Intention
Après avoir vu la livraison 1, le pilote ne veut pas s'en servir en l'état : écrans vides à
l'ouverture, mise en route en plusieurs gestes, aucune image, aucun suivi, et un écran qui ne
convient pas. La rubrique doit être prête dès l'ouverture, montrer chaque publication telle qu'elle
sortira, et suivre les réactions jusqu'au rendez-vous.

## Décisions du pilote
- Les quatre manques sont à traiter : images, mise en route, suivi, écran.
- Deux présentations de la semaine, au choix à tout moment : « Liste » (A) et « Aperçu » (B).

## Écran

Un seul écran **Marketing**, avec les onglets **Semaine**, **Plan** et **Retombées**. Au menu, la
rubrique garde « Publications » (qui l'ouvre), Supports et Site web ; l'entrée « Plan » disparaît et
son adresse mène à l'onglet.

### Semaine
- Semaine précédente et suivante, nombre de publications validées sur le total.
- Un sélecteur « Liste / Aperçu », mémorisé sur ce navigateur ; « Liste » par défaut.
- **Liste** : les jours l'un sous l'autre : vignette de l'image, jour, thème, état, début du texte,
  actions Valider, Modifier, Autre proposition, puis Publier une fois validée. « Modifier » ouvre ce
  jour dans l'Aperçu.
- **Aperçu** : cinq vignettes en haut ; en dessous, la publication telle qu'elle apparaîtra (nom du
  pilote, texte, image) et à côté les commandes : texte, retouches, import, format et champs de
  l'image, sources et points « à vérifier ».
- Sur téléphone, les deux présentations passent sur une colonne.
- Un jour sans publication propose de la préparer ou d'importer la sienne.

### États
À relire, validée, publiée, passée (jour écoulé sans publication). « Valider » est annulable. Une
modification faite par le pilote garde la validation ; un texte venu de Claude (retouche acceptée,
autre proposition) repasse « à relire ».

### Publier sur LinkedIn
Le bouton copie le texte, télécharge l'image et ouvre LinkedIn ; l'écran propose ensuite « Marquer
publiée ». Le pilote colle et joint l'image lui-même. Il reste disponible dans l'Aperçu même sans
validation.

### Plan
Le plan se lit comme une page (cible, objectif, période, tableau des thèmes). « Modifier » ouvre le
formulaire actuel. Une date de fin antérieure au début est refusée. Des noms de thèmes en double sont
refusés.

## Prêt à l'ouverture
- La routine « Publications » est active sur « Mon activité » dès l'installation.
- Sans plan : le même passage rédige le plan, l'applique, puis prépare la semaine. Un bandeau invite
  à relire ce plan, jusqu'à ce que le pilote l'enregistre ou le confirme.
- Un plan existant n'est jamais remplacé sans accord : « Revoir avec Claude » produit un brouillon.
- À l'ouverture d'une semaine en cours ou suivante qui n'a aucune publication, la préparation part
  toute seule, une fois par semaine concernée. Après un échec, seul un bouton « Réessayer » relance.
- L'écran dit ce qui se passe : en préparation (se met à jour seul), échec avec son motif, routine en
  pause avec un bouton pour l'activer, poste d'exécution injoignable.
- Le passage planifié du vendredi reste.

## Images
- Quatre formats, comme sur les maquettes : Phrase forte, Chiffre, Carrousel, Ma photo.
- Couleurs de la charte ; titre, sous-titre et pages modifiables et enregistrés.
- Image proposée par Claude affichée d'office ; sans proposition utilisable (publication importée),
  Phrase forte avec la première ligne.
- Carré 1080 × 1080 téléchargé en PNG ; carrousel en PDF par l'impression du navigateur.
- Ma photo : JPEG ou PNG de 5 Mo au plus, conservée en base, avec ou sans titre.
- Un texte trop long pour l'image est réduit puis signalé, jamais coupé en silence.

## Retombées
Comme dans la première conception : saisie d'une réaction, envoi au Radar sans doublon, compteurs sur
30 jours et par thème, rendez-vous attribué à la première réaction.

## À ne pas faire (échec même si ça marche)
- Publier ou écrire quoi que ce soit sur LinkedIn.
- Relancer Claude en boucle à chaque ouverture ou après un échec.
- Écraser une publication modifiée, importée, validée ou publiée, ou un plan sans accord.
- Les interdits de contenu de la première conception (invention, nom de client, histoire sans accord).

## Contraintes
Celles de la première conception : dépôt public et exemples fictifs, aucune nouvelle dépendance,
isolation par instance, français, graphisme existant, tests avec chaque livraison.

## Approches
- **A. Liste à valider** : tout relire d'un coup ; rendu moins fidèle.
- **B. Aperçu une par une** : rendu fidèle ; il faut ouvrir les jours un par un.
- **C. Les deux, avec un sélecteur** (retenue) : relire en liste, soigner en aperçu. Coût : deux
  présentations à maintenir, qui partagent les mêmes actions et le même dessin d'image.

Choix du pilote : A et B.

## Livraisons
2. **Écran et images** : onglets, Liste et Aperçu, validation, les quatre formats, téléchargements,
   publication assistée, plan lisible.
3. **Prêt à l'ouverture** : routine active, plan et semaine en un passage, préparation automatique,
   messages d'état.
4. **Retombées**.

Chacune est mergée et déployée avant la suivante ; le pilote essaie l'ensemble après la quatrième,
et peut regarder avant.

## Choix faits par Claude (à corriger si besoin)
- « Liste » par défaut.
- Le premier plan s'applique sans validation préalable, avec un bandeau de relecture.
- Préparation automatique à l'ouverture, une fois par semaine.
- La validation est un repère pour le pilote : elle ne déclenche aucun envoi.

## Laissé au réalisateur
Colonnes et routes, moyen de dessiner et d'exporter les images, mémorisation de la demande
automatique, découpage des composants.
