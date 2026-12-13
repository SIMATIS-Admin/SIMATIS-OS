# Relais SIMATIS, lot 4 : tâches confiées et messages

Date : 13 décembre 2026. État : **lot demandé par Marc le 13 décembre 2026** (« Oui, lot 4 relais ») ; les choix de conception ci-dessous sont ceux de Claude, à corriger si besoin. Complète `2026-11-28-relais-simatis-design.md` et `2026-12-12-relais-brique-client-design.md`.

## Intention

Marc confie une tâche à un client par le relais, le client l'accepte, demande une précision, la termine ou la refuse, et Marc voit le retour dans l'Inbox de l'instance. Marc et le client s'écrivent aussi des messages libres, dans les deux sens.

## Ce qui existe déjà côté OS (réutilisé tel quel)

`src/partenaires/service.ts` envoie une mission (`confier_mission`), reçoit les états (`recevoirEtat` : historique, dépôt dans l'Inbox « mission faite », « demande une précision »…), envoie et reçoit des messages libres, tient `missions` et `messages_partenaires`. Rien n'y dépend du mode de la connexion : une connexion de type client s'en sert déjà. **Aucun changement dans l'OS pour ce lot.** Le déclencheur depuis le cockpit (lot 3b) viendra ensuite.

## Ce que le lot ajoute : la brique client

- **Missions reçues** : l'enveloppe `mission` est rangée dans la base de la brique (titre, consigne, contexte, état `submitted`), une seule fois même si elle revient. L'adaptation en est prévenue (`missionRecue`, facultatif) pour l'afficher chez le client ou en faire une tâche de son CRM.
- **Réponses du client** : accepter (`working`), demander une précision (`input-required`), terminer (`completed`, avec un message et un lien éventuel), refuser (`rejected`), déclarer un échec (`failed`). Chaque réponse part par la file d'envoi du kit (même reprise sur panne). Une mission close (faite, refusée, échouée, annulée) ne se rouvre pas ; une précision de SIMATIS OS (note sur la mission) revient dans son historique.
- **Annulation par l'OS** : un état `canceled` venu de SIMATIS OS ferme la mission et prévient l'adaptation (`missionMiseAJour`, comme pour une précision) ; tout autre état venu de l'OS, ou pour une mission inconnue, est journalisé sans effet.
- **Messages libres** : reçus et rangés (type, sujet, texte, message auquel ils répondent), l'adaptation en est prévenue (`messageRecu`, facultatif) ; le client en écrit et y répond. Un message ne se modifie pas une fois parti.
- **Accès** : fonctions de la brique (`missions`, `accepter`, `preciser`, `terminer`, `refuser`, `echouer`, `noter`, `messages`, `ecrire`) et commandes de la ligne de commande (`taches`, `accepter`, `terminer`, `messages`, `ecrire`…). Elles marchent pendant que le service tourne : la réponse attend dans la file d'envoi et part à la passe suivante. **L'écran dans le CRM du client** (liste des demandes reçues, boutons) est la couche d'adaptation de chaque client : la brique en fournit toute la logique.
- **Enveloppes de profil** (messages portant un `profil` dans leurs métadonnées, comme le miroir du plan d'action, lot 6 du plan) : toujours rangées au journal, pas dans le fil des messages.

## Hors périmètre

Les demandes du client vers Marc (missions envoyées par le client) ; les documents (lot 5) ; le déclenchement depuis le cockpit (lot 3b) ; la bascule d'Alpes IA (lot 2 bis) ; l'écran dans un CRM réel ; le chiffrement de bout en bout.

## Choix de Claude

États comme dans le kit (A2A) sans en inventer. Un client peut passer d'un état ouvert à n'importe quel autre état ouvert ou final. Les enveloppes d'une autre connexion que celle de la brique sont ignorées et journalisées. Une adaptation qui plante dans `missionRecue` ou `messageRecu` ne fait pas perdre la mission ou le message : ils sont déjà rangés, l'erreur est journalisée.

## Fini quand

Avec un OS simulé, un relais simulé et un CRM fictif : une mission envoyée par l'OS arrive chez le client ; acceptée, précisée, terminée ou refusée, l'état revient à l'OS avec son message et son résultat ; une annulation de l'OS ferme la mission ; un message écrit d'un côté arrive de l'autre et une réponse porte l'identifiant du message répondu ; une panne du relais ne perd ni mission, ni réponse, ni message. Même parcours vérifié sur le vrai code du relais lancé en local.
