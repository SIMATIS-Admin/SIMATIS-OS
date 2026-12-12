# Plan d'action, lot 7 : le mode dégradé (page publiée par SIMATIS)

**But.** Un client sans CRM branché sur le relais suit son plan sur une page web privée, publiée par SIMATIS sur le site public. Mêmes droits que le miroir du lot 6 : lire, signaler l'avancement de ses actions, proposer ; Marc arbitre dans l'Inbox.

**Spec.** `docs/superpowers/specs/2026-12-10-plan-action-design.md` (« Mode dégradé », laissé en cadrage à part). Marc a laissé le choix (« Choisis pour moi », 12/12) : les décisions ci-dessous sont les miennes.

## Décisions (cadrage)

1. **Qui.** Une personne du client = un acteur du camp client qui a un profil (dirigeant ou membre). Un lien privé par personne, jamais partagé.
2. **Où.** Sur le site public (Cloudflare Pages, autre dépôt). L'OS reste fermé sur internet : c'est lui qui dépose (« publier ») et qui va chercher (« relever »), comme pour le formulaire de contact et le Test de VMA. La page du site est hors de ce dépôt : le contrat est décrit plus bas pour le dépôt du site.
3. **Filtre avant l'envoi.** Le contenu envoyé est calculé par personne : ce qu'une personne ne doit pas voir ne quitte jamais l'OS. Aucune note privée. Dirigeant : tout le plan (chantiers, actions, jalons, indicateurs, décisions sur ses propositions). Membre : les actions où il a un rôle (R, A, C ou I), leurs chantiers et leurs jalons. « Parties ouvertes par Marc » : repoussé au lot 6, qui introduit ce réglage.
4. **Droits en retour.** Avancement : seulement sur une action dont la personne est R (statut en cours / faite / bloquée, avancement 0 à 100). Proposition : nouvelle date de fin d'une action dont elle est R ou A, avec un motif ; elle devient une proposition à valider dans l'Inbox (mécanisme existant). Le client ne modifie rien d'autre.
5. **Verrou.** Déposer sur le site est une écriture chez un tiers : dry-run par défaut. Réel seulement si `REAL_WRITES=on` (serveur) ET l'interrupteur de l'espace (`canWriteReal`), et si `SITE_CONTACT_URL` + `SITE_PLAN_TOKEN` sont renseignés. Sinon : l'écran montre « à blanc » et ce qui serait envoyé, rien ne part.
6. **Lien.** Jeton aléatoire de 32 octets, montré une seule fois à Marc ; l'OS ne garde que son empreinte SHA-256. Validité 90 jours, renouvelable ; révoquer efface la copie du site.
7. **Seul le plan formel validé ou actif** se publie.

## Contrat avec le site (à implémenter dans le dépôt du site)

Toutes les requêtes : `Authorization: Bearer <SITE_PLAN_TOKEN>`.

- `PUT /api/plan/acces/{accesId}` : `{ jetonHash, expireLe, libelle, publieLe, contenu }`. Le site range `contenu` sous `jetonHash`. Réponse 2xx.
- `DELETE /api/plan/acces/{accesId}` : efface la copie.
- Page `/plan?t=<jeton>` : le site hache le jeton (SHA-256 hex), retrouve le contenu, l'affiche en lecture seule ; refuse un lien expiré. Aucun cookie, aucun compte.
- Le visiteur dépose un retour via `POST /api/plan/retour?t=<jeton>` : le site range `{ id (uuid fixé par le site), accesId, recuLe, type: 'avancement'|'proposition', actionRef, statut?, avancement?, nouvelleFin?, motif? }` dans sa file.
- `GET /api/plan/retours` → `{ retours: [...] }` ; après traitement l'OS appelle `DELETE /api/plan/retours?ids=a,b` (le site efface sa copie ; un retour reçu deux fois ne crée rien de plus).

## Fichiers

- `src/plan-action/schema.ts` : tables `plan_acces_externes`, `plan_retours_externes`. Migration `0139_plan_action_partage.sql`. `src/db/metier-tables.ts`.
- `src/plan-action/partage-vue.ts` : `contenuPourActeur(complet, acteurId)` (pur, filtre par profil).
- `src/plan-action/partage.ts` : `creerAcces`, `renouvelerAcces`, `revoquerAcces`, `listerAcces`, `publierTous`.
- `src/plan-action/partage-retours.ts` : `relevererRetours` (applique l'avancement, propose les dates), type de proposition `plan.proposition-client`.
- `src/plan-action/routes.ts` : routes `…/plans-action/:id/partage`. `src/config.ts` (`SITE_PLAN_TOKEN`), `.env.example`, `src/app.ts` (minuterie 5 min).
- Web : `web/src/api.ts`, `web/src/pages/plan-action/Partage.tsx`, onglet dans `PlanVue.tsx`.
- Docs : `docs/EXPLOITATION.md` (« Publier le plan d'un client sans CRM »).

## Tâches (TDD : test d'abord, vu en échec, puis le code)

1. **Contenu par personne** : `contenuPourActeur` ; tests : pas de note privée, dirigeant voit tout, membre voit seulement ses actions/chantiers/jalons, acteur d'un autre camp ou sans profil refusé.
2. **Accès** (schéma, migration, service) : création renvoie le jeton une fois, empreinte stockée, révocation, renouvellement, un acteur du camp client seulement, plan formel validé/actif seulement.
3. **Publication** : `publierTous` avec faux site : à blanc par défaut (rien envoyé), réel sous double verrou (PUT envoyé), pas de renvoi si le contenu n'a pas changé, DELETE à la révocation et à l'expiration, erreur site = noté sans casser les autres.
4. **Retours** : avancement accepté seulement pour R ; rejeté sinon ; proposition de date → proposition L1 + sujet Inbox ; validation applique la date, trace l'historique ; idempotence par id du site ; accusé de suppression envoyé après traitement.
5. **Routes + config + minuterie.**
6. **Écran** « Partage » : donner l'accès (lien copiable, une fois), liste (état : à blanc / publié le…, expiration, dernier retour), révoquer, « Publier maintenant », bandeau « à blanc ».
7. **Docs, second cerveau, mémoire.**

## Hors lot (reporté)

La page elle-même (dépôt du site) ; « parties ouvertes par Marc » ; modifier autre chose qu'une date de fin ; plusieurs plans par lien.
