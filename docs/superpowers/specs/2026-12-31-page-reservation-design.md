# Page de prise de rendez-vous sur le site, sans Google

Conception acceptée par Marc le 31/12/2026. Suite de la sortie de Google : la page de réservation Google ne connaît plus l'agenda, et le site renvoie provisoirement vers le formulaire de contact.

## Intention

Un visiteur du site choisit une heure réellement libre et repart avec un rendez-vous confirmé, sans attendre une réponse de Marc. Marc retrouve ce rendez-vous dans son agenda et dans son Inbox, sans rien saisir.

## Ce que Marc a décidé

- Un seul type de rendez-vous : 15 minutes, en visio.
- Du lundi au vendredi, 9 h 30 – 12 h et 14 h – 17 h, hors jours fériés, avec la marge déjà réglée autour de ses rendez-vous (15 minutes par défaut).
- Au moins 24 heures à l'avance, jusqu'à trois semaines.
- Confirmation d'office. Une demande suspecte attend son accord.
- Pour annuler, le visiteur répond au mail.

## Approches

1. **Infomaniak seul.** Son agenda fait voter des personnes invitées une par une ; il n'ouvre pas de page à un inconnu. Écarté.
2. **Un service tout prêt (meetergo, Cal.com).** Rapide, mais rien n'indique qu'il lise les agendas reliés par un lien : il pourrait proposer une heure déjà prise. Un compte de plus aurait accès à l'agenda. Écarté.
3. **Une page du site alimentée par l'OS** (retenue). L'OS connaît déjà toutes les heures prises, écrit dans l'agenda et envoie les invitations.

## Comment ça marche

Le site ne peut pas joindre l'OS (réseau privé) : l'OS fait tous les appels, chaque minute, avec le jeton de relève existant.

1. **L'OS dépose les heures libres** sur le site : des instants, rien d'autre. Aucun titre, aucune heure prise.
2. **Le visiteur choisit** un jour, une heure, puis donne prénom et nom, entreprise, email, et s'il veut téléphone et message.
3. **Le site bloque l'heure** en une seule écriture : l'heure doit être dans la dernière liste déposée et n'être retenue par personne. Le second visiteur est prévenu tout de suite et choisit une autre heure.
4. **L'OS relève la demande**, relit tous les agendas qui comptent, écrit le rendez-vous, envoie l'invitation avec le lien de visio, et dépose une entrée dans l'Inbox.
5. **L'OS dépose la liste à jour, puis acquitte** : le site efface les données du visiteur. Dans cet ordre, l'heure n'est jamais proposée entre les deux.

### Où est gardé quoi

- Site : une base Cloudflare D1. Le KV actuel ne convient pas, une écriture peut mettre une minute à se voir ailleurs. Deux tables : la dernière liste déposée, et les demandes en attente avec une contrainte d'unicité sur l'heure.
- OS : aucune nouvelle table. L'entrée d'Inbox (`site`, `rdv:<id>`) dit qu'une demande est traitée ; l'identifiant de la demande est aussi celui de l'événement. Un passage interrompu recommence sans doubler le rendez-vous, et le mail part dans la même transaction que l'entrée.

### Ce que l'OS décide pour chaque demande

| Situation | Suite |
|---|---|
| Heure libre, demande normale | Rendez-vous écrit, invitation envoyée, entrée « Rendez-vous pris sur le site » |
| Heure prise entre-temps | Mail au visiteur avec le lien pour choisir une autre heure, entrée dans l'Inbox |
| Suspecte | Proposition à valider dans l'Inbox avec les raisons ; l'heure est retenue 24 heures. Valider confirme, écarter libère l'heure sans mail |
| Agenda pas relu depuis plus d'une heure, écriture refusée ou coupée, boîte mail débranchée | La demande reste sur le site, l'heure retenue, nouvel essai chaque minute. Après 30 minutes, une entrée prévient Marc |
| L'heure est à moins d'une heure ou passée, ou l'adresse est inutilisable | Rien n'est écrit ni envoyé, une entrée demande à Marc de rappeler |

Est suspecte une demande que le filtre du formulaire de contact signale (lien, adresse jetable, domaine inhabituel), une personne qui a déjà réservé un rendez-vous à venir par la page, ou toute demande au-delà de cinq en 24 heures.

« Heure prise » veut dire un vrai chevauchement : la marge sert à proposer, pas à refuser.

Valider une demande suspecte suit les mêmes règles. Si l'écriture échoue à ce moment-là, une nouvelle proposition remplace la première, avec la raison : le site a déjà effacé ses données, la demande ne doit pas se perdre.

Un passage interrompu après l'écriture dans l'agenda se termine au suivant : le rendez-vous qui porte l'identifiant de la demande ne la gêne pas, et la confirmation part.

### Ce qui compte comme pris

- La règle des heures déjà proposées par l'OS dans les mails : tout événement noté « occupé » dans un agenda coché, y compris les créneaux que Marc se réserve (« B - Marc », « V - Marc »).
- Une journée entière de congé ou d'absence dans un agenda de Marc, même notée « disponible » : c'est ce que les calendriers mettent d'office, et la page confirmerait un rendez-vous pendant ses congés.
- Les heures des demandes suspectes en attente.

### Quand la page se ferme

Elle propose le formulaire de contact à la place des heures si :
- la page est éteinte dans l'OS, ou les écritures réelles sont coupées ;
- un agenda qui compte n'a pas été relu depuis plus d'une heure ;
- l'OS n'a rien déposé depuis plus de 30 minutes ;
- il ne reste aucune heure.

## L'interrupteur

Dans Paramètres > Connexions > Agenda de l'espace « Mon activité » : « Page de rendez-vous du site ». Éteinte par défaut. Allumée, elle dit combien d'heures sont proposées et depuis quand, ou ce qui l'empêche. C'est le second verrou, avec `REAL_WRITES` et les écritures réelles de l'espace.

Éteindre la page n'annule pas une demande déjà déposée : elle est traitée normalement si les écritures sont permises.

## Le rendez-vous

- Titre selon la nomenclature : « V - Entreprise x SIMATIS - Échange de 15 minutes ».
- Une salle kMeet propre à chaque rendez-vous.
- Le téléphone et le message du visiteur sont dans la description.
- Le mail salue par le prénom seul, donne le jour et l'heure, et dit de répondre pour changer.

## La page

- `/rendez-vous`, dans le style du site, utilisable au téléphone et au clavier.
- Les jours sur trois semaines, ceux sans heure libre inactifs ; puis les heures du jour choisi, matin et après-midi. « Heure de Paris » est écrit.
- Mêmes protections que le formulaire de contact : Turnstile, champ piège, consentement.
- Après l'envoi : le jour et l'heure retenus, et « l'invitation arrive par mail dans quelques minutes ». La page ne dit pas « confirmé » : c'est l'OS qui confirme. Elle dit aussi quoi faire si rien n'arrive.
- Le même formulaire renvoyé (double clic, réponse perdue) ne fait qu'une demande.

## Les liens

- Le bouton « Demander un rendez-vous » de la page de contact et `DEMANDER_RDV` (mails de l'OS) mènent à la page.
- Le choix « Échange de 15 minutes » du formulaire reste : c'est le recours quand la page est fermée.
- Politique de confidentialité : dire qu'une réservation en ligne est confirmée automatiquement, et que ses données transitent par le site comme celles du formulaire. La phrase « Chaque réponse est relue et envoyée par Marc Tabouret » deviendrait fausse.

## Hors du chantier

- Annuler ou déplacer depuis la page.
- Plusieurs types ou durées, réglage des plages dans l'OS (constantes du code).
- Créer d'office un contact : l'Inbox le permet déjà.
- Les boutons « Demander un échange de 15 minutes » du Test de VMA : inchangés.

## Limite connue

Les agendas reliés par un lien ne sont relus que toutes les trente minutes pour proposer les heures ; ils sont relus une fois de plus juste avant de confirmer. Si leur fournisseur met lui-même du temps à publier un changement derrière ce lien, l'OS ne peut pas le savoir.

## Mise en ligne, seulement sur accord de Marc

1. Créer la base D1, puis publier le site : la page est fermée et renvoie au formulaire.
2. Merger et déployer l'OS.
3. Marc allume la page, puis fait un essai réel.

Le site n'est pas dans git. Le travail se fait dans une copie, pour qu'aucune publication du site par une autre session n'emporte une page inachevée.
