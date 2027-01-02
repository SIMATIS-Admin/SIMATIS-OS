# Mails de plusieurs boîtes : conception

Complète `2026-12-26-section-messages-design.md`, qui prévoyait plusieurs boîtes sans les détailler. Statut : en attente de l'accord de Marc sur la maquette.

## Intention

Marc a une boîte chez lui et une chez certains clients. Il veut les traiter au même endroit et voir d'un coup d'œil pour qui il écrit.

- **Mon activité** : une seule liste, toutes les boîtes, une couleur par boîte.
- **Un mandat** : sa boîte, et rien d'autre.

### Ce qui serait un échec

- Une réponse partie de la mauvaise adresse.
- Un mail d'un client visible depuis l'espace d'un autre.
- Une panne d'une boîte qui cache ou retarde les autres.

## Approches

| Approche | Pour | Contre |
| --- | --- | --- |
| Une boîte par espace, sans vue commune | La plus simple | Plusieurs endroits à surveiller. Écartée par Marc |
| **Une liste réunie à la lecture (retenue)** | Un seul endroit. Chaque boîte reste dans son espace, lue dans sa propre transaction, comme l'Inbox (`perimetre`, `listInbox`) | La page se fusionne à chaque lecture |
| Toutes les boîtes copiées dans Mon activité | Une seule requête | Casse l'isolement entre instances et relie les mails aux mauvaises fiches |

## Règles

1. **Une boîte appartient à un espace.** Copie, libellés, filtres, signatures, brouillons, fiches et originaux y restent. Rien ne change dans le schéma.
2. **Seule la lecture de la liste est commune.** `perimetre` donne les espaces : Mon activité et les mandats actifs ; un mandat ne reçoit que lui-même. Les démonstrations n'y entrent jamais.
3. **Tout le reste s'adresse à l'espace de la ligne** : ouvrir, classer, répondre, joindre, créer une tâche ou un rendez-vous, demander à Claude. L'écran appelle les routes existantes avec le `slug` de la ligne. L'adresse d'expédition découle donc de la conversation, elle n'est jamais devinée.
4. **La couleur ne porte jamais seule l'information** : le nom de la boîte est toujours écrit à côté.

## Écran, dans Mon activité

- **Colonne** : en tête, « Toutes les boîtes », puis chaque boîte avec sa pastille et ses non lus. Le choix fait partie de l'adresse (`?boite=`), donc Retour fonctionne.
- **Liste** : un trait de couleur à gauche de la ligne et le nom de la boîte en étiquette. Sur une seule boîte choisie, l'étiquette disparaît, le trait reste.
- **Libellés** : ceux de la boîte choisie. Sur « Toutes les boîtes », ceux de Mon activité, comme aujourd'hui ; un libellé choisi ne montre que sa boîte.
- **Conversation** : un bandeau « Boîte X, adresse ». Fiche, tâches et liens sont ceux de l'espace de la boîte.
- **Réponse** : « Vous écrivez pour X », l'adresse d'expédition, le cadre à la couleur de la boîte ; le bouton dit « Envoyer pour X ». Non modifiable : on répond depuis la boîte qui a reçu le mail.
- **Nouveau mail** : même bandeau, avec un choix de la boîte. Départ : la boîte affichée, sinon celle de Mon activité. En changer garde destinataires, objet, texte et pièces ajoutées, et prend la signature de la nouvelle boîte. Le brouillon change alors d'espace : créé dans le nouveau, puis retiré de l'ancien.
- **Sélection de plusieurs boîtes** : un geste part par espace, une seule annonce, une seule annulation. Si une boîte refuse, l'annonce dit laquelle ; les autres gardent leur geste. « Libeller » n'est proposé que pour une seule boîte.
- **Recherche du haut** : toutes les boîtes dans Mon activité ; la sienne dans un mandat.
- **Un même mail reçu dans deux boîtes** reste deux lignes, une par boîte.
- **Fraîcheur** : la plus ancienne des dates de relevé, avec le détail par boîte. Une boîte en panne se dit dans un bandeau à son nom ; les autres s'affichent normalement.
- Avec une seule boîte copiée, l'écran reste celui d'aujourd'hui.

Dans un mandat : l'écran actuel, sur sa boîte. Le renvoi vers Mon activité disparaît.

### Couleur d'une boîte

Celle que l'Inbox donne déjà au client : la couleur de son libellé si Marc en a choisi une, sinon celle de l'espace (`config.couleur`). Deux boîtes affichées ne portent jamais la même : la seconde prend la première couleur libre de la palette.

## Ce qui dépend du fournisseur

| | Infomaniak | Gmail |
| --- | --- | --- |
| Lire, chercher | oui | oui |
| Répondre, écrire | oui | oui, droit déjà accordé |
| Archiver, libeller, marquer lu | oui | non : l'OS n'a pas ce droit, le bouton dit d'aller dans Gmail |

Aucun droit Google supplémentaire n'est demandé : il imposerait une nouvelle vérification de l'application.

Les écritures gardent le double verrou par espace. Écritures coupées : on lit, on prépare, rien ne part, et l'écran le dit avant l'envoi.

## Première copie d'une boîte de mandat

Elle se lance depuis l'espace du mandat, jamais d'office. Une case est à cocher d'abord : « J'ai l'accord de ce client pour garder une copie de cette boîte dans l'OS ». Le serveur refuse la copie sans elle et l'inscrit au journal de l'espace.

Un espace sans copie ne change pas.

## Serveur

- `GET /mails` : pour chaque espace du périmètre dont la boîte est copiée, `pageMails` dans sa transaction avec le même repère de suite (date, identifiant), puis tri et coupe à 50. Le repère de la page fusionnée est sa dernière ligne. Chaque ligne porte `boite` (le `slug`). « En attente » garde son ordre par date de retour.
- `GET /mails/colonne` : compteurs additionnés, plus le détail par boîte.
- Paramètre `boite` facultatif, refusé (404) hors du périmètre.
- Les réserves `type !== 'propre'` de `routes`, `passage`, `reporter`, `originaux`, `envoi` et `claude.routes` deviennent « a une boîte copiée », hors démonstrations.
- Chaque boîte a sa propre pause en cas de panne : celle de `startOriginaux` est aujourd'hui commune.
- `purgeInstance` et l'effacement d'une copie retirent aussi les originaux du disque.
- Les réponses préparées par la routine d'un mandat vont dans sa boîte si elle est copiée (`deposerMailDuPilote` cherche déjà d'abord dans l'espace), sinon là où elles vont aujourd'hui.

## Hors périmètre

La seconde boîte personnelle de Marc, le changement de messagerie d'un client, les notifications LinkedIn et l'agenda des mandats.

## Livraisons

1. **Chaque boîte dans son espace** : copie avec accord, lecture, réponses, protections (pannes séparées, effacement complet).
2. **La liste commune** dans Mon activité : couleurs, choix de la boîte, lecture, réponse, gestes, recherche.
3. **Nouveau mail** : choix de la boîte d'envoi.

## Vérification

- Isolement : un mandat ne reçoit aucune ligne, compteur, recherche ou pièce d'un autre, même en demandant sa boîte par son nom.
- Expédition : réponse, transfert, réponse de Claude et brouillon repris partent de l'adresse de la conversation ; nouveau mail après changement de boîte.
- Pagination sur deux boîtes : ni trou ni doublon, mails à la même seconde compris.
- Gestes mêlés, refus d'une boîte sur deux, annulation.
- Une boîte en panne, une boîte sans copie, une boîte Gmail, écritures coupées.
- Purge d'un mandat : plus aucun original sur le disque, ceux des autres intacts.
- Accessibilité : nom de la boîte lu pour chaque ligne, contrastes AA des étiquettes sur les thèmes clair et sombre.
- Navigateur : 360, 768, 1280 et 1440 px, avec deux boîtes fictives.
