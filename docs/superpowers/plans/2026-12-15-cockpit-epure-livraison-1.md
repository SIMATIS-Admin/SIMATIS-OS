# Cockpit épuré, livraison 1 : plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** remplacer l'écran du cockpit de Mon activité par « J'ai devant moi » et trois colonnes, avec un temps disponible juste.

**Architecture:** la réponse de `GET cockpit/jour` gagne un champ `selection` (candidats triés, carte en cours, faits, agenda classé). L'écran applique le temps choisi avec une fonction pure. Le placement horaire existant reste calculé mais n'est plus affiché ; il sera retiré à part après l'essai réel.

**Tech Stack:** Fastify, Drizzle, React, Vitest. Aucune dépendance ajoutée.

**Spec:** `docs/superpowers/specs/2026-12-15-cockpit-epure-design.md`

## Global Constraints

- Français à l'écran, données fictives, aucune écriture Google.
- Durées : mail 5, appel 10, sujet 5, autre tâche 30. Cinq cartes au plus. Le cockpit d'un mandat ne change pas.
- Prénom du pilote : variable `COCKPIT_PRENOM` (défaut « Marc »), passée par `compose.yaml` et `.env.example`.

## Review Focus

- Vacances scolaires ou absence d'un tiers dans l'agenda : la journée reste ouverte (tâche 1).
- Rendez-vous qui commence pendant que la page est ouverte : la borne se recalcule sans recharger (tâche 4).
- Case cochée alors que HubSpot est en simulation : la tâche est faite dans l’OS, et l’écran dit que HubSpot n’a pas été modifié (tâche 5).
- Carte en cours cochée ou supprimée ailleurs : elle disparaît d'« En cours » (tâche 3).
- Double clic sur « Commencer » ou « Terminé » : une seule action (tâche 5).

## Tâches

### 1. Classer l'agenda — `src/cockpit/agenda.ts`

`classerEvenement(e: {titre; journee}, prenom: string): { genre: 'presence'|'reserve'|'off'|'ignore'|'rdv'; theme?: 'commerce' }`, `estJourOff(evenements, jour, prenom): boolean`, `prochainJourTravaille(jour, evenements, prenom): string`.
Tests : chaque ligne du tableau de la spec, accents et casse, « V - Marc x Client », « B - Marc - Commerce », fin de journée entière exclue, week-end.

### 2. Trier les candidats — `src/cockpit/selection.ts`

`trierCandidats(e): Candidat[]` selon les sept rangs. Changer les durées d'usage dans `classerTache`. La capacité de la semaine (`semaine-service.ts`) ignore les créneaux réservés et vaut 0 un jour off.
Tests : un cas par rang, mail en retard après une tâche validée, séance en retard de rythme.

### 3. Servir et enregistrer — migration, `jours.ts`, `service.ts`, `routes.ts`, `crm/taches.ts`

Colonnes `en_cours` et `seances_faites_at` sur `cockpit_jours`. Routes : `POST jour/en-cours`, `POST jour/duree`, `POST jour/reporter` (un lot de tâches), `POST jour/reporter/annuler`. `updateTache` accepte une durée seule avec `localSeul`.
Tests de routes : une seule carte en cours, carte inconnue refusée, carte finie retirée, durée d'une tâche HubSpot sans écriture HubSpot, report qui saute un jour off, annulation qui rend la date d'origine, faits du jour.

### 4. Remplir le temps — `web/src/pages/cockpit/temps.ts`

`fenetre(agenda, heures, maintenant)` et `remplir(candidats, minutes, pris)`.
Tests : rendez-vous dans un créneau réservé, pendant un rendez-vous, après les heures, cinq cartes, urgence écartée signalée, tâche en cours déduite.

### 5. Le nouvel écran — `web/src/pages/cockpit/Aujourdhui.tsx`, `Carte.tsx`, `Cockpit.tsx`, `cockpit-jour.css`

Remplace `Journee.tsx` et `Maintenant.tsx`. Tests d'écran pour chaque état de la spec, l'annulation, la simulation, le menu « Plus » et le clavier.

### 6. Vérifier et livrer

`npm run verify`, navigateur à 375, 768 et 1280 px dans les quatre ambiances, contrastes mesurés, revue indépendante, PR, CI verte, merge, déploiement, second cerveau.
