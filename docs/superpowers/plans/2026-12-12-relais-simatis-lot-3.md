# Relais SIMATIS, lot 3 : la brique client. Plan de réalisation

**Goal:** un dépôt privé `simatis-brique-client` dont le programme garde un CRM client synchronisé avec son instance SIMATIS OS par le relais.

**Spec:** `docs/superpowers/specs/2026-12-12-relais-brique-client-design.md`

## Contraintes

- Tout nom, toute valeur de test est fictif. Aucun secret commité (le secret du nœud vit dans le dossier de données, ignoré par git).
- Chaque tâche arrive avec ses tests, lancés avant le commit (`npm test` : types et tests).
- Le contrat du relais et le profil `crm/1` ne changent pas : on utilise le kit tel quel.

## Tâches

1. **Socle** : dépôt, TypeScript, Vitest, dépendance au kit, configuration (`Config`), base SQLite (`node:sqlite`) avec les tables nœud, partages, vus, sorties, journal.
2. **Stockage du kit** : `Stockage` sur SQLite (déjà vu, file d'envoi, report).
3. **Interface d'adaptation + CRM fictif** : types `Adaptateur`, `FicheClient` ; adaptateur fictif en SQLite pour les tests.
4. **Connexion** : `connecter(lien, nom)` par `client.rejoindre`, enregistrement du nœud et de la connexion ; refus clair d'un lien invalide ou d'une seconde connexion.
5. **Envoi** : `synchroniser` : pipeline du client, instantané initial paginé, différences depuis la dernière passe (marge de 5 min), passe complète quotidienne, liens traduits en références, suppressions détectées, objets exclus.
6. **Réception** : `recevoir` : fusion (`fusionner`), création, modification, liens, suppression demandée (fiche détachée), conflit signalé, ignorés journalisés ; enveloppes de missions et de messages rangées au journal ; avis de connexion coupée.
7. **Boucle et ligne de commande** : `passe`, `demarrer` (60 s, arrêt propre, erreurs passagères du relais sans plantage), commandes `connecter`, `demarrer`, `etat`.
8. **Essai de bout en bout** : relais simulé du kit, CRM fictif, OS simulé qui parle `crm/1` ; scénarios de la section « Fini quand » de la spec.
9. **Guide d'installation** : `docs/INSTALLATION.md` du dépôt de la brique, pour la personne qui installe chez le client.
