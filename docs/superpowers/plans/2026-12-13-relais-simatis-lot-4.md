# Relais SIMATIS, lot 4 : tâches confiées et messages. Plan de réalisation

**Goal:** la brique client reçoit les tâches confiées par SIMATIS OS, y répond, et échange des messages libres.

**Spec:** `docs/superpowers/specs/2026-12-13-relais-taches-messages-design.md`

Le travail se fait dans le dépôt privé `simatis-brique-client` (aucun changement de l'OS). Données fictives, aucun secret.

## Tâches

1. **Base** : tables `mission` (état, historique, résultat) et `message` ; migration d'une base existante.
2. **Missions** : réception (`mission`, `etat` annulé, notes), réponses (accepter, préciser, terminer, refuser, échouer, noter), liste ; mission close jamais rouverte ; réponse envoyée par la file du kit.
3. **Messages** : réception (hors enveloppes de profil), écriture, réponse, liste.
4. **Adaptation** : crochets facultatifs `missionRecue`, `messageRecu` ; CRM fictif qui les enregistre ; erreur de l'adaptation journalisée sans rien perdre.
5. **Réception et boucle** : `recevoir` aiguille `mission`, `etat`, `message` ; la brique expose les fonctions.
6. **Ligne de commande** : `missions`, `accepter`, `preciser`, `terminer`, `refuser`, `echouer`, `messages`, `ecrire`, `repondre` ; `etat` compte les missions ouvertes.
7. **Essai de bout en bout** : relais simulé puis vrai relais local, OS simulé avec le kit.
8. **Guide** : `docs/INSTALLATION.md` complété (tâches, messages, crochets).
