# Page de rendez-vous du site (plan)

**But :** livrer `docs/superpowers/specs/2026-12-31-page-reservation-design.md`.
**Contraintes :** données fictives seulement ; aucune migration ; aucune dépendance ; tests écrits avec le code ; `npm run verify` avant chaque commit ; rien de publié ni déployé sans l'accord de Marc.
**Réglages :** 15 minutes, lundi à vendredi, 9 h 30 – 12 h et 14 h – 17 h, départ toutes les 30 minutes, 24 heures à l'avance, 21 jours, relève chaque minute, liste périmée après 30 minutes.

## À surveiller

- Une réponse du site perdue après l'enregistrement : renvoyer le même formulaire ne dit pas « heure déjà prise ». Le navigateur donne une clé d'essai ; l'identifiant, lui, vient toujours du site (il devient celui de l'événement : choisi par le visiteur, il permettrait de réécrire un rendez-vous existant).
- Une page laissée ouverte : l'heure n'est plus libre, la liste se remet à jour et ce que le visiteur a tapé reste.
- Un visiteur sur un autre fuseau, et le passage à l'heure d'été : toujours l'heure de Paris.
- Un site publié sans sa base D1 : page fermée, jamais d'erreur 500.
- Un passage interrompu entre l'écriture chez Infomaniak et l'enregistrement dans l'OS : ni second rendez-vous, ni second mail, ni « heure prise » contre soi-même.
- Du HTML ou des retours à la ligne dans le nom ou le message.

## Contrat entre le site et l'OS

Jeton `OS_PULL_TOKEN` (= `SITE_CONTACT_TOKEN`). Instants au format `toISOString()`.

| Appel | Qui | Corps ou réponse |
|---|---|---|
| `GET /api/rendez-vous/creneaux` | visiteur | `{ ouvert: false }` ou `{ ouvert: true, dureeMin, creneaux: string[] }` |
| `POST /api/rendez-vous/reserver` | visiteur | `{ cle, debut, nom, entreprise, email, telephone, message, rgpd, champ_reserve, turnstile }` → 201 `{ ok, debut }`, 409 `{ erreur, prise: true }`, 400, 503 |
| `PUT /api/rendez-vous/creneaux` | OS | `{ dureeMin, creneaux }` → `{ ok }` |
| `GET /api/rendez-vous/en-attente` | OS | `{ demandes: DemandeRdv[] }` |
| `POST /api/rendez-vous/acquitter` | OS | `{ ids }` |

`DemandeRdv` : `{ id, recueLe, debut, nom, entreprise, email, telephone: string | null, message: string | null }`.

## Tâches

1. **Site, les fonctions** (copie `~/Simatis-OS-worktrees/site-rendez-vous`). `migrations/0001_rendez_vous.sql` : `rdv_liste` (une ligne) et `rdv_demandes` (`debut` unique, `cle` unique). `functions/_rdv-lib.js`, `functions/api/rendez-vous/{creneaux,reserver,en-attente,acquitter}.js`. La réservation est un seul `INSERT … SELECT … WHERE EXISTS … ON CONFLICT DO NOTHING`. Liaison D1 `RDV`. `outils/d1-local.mjs` imite D1 avec `node:sqlite` pour `outils/serveur-local.mjs` et `outils/test-api-rendez-vous.mjs`. Essais : deux réservations simultanées, clé rejouée, liste périmée, heure hors liste, sans base, jeton absent, acquittement.
2. **Site, la page.** `outils/pages-parcours.py` écrit `public/rendez-vous.html` ; `public/assets/rendez-vous.js` et ses styles dans `pages.css`. Boutons « Demander un rendez-vous » de l'accueil et de la page de contact. Politique de confidentialité.
3. **OS, les heures.** `src/reservation/heures.ts` : `heuresOccupees(tx, { du, au, sauf? })` (heures prises, congés à la journée, demandes suspectes en attente) et `heuresLibres(tx, tamponMin, maintenant): Promise<Date[]>`, sur `tousLesCreneaux` (`src/connecteurs/google/creneaux.ts`). `heuresPrises(tx, { du, au, sauf? })`. `releverLocaux(…, { force? })`.
4. **OS, une demande.** `src/reservation/demande.ts` (schéma, réglages), `mails.ts` (`mailConfirme`, `mailHeurePrise`), `traiter.ts` : `traiterDemande(tx, instance, deps, demande, { validee, maintenant }): Promise<'deja' | 'confirmee' | 'prise' | 'a_valider' | 'manquee'>`. Le rendez-vous et le mail passent par `creerGestes({ db: tx, … })` : même écriture, même invitation, même fiche que depuis l'agenda. `proposition.ts` : type `reservation.confirmer`, action `rdv`, niveau L2 imposé.
5. **OS, le passage.** `src/reservation/passage.ts` : `passerReservations(db, deps, memoire, maintenant)` relève, traite, dépose, acquitte dans cet ordre ; `startReservations`. État dans `connexions.reglages` (`reservationActive`, `reservationEtat`). Branché dans `src/server.ts`.
6. **OS, l'écran.** `src/reservation/routes.ts` : `GET` et `PUT /api/i/:slug/reservation`. `web/src/pages/parametres/PageRendezVous.tsx` dans `AgendaConnexion.tsx`. `Proposition.tsx` : confirmer ou écarter une réservation.
7. **Les liens des mails.** `DEMANDER_RDV` vaut `https://www.simatis.fr/rendez-vous`, une fois la branche `feature/rendez-vous-sans-google` dans `main`.
8. **Essai complet en local** : site local, base et agenda fictifs ; puis `docs/EXPLOITATION.md`, revue, PR.
