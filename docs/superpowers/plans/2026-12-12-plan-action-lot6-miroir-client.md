# Plan d'action, lot 6 : le miroir chez le client (moitié OS)

**But.** Un client dont le CRM est relié à l'instance par une connexion de type « client » reçoit son plan par le relais, personne par personne, et renvoie par le même chemin les avancements et les propositions de date. Marc décide dans l'Inbox ; la décision revient dans la copie du client.

**Périmètre.** Moitié OS seulement. Le module qui affiche le plan dans le CRM du client dépend de la brique client du relais (lot 3, en cours dans une autre session) et de la couche d'adaptation du CRM de chaque client : il n'existe pas encore. Ce lot livre ce que l'OS envoie et reçoit, un format décrit pour la brique, et des essais avec un relais simulé et un faux CRM client.

**Spec.** `docs/superpowers/specs/2026-12-10-plan-action-design.md`, section « Miroir chez le client ». Réutilise le lot 7 (`2026-12-12-plan-action-lot7-mode-degrade.md`) : même contenu par personne, mêmes droits, mêmes retours, autre moyen de transport.

## Décisions

1. **Même accès, autre canal.** Un accès (`plan_acces_externes`) gagne `canal` (`site` par défaut, `relais`), `partenaire_id` et `ref_client` (identifiant de la personne dans le CRM du client, saisi par Marc tant que la brique ne le fournit pas). Tout ce que fait le lot 7 (états, empreinte du contenu, révocation, expiration, journal des retours, Inbox) s'applique tel quel. Dans une instance reliée au CRM de son client (connexion `client` active), tout nouvel accès est de canal `relais` ; ailleurs, `site`.
2. **Aucune modification du kit ni du relais.** Le kit `os-agents-relay` est un dépôt tiers figé. Le profil « plan » voyage dans un message libre existant (`type: 'info'`) : `metadata.profil = 'plan/1'`, un texte d'une ligne pour l'humain, et une partie `data` qui porte le contenu. Les CRM qui ne connaissent pas ce profil le rangent comme un simple message.
3. **Un instantané par personne, découpé.** À chaque changement du contenu (même empreinte que le site), l'OS renvoie le plan de la personne en entier, en parties de 120 Ko au plus (limite du relais : 256 Ko). Le client remplace sa copie quand toutes les parties d'un instantané sont arrivées. Pas de différentiel dans ce lot : un plan ne pèse que quelques dizaines de Ko.
4. **Le filtre se fait avant l'envoi** (réponse à la question laissée ouverte par la spec) : les parties ne contiennent que `contenuPourActeur`, jamais une note privée ni une action hors du périmètre de la personne.
5. **Retrait.** Accès révoqué, expiré, plan clos : message `retrait` ; le client efface sa copie.
6. **Retours.** Message `retour` du client : `{ id (unique, fixé par le client), planId, personne (ref_client), recuLe, type, actionId, … }`. L'OS retrouve l'accès par (connexion, `ref_client`, plan), applique les mêmes vérifications de droits que pour le site, puis la même clé de déduplication (accès, id). Une personne inconnue ou un plan inconnu est journalisé, jamais appliqué.
7. **Décision de Marc.** Déjà couverte : les propositions et leur issue font partie du contenu de la personne ; la décision change l'empreinte, donc l'instantané repart.
8. **Verrous.** Envoi réel seulement avec le double verrou (variable serveur + interrupteur de l'espace) ; sinon l'accès passe « à blanc », comme pour le site.
9. **Cadence.** La passe des accès (publication, retraits) tourne toutes les 5 minutes même sans site relié ; la relève du site ne tourne que si le site est configuré. Les retours du relais arrivent par la relève des partenaires (toutes les 60 s). Les messages partent par la boîte d'envoi existante.

## Tâches (chaque tâche : tests d'abord, puis code, `npm run verify` avant commit)

1. **Schéma et création d'un accès par le relais.** Migration (3 colonnes) ; `creerAcces` accepte `refClient` et choisit le canal ; refus clair si la connexion client n'est pas active ou si `refClient` manque.
2. **Le profil `plan/1`.** `src/plan-action/miroir.ts` : construire les messages d'un instantané (découpage), message de retrait, lecture et validation d'un retour reçu. Constantes du profil.
3. **Publication par le relais.** `publierInstance` traite les accès `relais` : dépôt des parties dans la boîte d'envoi, état, empreinte, retrait, mode à blanc.
4. **Réception des retours.** `traiterEnveloppe` reconnaît `plan/1` ; extraction de la logique commune avec la relève du site ; retours appliqués, propositions dans l'Inbox, doublons ignorés, inconnus journalisés.
5. **Cadence.** La minuterie des pages démarre sans site relié ; la relève du site devient facultative.
6. **API et écran Partage.** L'état du partage dit le canal ; le formulaire demande l'identifiant chez le client ; pas de lien en canal `relais` ; état « envoyé au CRM du client ».
7. **Fiche du format** `docs/PROFIL-PLAN-RELAIS.md` et mise à jour de `docs/EXPLOITATION.md`.

## Hors périmètre

Le module d'affichage chez le client, l'adaptation d'un CRM réel, la liste automatique des utilisateurs du client (la brique la fournira), les tâches du plan envoyées dans le CRM du client (lot 4 du relais), le différentiel.
