# Relais SIMATIS, lot 3 : la brique client

Date : 12 décembre 2026. État : **approche validée par Marc le 12 décembre 2026** (approche A, dépôt privé séparé). Complète `2026-11-28-relais-simatis-design.md` (lots 1 et 2 livrés).

## Intention

Un client relié au relais de SIMATIS doit pouvoir faire tourner chez lui un petit programme qui garde son CRM synchronisé avec l'instance de SIMATIS OS dédiée, sans que son CRM ouvre un accès entrant. Le programme se recopie d'un client à l'autre : seule la couche qui lit et écrit le CRM du client change.

## Approches

| Approche | Principe | Pour | Contre |
| --- | --- | --- | --- |
| **A. Service autonome + couche d'adaptation (retenue)** | programme Node qui porte tout le protocole ; le CRM du client n'est connu que par une interface courte | se recopie tel quel ; testable de bout en bout avec un CRM fictif | un processus de plus chez le client |
| B. Bibliothèque seule | le client appelle les fonctions depuis son CRM | rien à héberger | chaque client refait la boucle, la file d'envoi et la reprise sur panne |
| C. Réécriture dans le langage du client | le protocole est du HTTP et du JSON | un seul système chez le client | le kit et la fusion à réécrire sans pouvoir les tester sur le CRM réel ; rien à recopier ailleurs |

## Décisions

- **Dépôt** : privé, séparé (`SIMATIS-Admin/simatis-brique-client`), TypeScript, Node 22.13 ou plus. Il dépend du kit `os-agents-relay` à la même version que l'OS. Aucune donnée réelle dans ses tests ni dans ses exemples.
- **Ce que le kit fournit déjà** et que la brique n'écrit pas : client HTTP du relais, relève avec acquittement, file d'envoi avec reprise, découpage des lots, `difference`, `retenir`, `fusionner`.
- **Ce que la brique écrit** : l'inscription par lien d'invitation, une base SQLite locale (nœud, état échangé fiche par fiche, correspondance référence ↔ identifiant local, file d'envoi, enveloppes vues, journal), la boucle (relève toutes les 60 s, envoi), l'instantané initial, la passe complète quotidienne, la réception, l'interface d'adaptation et une ligne de commande (`connecter`, `demarrer`, `etat`).
- **Interface d'adaptation** (la seule partie propre à un CRM) : lister les fiches d'un objet modifiées depuis une date, lire une fiche, lister les identifiants existants (pour repérer les suppressions), créer, modifier, lire les étapes du pipeline, recevoir une demande de suppression, recevoir un signalement de conflit. Les liens y sont des identifiants locaux : la brique les traduit en références `<nœud>/<id>`. Une version fictive en SQLite sert aux tests.
- **Règles de la spec reprises** : les données vivent chez le client ; le client envoie ses propres étapes de pipeline (l'OS ne lui envoie pas les siennes) ; jamais de suppression automatique (la demande est transmise à l'adaptation et la fiche est détachée du partage) ; en cas de conflit la modification la plus récente gagne et l'adaptation en est informée ; l'adresse du relais vient du lien d'invitation, jamais d'une constante ; les enveloppes de missions et de messages ne sont ni traitées ni perdues (rangées au journal, lot 4).
- **Choix de Claude** : les fiches venues de l'OS ne reviennent jamais à l'OS (l'état échangé le garantit) ; une fiche refusée par le format `crm/1` est ignorée et journalisée sans bloquer les autres ; un objet peut être exclu du partage dans la configuration (tout est partagé par défaut) ; une panne du relais ne fait rien perdre (reprise du kit).

## Hors périmètre

Tâches confiées et messages (lot 4), documents (lot 5), couche d'adaptation réelle du CRM d'un client (elle attend son tableau de correspondance), hébergement chez le client, chiffrement de bout en bout.

## Fini quand

Avec un CRM fictif et un OS simulé reliés par un relais : une affaire modifiée d'un côté apparaît de l'autre, et inversement ; une fiche supprimée d'un côté est demandée, jamais effacée ; un conflit est signalé ; une panne du relais ne perd rien ; un guide d'installation existe pour le client.
