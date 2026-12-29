# Cockpit : tâches anciennes, semaine et Cockpit des clients

Quatrième et dernière livraison de la proposition acceptée le 28 décembre. La maquette cliquable est validée par Marc ; elle reste hors du dépôt. Suite de `2026-12-28-cockpit-nouvel-ecran-design.md`.

## Intention

Que la liste du jour ne contienne que le travail du jour. Aujourd'hui :

- les tâches repoussées en bloc reviennent toutes le même jour : relances à froid, contacts à relancer et vraies tâches mêlés ;
- la semaine ne connaît que les actions des plans : ni les tâches ordinaires, ni les rendez-vous, ni les congés ;
- le Cockpit d'un client a gardé l'ancien écran, et ne dit rien de son plan d'action.

Ce qui serait un échec : une tâche perdue, une tâche comptée comme faite alors qu'elle ne l'est pas, une semaine qui dit autre chose que le Cockpit, un message parti à un client sans avoir été lu.

## Un principe commun : mettre de côté

« Mettre de côté » retire la date d'une tâche, dans l'OS seul. Elle quitte le Cockpit, les compteurs et les routines, et reste dans Tâches, sous « Sans échéance ». Rien n'est supprimé, rien n'est compté comme fait, et le geste s'annule. La maquette disait « Abandonner » : une vraie suppression ne laisserait aucune trace dans la fiche du contact.

## 1. Trier les tâches anciennes

Une page, `#/<mon activité>/cockpit/trier/anciennes`, ouverte depuis « Plus » et depuis une ligne sous « À faire vous-même » quand cinq tâches au moins sont concernées.

Le tri se fait pour un **jour de référence** : aujourd'hui, ou le prochain jour travaillé si Marc est en congé. Il range ce qui est échu ce jour-là en trois décisions, chacune absente si elle est vide.

| Décision | Ce qu'elle regroupe | Le bouton |
| --- | --- | --- |
| Relances à froid | les rappels créés par la prospection à froid | « Rendre à la campagne » : mises de côté. La campagne garde le mail et le lien ; l'envoi ferme la tâche |
| Contacts à relancer | plus de personnes que Claude n'en prépare en un jour | « Étaler » : autant par jour que la routine en prépare, les affaires avancées d'abord, sur les jours travaillés |
| À regarder | le reste, si la date est dépassée de plus de 7 jours, ou si la tâche a plus de 30 jours et a déjà été repoussée | « Les passer en revue » : garder pour le prochain jour travaillé, fait, ou mettre de côté |

- Une relance déjà rédigée, ou dont le mail attend dans une campagne de relance, n'est pas à trier : elle est dans « À valider ».
- Les tâches d'une même personne partent le même jour. Un jour qui a déjà ses relances n'en reçoit que ce qui lui manque.
- Le serveur refait le tri au moment du geste : l'écran n'envoie pas de liste périmée.
- Chaque décision s'annule tant que la page est ouverte.

**Conséquence dans le Cockpit** : le lot « campagne » se compte dans la campagne, plus d'après ses tâches. Sans quoi une relance rendue disparaîtrait de « À valider ».

## 2. Ma semaine

Une page, `#/<mon activité>/cockpit/semaine/<lundi>`, qui remplace la fenêtre « Planifier la semaine ».

- **Cinq colonnes**. Chaque jour montre ses rendez-vous, ses tâches et « 2 h 05 prévues sur 5 h 40 libres », en rouge au-delà. Un congé est en pointillés et ne reçoit rien ; un jour passé non plus.
- **Une seule liste, deux vues** : ce sont les tâches ouvertes du Cockpit, lues en direct dans tous les espaces, plus les actions des plans que l'OS propose. Les mails à écrire ou à relire d'un jour tiennent sur une ligne, avec leur durée : ils ne se déplacent pas un par un.
- **La proposition** : une tâche reste à sa date si elle y tient ; sinon elle glisse au jour suivant qui a de la place, à défaut au plus proche avant. Une tâche à heure fixée ne bouge pas. Une tâche en retard va au premier jour possible. Faute de place partout, elle garde sa date et le jour s'affiche trop chargé. Les actions des plans prennent la place qui reste, comme aujourd'hui.
- **Avant la validation**, déplacer ne change que l'écran. « Valider la semaine » écrit les dates et crée les tâches des plans, en une fois. **Après**, un déplacement s'écrit tout de suite et s'annule. Une action remise dans la semaine devient une tâche : « Pas cette semaine » la retire.
- Seul ce qui change de jour part à la validation : une date modifiée ailleurs entre-temps n'est pas écrasée. Après un refus, la semaine se relit et garde les choix qui tiennent encore.
- Un point de pilotage ou une mission encore ouverts et datés ne se proposent pas deux fois ; mis de côté, ils se reproposent et la même tâche reçoit son nouveau jour.
- « Pas cette semaine » met une tâche de côté ; une action de plan n'est pas créée. La note du bas les liste, avec un bouton pour les remettre, et garde le message de report à copier pour le client.
- Sans lundi dans l'adresse : la semaine en cours s'il lui reste un jour travaillé après aujourd'hui, sinon la suivante. Un lien mène à l'autre.

Les tâches ordinaires ne sont pas enregistrées dans la proposition : elles sont relues à chaque affichage. Une tâche cochée ailleurs ne peut donc pas y rester.

## 3. Le Cockpit d'un client

Même en-tête, une phrase et un bouton, à la place de l'ancien écran, pour un mandat comme pour un prospect.

**La phrase**, dans cet ordre : un rendez-vous avec ce client dans la journée (« Comité commercial à 14 h », « Ouvrir la fiche ») ; des actions du plan en retard ; quelque chose à valider ; des tâches du jour ; sinon « Rien ne vous attend chez <client> ». La sous-phrase donne le deuxième sujet.

**À gauche**

- « Plan d'action », s'il y en a un de validé : les actions en retard d'abord, puis celles en cours ou à venir dans le mois, cinq au plus. Chacune dit qui la tient et sa date, ou ses jours de retard. « Relancer <prénom> » si elle est tenue par quelqu'un du client et qu'elle est en retard ou bloquée, « Ouvrir » sinon. « Voir le plan » mène au plan.
- « À valider » : les lots de cet espace, par la même règle que dans Mon activité.
- « À faire vous-même » : les tâches de cet espace, avec leur case et leur lien.

**À droite**

- « Depuis le début du mandat » : actions terminées, et jusqu'à trois indicateurs du plan avec leur jauge.
- « Prochaines dates » : rendez-vous et jalons, quatre au plus.

« Plus » garde tout ce qu'offrait l'écran : État commercial, Relances, Activité récente, Prospection du jour, Enregistrements, et les contacts qui ont répondu. Les relances du client se déroulent une à une dans son espace, comme dans Mon activité.

Ses rendez-vous viennent de l'agenda du pilote : son nom y figure, un de ses contacts y est invité, ou ils ont été créés dans son espace. Un titre qui nomme un autre client l'emporte sur ses invités, et un nom plus long (« Alpha Conseil ») n'est pas « Alpha ». Un rendez-vous dont l'OS n'a pas encore la fiche (au-delà de deux semaines, ou plus de deux heures) se lit sans lien. Une démonstration ne voit que son propre agenda.

**« Relancer <prénom> »** ouvre un message prêt, écrit par l'OS et modifiable, à copier. L'OS n'envoie rien.

## Données

Aucune migration. Une date vide suffit pour « mettre de côté », et la date d'origine revient en annulant.

## Approches écartées

- **Une colonne « abandonnée »** : plus fidèle au mot de la maquette, mais il faudrait revoir chaque compteur, et deux autres chantiers écrivent des migrations en ce moment.
- **Trier tout seul, sans demander** : l'OS déplacerait des tâches dans le dos de Marc.
- **Enregistrer les tâches ordinaires dans la semaine** : deux listes à tenir d'accord.
- **Garder la semaine dans une fenêtre** : cinq colonnes n'y tiennent pas, et Retour quitterait le Cockpit.

## Livraisons

1. Trier les tâches anciennes.
2. Ma semaine.
3. Le Cockpit d'un client.

## Vérification

Tests d'abord, pour les règles puis pour l'écran. Contrôle dans le navigateur sur données fictives à 360, 768, 1 280 et 1 512 px, au clavier, contrastes mesurés. `npm run verify` vert. Aucun mail ni message réel n'est envoyé par l'agent.
