# De vraies relances, par petits lots : plan

**But :** chaque relance ouverte par Marc a son mail, sa raison et des créneaux encore libres.

**Conception :** `docs/superpowers/specs/2026-12-28-vraies-relances-design.md`

**Règles :** tests avant le code ; données fictives ; aucune migration ; aucun envoi sans Marc ; textes en français simple.

## Partie 1 : créneaux et relances de campagne (`feature/relances-campagne`)

- [x] **1. Lire les créneaux d'un mail.** `src/mail/creneaux-cites.ts` : `libelleCreneau(d)`, `creneauxCites(html, reference)`, `creneauPasse(html, maintenant)`, `remplacerCreneaux(html, libelles)`. Tests : ligne seule ou phrase, `:` et `h`, « 1er », passage d'année, jour de la semaine qui ne tombe pas à cette date.
- [x] **2. Refuser l'envoi d'un créneau passé.** `envoyerMailRelance` refuse en nommant le créneau ; `finaliserCampagne` laisse le mail dans la campagne avec une note. La fenêtre de relance affiche le motif du serveur et garde les puces.
- [x] **3. Renouveler les créneaux des mails en attente.** `src/prospection/creneaux-frais.ts` : `renouvelerCreneaux(db, instance, deps, maintenant)`, sur les brouillons de campagne en relecture et les propositions `email.brouillon`. Passage toutes les 30 minutes dans `src/app.ts`. Rien à renouveler : l'agenda n'est pas lu.
- [x] **4. Donner à Claude les mails précédents** d'un contact à froid (`campagne_contexte`, `mailsPrecedents`).
- [x] **5. Relier un mail à froid à sa tâche.** `relierTachesFroides(tx)` à la création d'un lot et au passage régulier ; un nom en double n'est pas relié.
- [x] **6. La carte « Relire N relances de campagne »** dans le Cockpit (`selection.ts`, `service.ts`, `temps.ts`, `Carte.tsx`), qui ouvre la campagne.

## Partie 2 : le lot de la routine (`feature/relances-lot`)

- [x] **7. Choisir le lot.** `src/routines/lot-relances.ts` : `lotDeRelances(tx, {max, retardMaxJours, jour})` → `{personnes, enAttente, restantes}` ; outil `lot_relances` ; `prealable` ne lance rien quand le lot est vide.
- [x] **8. Rendre un mail avec sa raison.** Outil `proposer_relance`, distinct de `proposer_brouillon` : `raison`, `tacheIds` posés par l'OS ; un seul mail en attente par adresse ; pas d'entrée d'Inbox quand une tâche le porte ; une réponse se périme au bout de quatorze jours.
- [x] **9. Rendre « ne pas relancer ».** Type `relance.ecartee` (`reporter` à une date, ou `clore`), outil `ne_pas_relancer`.
- [x] **10. Le Cockpit** : relances prêtes d'abord, les autres dans « Plus tard » quand la routine est active, bouton pour lancer la routine.
- [x] **11. La fenêtre de relance** : raison, et les trois gestes d'un « ne pas relancer ».
- [x] **12. La routine** : skill `relance-quotidienne` (poste et second cerveau), méthode fournie dans Mon activité seulement, liste d'outils fermée.

## À éprouver en particulier

1. Marc reste absent dix jours : aucun mail en double, aucun créneau passé, la pile ne grossit pas.
2. Deux fiches pour la même adresse : un seul mail.
3. Un mail à moitié relu dans une campagne pendant que l'OS renouvelle les créneaux.
4. La routine est remise en pause : les relances reviennent comme avant.
5. Un mandat relié à HubSpot : reporter ou clore suit le double verrou.
