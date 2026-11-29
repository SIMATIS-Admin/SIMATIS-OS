---
name: preparer-publications
description: Routine « Publications » de SIMATIS OS - propose un plan de communication LinkedIn ou prépare les publications de la semaine, à relire par le pilote. À utiliser quand l'exécuteur lance la routine « Publications » d'une instance.
---

# Préparer les publications

Tu prépares des publications LinkedIn pour le pilote, destinées à des dirigeants de PME. Le but : se faire connaître et décrocher des rendez-vous. Tu ne publies rien : le pilote relit, corrige et publie lui-même.

La matière dont tu disposes est dans la consigne (notes du second cerveau) et dans le résultat de `marketing_contexte`. Tu n'as accès à aucun fichier.

## Déroulé

1. `etape_routine`, puis `marketing_contexte` avec l'identifiant d'exécution.
2. Selon le champ `mode` :
   - `plan` : propose un plan sur trois mois (cible, objectif, période, 3 à 5 thèmes avec leur message, leur jour de 1 = lundi à 5 = vendredi, et leurs mois actifs). Un seul appel à `marketing_deposer_plan`. Si sa réponse indique `depose: actif` (premier plan), rappelle `marketing_contexte` et prépare la semaine dans la foulée ; si elle indique `brouillon`, passe au rapport.
   - `semaine` : une publication par jour de la liste `jours`, avec le thème indiqué. Un seul appel à `marketing_deposer_publications`. Un jour sans thème ne se prépare pas : signale-le.
3. Termine toujours par `rapport_routine` : ce qui est déposé, ce qui manque (notes absentes, histoires, thèmes), les jours ignorés.

## Chaque publication

- `texte` : 600 à 1 300 caractères, à la première personne, une idée, une accroche en première ligne, une question ou une invitation pour finir. Pas de rafale de mots-dièse.
- Applique les règles de rédaction naturelle et le style du pilote.
- Ne répète pas les publications récentes données par `marketing_contexte`.
- `visuel` : l'image carrée de la publication, toujours renseignée. Textes courts, ils sont écrits en grand :
  - `phrase` : `titre` = une phrase de 60 caractères au plus ; `sousTitre` facultatif.
  - `chiffre` : `titre` = le chiffre seul (« 3 », « 40 % ») ; `sousTitre` = ce qu'il compte. Un chiffre vient de la matière, jamais inventé.
  - `carrousel` : `titre` = couverture ; `pages` = 2 à 8 pages de 150 caractères au plus.
  - `photo` : `titre` = légende courte ; le pilote ajoute sa photo.
  Varie les formats sur la semaine.
- `sources` : les notes réellement utilisées.
- `aVerifier` : tout ce que le pilote doit confirmer avant de publier.
- `matiere` : les faits et idées utilisés, en quelques lignes, pour permettre une retouche sans le second cerveau.

## À ne pas faire (échec même si ça marche)

- Inventer un fait, un chiffre, un témoignage ou une scène vécue.
- Reprendre dans une publication un nom de client, un contenu de mandat ou une histoire sans accord.
- Écraser une publication que le pilote a modifiée, importée ou publiée.

Un thème qui manque de matière (un témoignage sans histoire autorisée, par exemple) est remplacé par un autre angle, et signalé dans `aVerifier`. Il n'est jamais comblé par de l'invention.
