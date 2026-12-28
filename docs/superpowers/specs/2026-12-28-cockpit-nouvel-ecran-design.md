# Cockpit : le nouvel écran

Troisième livraison de la proposition acceptée le 28 décembre (routines fiables, vraies relances, écran, semaine et retard). La maquette cliquable est validée par Marc ; elle reste hors du dépôt. Remplace l'écran décrit dans `2026-12-15-cockpit-epure-design.md` ; ses règles d'agenda et de sélection restent.

## Intention

Ouvrir le Cockpit, lire une phrase, cliquer sur un bouton, et être au travail. Claude prépare, Marc décide, l'OS exécute.

Ce que l'écran actuel ne fait pas :

- « Commencer » déplace une carte et n'ouvre rien ;
- le travail préparé (relances, Inbox) est mêlé aux tâches de fond et prend leurs places ;
- un mail part dès le clic, sans retour possible.

## Périmètre

Cockpit de Mon activité. Celui d'un mandat ne change pas (livraison 4), ni la semaine et le tri du retard. L'écran de l'Inbox et celui des Mails appartiennent à la section Messages : le Cockpit les compte et y mène.

Ce qui serait un échec : un bouton « Commencer » qui n'ouvre rien, un compteur différent de celui du menu, un mail parti sans avoir été lu, une fonction actuelle devenue introuvable.

Écarté de cette livraison, bien que dessiné : « Autre version » (demander à Claude de réécrire une relance), qui suppose une demande au poste et arrivera avec « Demander à Claude ».

## L'écran

### En-tête : une phrase, un bouton

La phrase dit le temps dont Marc dispose, la suivante ce qu'il peut en faire.

| Situation | Phrase | 
| --- | --- |
| Rendez-vous dans plus de 15 min | « 40 minutes devant vous avant Nordalis » |
| Dans 15 min ou moins | « Nordalis dans 12 minutes » |
| En rendez-vous | « Nordalis, jusqu'à 10 h 30 » |
| Plus de rendez-vous | « Plus de rendez-vous aujourd'hui », ou « Aucun rendez-vous aujourd'hui » |
| Agenda illisible | « Votre journée », sans parler de temps |
| Plus rien à faire | « C'est terminé pour aujourd'hui », et ce qui attend le prochain jour travaillé |
| Congé | « Vous êtes en congé aujourd'hui » |

**Un seul bouton plein**, « Commencer ». Il prend, dans cet ordre, ce qui tient avant le rendez-vous avec 3 minutes de marge :

1. une tâche à heure fixée dans le quart d'heure ;
2. le premier lot à valider qui tient en entier, sinon le premier qu'on peut entamer (10 minutes au moins) ;
3. la première tâche qui tient ;
4. sinon, il devient « Ouvrir la fiche » du prochain rendez-vous.

La sous-phrase nomme toujours ce que le bouton ouvrira. Une tâche en cours remplace le bouton par son bandeau. « Plus » reste à côté, discret.

Un titre d'agenda à la nomenclature « V - Client x Hôte - Motif » s'affiche « Client », le motif en dessous.

### À valider

Un lot par ligne, toute la ligne se clique, avec icône, nombre, détail et durée. Un lot vide n'apparaît pas.

| Lot | Détail | Mène à |
| --- | --- | --- |
| Relances préparées | les noms des espaces | l'enchaînement |
| Relances de campagne | une ligne par campagne | la campagne |
| Mails à répondre | les premiers interlocuteurs | Messages, Mails |
| Inbox | les natures : « 3 comptes rendus à écrire, 2 messages LinkedIn » | Messages, Inbox |

- Les chiffres de l'Inbox et des mails sont ceux de leurs écrans, par la même règle côté serveur.
- Relire un mail déjà rédigé compte 2 minutes, au lieu de 5 pour l'écrire. Une durée saisie l'emporte.
- Sous les lots, une ligne dit ce que Claude doit encore préparer, et propose « Préparer maintenant » si c'est possible.
- Un lot terminé dans la visite reste en vert avec son bilan.

### À faire vous-même

Les tâches et les séances, cinq au plus, dans l'ordre du serveur. La liste ne dépend plus du temps restant : elle ne change pas d'elle-même. Le reste est sous « Plus tard ».

Chaque ligne garde ses gestes : cocher, corriger la durée, reporter (une icône, avec le jour), et un bouton.

**« Commencer » ouvre l'objet de la tâche** :

| Tâche | Ouvre |
| --- | --- |
| Mail ou appel lié à une personne | la feuille d'écriture, ou la fiche d'appel avec le numéro |
| Affaire qui a un devis en brouillon, si le titre parle de devis ou de proposition | ce devis |
| Séance de prospection | son écran |
| Mission à confier | la fenêtre actuelle |
| Autre tâche liée | la fiche du contact, de l'affaire ou de l'entreprise |
| Tâche sans lien | rien : elle passe en cours, avec sa note |

Sauf pour les deux premières lignes du tableau traitées sur place, la tâche passe aussi « en cours » : un bandeau en haut du Cockpit la rappelle avec « Reprendre », « Terminé » et « Mettre en pause ».

L'ajout rapide et « Ma semaine » restent dans ce bloc. Dessous, « Fait aujourd'hui » se déplie.

### À droite : Ma journée et le cap

- La journée en frise : la hauteur d'un bloc suit sa durée, un trait dit l'heure, les trous disent le temps libre ou réservé. Un rendez-vous ouvre sa fiche. Ceux qui sont passés restent sur une ligne.
- Le cap : rendez-vous obtenus sur 7 jours face au rythme nécessaire, avec une jauge. Un clic ouvre la fenêtre actuelle. Sans objectif : « Définir le cap ».

Sous 1 180 px, cette colonne passe dessous. Au téléphone, l'ordre reste : alerte, en cours, phrase, à valider, à faire, journée.

### États

- **Chargement** : la forme de la page, sans saut.
- **Indisponible** : la raison et « Réessayer » ; « Plus » reste ouvert.
- **Claude déconnecté** : alerte rouge avec « Reconnecter Claude ». Les autres alertes gardent leur ligne unique.
- **Congé** : aucune liste, aucune semaine réclamée. « Reporter les N tâches à jeudi » et « Travailler quand même ».
- **Terminé** : le nombre de choses faites, et le prochain jour travaillé : premier rendez-vous et nombre de tâches.

## Enchaîner

Une page, pas une fenêtre, à l'adresse `#/<espace>/cockpit/enchainer/<lot>` : Retour ramène au Cockpit, recharger reprend ce qui reste. `<lot>` vaut `relances`, `contacts-<espace>` ou l'identifiant d'une tâche.

- **À gauche**, la liste, avec l'état de chacun. **Au centre**, la feuille : destinataire, signature, objet, texte. **À droite**, pourquoi maintenant et les derniers échanges.
- Les gestes actuels restent : envoyer, choisir la suite, reporter, passer, « déjà envoyé », copier, brouillon, passer à l'appel, suivre ou non le conseil de Claude.
- Passer d'un contact à l'autre ne perd aucun texte.
- Le bouton d'envoi reste fermé une seconde après chaque changement de feuille : un double-clic n'envoie pas un mail que personne n'a lu.
- Une tâche seule s'ouvre dans la même page, sans liste.
- À la fin : le bilan, ce qui a été laissé, puis « Ensuite : … » avec « Continuer » et « Revenir au Cockpit ».

### Un envoi s'annule pendant 30 secondes

Au clic, la feuille passe à la suivante et une ligne compte : « Mail à Claire Morel : part dans 24 s. Annuler ». Elle suit Marc sur les autres écrans.

- Rien n'est envoyé ni coché avant la fin du compte. Annuler rouvre la feuille avec son texte.
- Fermer l'onglet pendant le compte : le navigateur prévient. S'il ferme quand même, rien n'est parti, et la relance revient au Cockpit.
- Le Mac endormi pendant le compte : au-delà de 5 minutes de retard, le mail n'est pas envoyé, et l'écran le dit.
- Un refus rend la feuille avec la raison et le texte. Un mail parti dont la suite n'a pas pu s'enregistrer ne se renvoie jamais : on réessaie la suite seule, ou on décale la tâche de 7 jours.
- Écritures réelles fermées : rien ne part, l'écran le dit, la relance reste à faire.

Le compte vit dans l'écran, pas sur le serveur. Un envoi programmé côté serveur arrivera avec l'écriture des mails de Messages ; d'ici là, le pire cas est un mail non parti et toujours visible, jamais un mail parti deux fois.

## Données

Aucune migration. Le jour du Cockpit gagne :

- le lien de chaque rendez-vous vers sa fiche, dans l'espace qui le porte ;
- ce qui attend dans l'Inbox (nombre, natures, propositions de Claude) et dans les mails (nombre, noms) ;
- pour une tâche : si c'est un appel, et le devis en brouillon de son affaire.

Une lecture de mails impossible compte zéro : elle n'empêche jamais le Cockpit de s'ouvrir.

## Approches écartées

- **Garder les trois colonnes et ajouter les lots au-dessus** : plus court, mais la page resterait un stock de tâches.
- **Compter les 30 secondes sur le serveur** : résiste à la fermeture de l'onglet, mais demande une table, une boucle d'envoi et un double de ce que Messages construira.
- **Enchaîner dans une fenêtre** : l'actuelle ; pas de liste, pas d'adresse, Retour quitte le Cockpit.

## Livraisons

1. **L'écran** : en-tête, lots, tâches, journée, états. Les relances s'ouvrent dans la fenêtre actuelle.
2. **Enchaîner** : la page et l'envoi annulable.

## Vérification

Tests d'abord, pour les règles puis pour l'écran. Contrôle dans le navigateur sur données fictives à 360, 768, 1 280 et 1 440 px, dans une ambiance avec photo, au clavier, contrastes mesurés. `npm run verify` vert. Aucun mail réel n'est envoyé par l'agent.
