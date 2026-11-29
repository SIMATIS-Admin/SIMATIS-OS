# Marketing : publications LinkedIn et retombées (conception)

Date : 29 novembre 2026. Statut : validée par le pilote le 29 novembre 2026.

## Intention
Le pilote veut se faire connaître auprès des dirigeants de PME et décrocher des rendez-vous. La
nouvelle rubrique **Marketing** construit avec lui un plan de communication LinkedIn, prépare les
publications de la semaine, puis suit les réactions jusqu'au Radar et au rendez-vous. La réussite se
mesure aux rendez-vous venus des publications.

## Objectifs
- Un plan sur trois mois : cible, objectif, thèmes (message, jour, mois actifs).
- Chaque semaine, cinq propositions (lundi au vendredi) prêtes d'avance : texte et visuel.
- Retoucher une proposition, en demander une autre, ou importer sa propre publication.
- Des visuels à la charte SIMATIS, et la possibilité d'utiliser ses propres photos.
- Noter qui a réagi, l'envoyer au Radar en un geste, et voir quels thèmes amènent des rendez-vous.

## Hors périmètre (première version)
- Publication automatique ou écriture quelconque sur LinkedIn.
- Lecture automatique des réactions, des commentaires ou des statistiques LinkedIn.
- Images générées par une IA.
- Rattachement d'un message LinkedIn de l'Inbox à une publication (on le saisit comme une réaction).
- Autres réseaux, newsletters, autres instances que « Mon activité ».

## À ne pas faire (échec même si ça marche)
- Inventer un fait, un chiffre, un témoignage ou une scène vécue.
- Reprendre dans une publication un nom de client, un contenu de mandat ou une histoire sans accord.
- Écraser une publication que le pilote a modifiée, importée ou publiée.
- Écrire dans le dépôt un contenu réel (plan, publications, personnes, extraits du second cerveau).
- Créer des doublons au Radar.

## Contraintes
- Dépôt public : tests et exemples fictifs ; le contenu réel vit en base ou dans le second cerveau.
- Aucune nouvelle dépendance.
- Claude tourne par l'exécuteur du poste. Rien n'est prêt tant que le poste est éteint.
- Interface en français, graphisme existant, utilisable sur téléphone.
- Tables isolées par instance, comme les autres tables métier ; tests avec chaque livraison.

## Approches
- **A. La semaine d'avance** (retenue) : une routine hebdomadaire prépare les cinq propositions.
  Les sujets s'enchaînent bien et un matin poste éteint ne bloque pas ; une actualité demande de
  régénérer ou d'importer.
- B. Chaque matin : colle mieux à l'actualité, mais rien n'est prêt poste éteint, pas de vue sur la
  semaine, plus de redites.
- C. À la demande seulement : le plus simple, mais le rendez-vous quotidien disparaît.

Choix du pilote : A.

## Décisions du pilote
- La section suit les réactions jusqu'au rendez-vous, pas seulement la publication.
- Visuels composés à la charte, et photos personnelles ; pas d'images d'IA.
- Trois écrans, sur maquettes validées dans leur direction : Publications, Plan, Retombées.

## Les écrans

### Menu
Une rubrique « Marketing » après « Vendre » : Publications, Plan, Retombées (module `marketing`,
activé sur « Mon activité »), puis Supports et Site web, qui quittent « Plus » avec leurs règles
d'affichage actuelles.

### Publications
- La semaine en haut (jour, thème, état), avec accès aux semaines précédente et suivante ; le jour
  courant est ouvert. Le week-end, c'est le lundi suivant.
- États : à relire, publiée, passée (jour écoulé sans publication, déduit de la date).
- À gauche le texte, modifiable et enregistré. Actions : Raccourcir, Plus direct, Autre proposition,
  Importer ma publication, Copier et ouvrir LinkedIn, Marquer publiée (annulable).
- À droite le visuel : Phrase forte, Chiffre, Carrousel, Ma photo.
- Sous le texte : les sources utilisées et les points « à vérifier ».
- Sans plan validé : invitation à construire le plan. Sans proposition : « Préparer la semaine ».

### Plan
- Cible, objectif, période, et un tableau des thèmes : nom, message, jour, mois actifs.
- Tout est modifiable à la main. « Revoir le plan avec Claude » produit un brouillon, affiché à côté
  du plan actif, que le pilote adopte ou écarte. Un seul plan actif.
- Les changements s'appliquent aux semaines préparées ensuite.
- Un jour sans thème actif ce mois-là reprend un autre thème actif, signalé dans les points à
  vérifier. Une fois la période finie, le plan actif continue de s'appliquer et l'écran invite à le
  revoir.

### Retombées
- « Quelqu'un a réagi » : nom, prénom, fonction, entreprise, lien LinkedIn, type (j'aime,
  commentaire, message, autre), publication concernée, note. Les contacts connus sont suggérés.
- « Envoyer au Radar » réutilise l'ajout au Radar existant (canal LinkedIn, origine « Publication
  LinkedIn », note citant la publication) et lie la réaction à l'affaire. Si le contact a déjà une
  affaire ouverte, la réaction est liée à celle-ci, sans en créer.
- Sur 30 jours : publications, dirigeants ayant réagi (personnes distinctes), entrées au Radar,
  rendez-vous ; puis le même détail par thème.
- Un rendez-vous compte quand l'affaire liée atteint le rendez-vous accepté (même définition que le
  Radar) après la réaction. Il est attribué à la première réaction de cette affaire.

## Le travail de Claude
- **Routine « Publications »** (nouvelle, avec sa skill dans `runner/skills/`), créée en pause :
  le vendredi à 8h00 par défaut (jour et heure réglables), ou à la demande. Elle prépare la semaine
  suivante ; lancée à la demande depuis une semaine vide, la semaine affichée à partir du jour
  courant. Elle ne remplit que les jours sans publication.
- Sans plan actif, ou sur « Revoir le plan », la même routine propose un plan et s'arrête là.
- Elle lit le second cerveau **en lecture seule** : profil, offre, style, méthodes générales et
  histoires dont l'accord est noté. Jamais les fiches de mandats ni de clients. Elle applique les
  règles de rédaction naturelle du pilote.
- Chaque proposition : jour, thème, texte, contenu du visuel (format conseillé et ses champs),
  sources, points à vérifier, et un court dossier de matière pour les retouches.
- Un thème qui manque de matière (un témoignage sans accord, par exemple) est signalé et remplacé,
  jamais comblé.
- **Raccourcir, Plus direct, Autre proposition** : demande traitée par l'exécuteur avec Claude sans
  outil, à partir du texte, du thème et du dossier de matière. Le résultat remplace le texte après
  affichage et acceptation ; en cas d'échec, le texte reste et un message le dit.

## Visuels
- Dessinés dans l'OS aux couleurs de la charte, champs modifiables, téléchargés en PNG carré.
- Carrousel : plusieurs pages, exporté en PDF par l'impression du navigateur (format attendu par
  LinkedIn).
- Ma photo : photo JPEG ou PNG de 5 Mo au plus, conservée en base, seule ou avec une phrase.
- « Importer ma publication » : texte et, au choix, photo ; elle remplace la proposition du jour
  après confirmation.

## Livraisons
1. **Plan et publications** : rubrique, plan, routine, semaine, retouches, import de texte, copie.
2. **Visuels** : quatre formats, téléchargements, photos.
3. **Retombées** : réactions, envoi au Radar, compteurs par thème.

Chaque livraison est utilisable seule, mergée et déployée avant la suivante, et met à jour les notes
de l'OS dans le second cerveau.

## Choix faits par Claude (à corriger si besoin)
- Publication à la main, rien ne part automatiquement.
- Cinq jours ouvrés, un thème par jour, préparation le vendredi à 8h00.
- Supports et Site web rangés dans Marketing.
- Module réservé à « Mon activité ».
- Carrousel en PDF ; pas de nouvelle bibliothèque.
- Les messages LinkedIn de l'Inbox ne sont pas rattachés automatiquement en première version.

## Laissé au réalisateur
Noms des tables et des routes, outils MCP de dépôt, mécanisme de lecture seule du second cerveau pour
cette routine (le lanceur accorde aujourd'hui l'ajout), disposition fine des écrans, dessin des
visuels.
