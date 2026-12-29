# Cockpit, tâches anciennes, semaine et clients : plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trier en une fois ce qui s'est accumulé, fixer sa semaine en une minute, et donner au Cockpit d'un client la même forme qu'à celui de Mon activité.

**Architecture:** Trois PR indépendantes. Les règles vivent dans des fichiers purs (`src/cockpit/anciennes.ts`, `src/cockpit/semaine.ts`, `web/src/pages/cockpit/client.ts`), les écritures passent toutes par `changerTaches` (OS seul, tout ou rien). « Mettre de côté » est une date vide.

**Tech Stack:** Fastify 5, Drizzle, Postgres 18, React 19, vitest, testcontainers. Aucune dépendance, aucune migration.

**Spec:** `docs/superpowers/specs/2026-12-29-cockpit-semaine-anciennes-clients-design.md`

## Global Constraints

- Dépôt public : données fictives seulement, dans le code comme dans les tests.
- Un seul bouton plein par écran. Aucun emoji. Texte en français simple.
- Cibles de 44 px, contrastes AA, pas de défilement horizontal à 360, 768, 1 280 et 1 512 px.
- Aucune tâche supprimée, aucune comptée comme faite sans un geste de Marc.
- Ne pas toucher `shell/Barre.tsx`, `styles.css`, `src/inbox/*`, `web/src/pages/messages/*`. Dans `api.ts`, le bloc Cockpit seulement.
- Aucun mail ni message réel pendant les essais.

## Review Focus

1. Le tri a changé entre l'affichage et le clic (Claude a préparé une relance, une tâche est faite ailleurs) : seul ce qui est encore à trier bouge. → tâche 2
2. Double clic, ou annuler après une seconde décision : chaque annulation rend exactement les dates qu'elle a prises. → tâches 2 et 3
3. Congé, semaine entière off, jour férié au milieu, week-end : jamais de tâche posée un jour non travaillé. → tâches 1 et 4
4. Tâche à heure fixée, déjà en retard, ou plus longue qu'une journée libre : elle reste visible, le jour s'affiche trop chargé. → tâche 4
5. Client sans plan, sans agenda, sans contact lié à l'action, ou au nom très long : l'écran reste juste, sans bouton mort. → tâches 7 et 8

---

## PR 1 : trier les tâches anciennes

### Task 1: Les règles du tri

**Files:** Create `src/cockpit/anciennes.ts` ; Test `src/cockpit/anciennes.test.ts` ; Modify `src/cockpit/selection.ts` (`TacheCandidate` gagne `creeeLe: Date`), `src/prospection/taches-froides.ts` (`estRelanceFroide(titre)`)

**Interfaces, Produces:**

```ts
export type Tri = {
  froides: TacheCandidate[];
  contacts: { slug: string; personnes: { id: string; taches: TacheCandidate[] }[]; max: number; places: number; claude: boolean }[];
  aRegarder: TacheCandidate[];
};
export function trier(taches: TacheCandidate[], relances: Record<string, { max: number }>, jour: string): Tri;
export const combien = (tri: Tri): number; // tâches concernées
export function etaler<T>(e: { elements: T[]; max: number; pris: Map<string, number>; jours: string[] }): Map<T, string>;
```

- [ ] Tests : une froide est froide quel que soit son âge ; une prête, une de campagne et une réunion ne se trient pas ; les contacts n'apparaissent qu'au-delà de `max` moins les prêtes ; deux tâches d'une personne comptent pour une ; sans routine, les mails liés à une personne se regroupent avec `claude: false` ; un « Envoyer le devis » ne s'étale jamais ; à regarder : plus de 7 jours de retard, ou plus de 30 jours d'âge et déjà repoussée, bornes comprises, jamais une tâche à heure fixée du jour ; `etaler` remplit les jours dans l'ordre en tenant compte de ce qui y est déjà, et laisse le surplus au dernier jour.
- [ ] Voir échouer, écrire, voir passer, committer.

### Task 2: Lire et décider côté serveur

**Files:** Create `src/cockpit/anciennes-service.ts` ; Modify `src/cockpit/routes.ts`, `src/cockpit/service.ts` (exporter lecture et `changerTaches`), `src/crm/taches.ts` (`localSeul` accepte une date vide), `src/routines/lot-relances.ts` (`ordreDesRelances`), `src/cockpit/attente.ts` (`campagnes`) ; Test `src/cockpit/anciennes.routes.test.ts`, `src/crm/taches.test.ts`, `src/cockpit/selection.routes.test.ts`

**Interfaces, Produces:**

```ts
type Avant = { slug: string; id: string; echeance: string; choisie: boolean }[];
// GET  cockpit/anciennes            -> TriDuCockpit
// POST cockpit/anciennes            { decision: 'campagne' | 'etaler' } | { decision: 'garder' | 'cote'; tache: {slug, id} } -> { tri: TriDuCockpit; avant: Avant }
// POST cockpit/anciennes/annuler    { taches: Avant } -> TriDuCockpit
// JourDuCockpit gagne `anciennes: number` ; AttenteCockpit gagne `campagnes: { id, espace, n }[]`
```

- [ ] Tests : en congé, le tri porte sur le prochain jour travaillé ; rendre aux campagnes vide la date et garde le lien ; étaler place les affaires avancées d'abord et saute un congé ; une décision ne touche que ce qui est encore à trier ; annuler rend date et choix ; refus hors du périmètre et hors de Mon activité ; une campagne en relecture se compte sans ses tâches.
- [ ] Voir échouer, écrire, voir passer, committer.

### Task 3: La page

**Files:** Create `web/src/pages/cockpit/Anciennes.tsx` ; Modify `web/src/pages/Cockpit.tsx`, `web/src/App.tsx`, `web/src/api.ts` (bloc Cockpit), `web/src/pages/cockpit/Aujourdhui.tsx`, `web/src/pages/cockpit/lots.ts`, `web/src/aujourdhui.css` ; Test `Anciennes.test.tsx`, `Aujourdhui.test.tsx`, `lots.test.ts`

- [ ] Tests : titre « 44 tâches en trois décisions », au singulier aussi ; chaque décision devient une ligne verte avec « Annuler » ; un double clic compte une fois ; la revue garde chaque tâche à sa place une fois traitée, et finit en « 5 tâches passées en revue » ; plus rien : « Plus aucune tâche ancienne » et le retour ; erreur dite, sans perdre l'écran ; dans le Cockpit, la ligne n'apparaît qu'à partir de cinq.
- [ ] Voir échouer, écrire, voir passer, committer, regarder dans le navigateur.

## PR 2 : ma semaine

### Task 4: Placer les tâches ordinaires

**Files:** Modify `src/cockpit/semaine.ts` ; Test `src/cockpit/semaine.test.ts`

**Interfaces, Produces:** `placerTaches({ jours, taches, aujourdhui }): Map<string, string>` ; `proposerSemaine` reçoit ce que chaque jour porte déjà (`dejaMinutes`).

- [ ] Tests : reste à sa date si elle tient ; glisse au premier jour libre ; heure fixée immobile ; en retard, au premier jour possible ; jamais un congé ni un jour passé ; trop longue partout, garde sa date ; l'ordre d'entrée ne change pas le résultat.

### Task 5: La semaine lue en direct

**Files:** Modify `src/cockpit/semaine-service.ts`, `src/cockpit/routes.ts` ; Test `src/cockpit/semaine.routes.test.ts`

**Interfaces, Produces:** `SemaineDuCockpit` gagne, par jour, `off`, `passe`, `libreMinutes`, `rdv: { titre, debut, lien }[]`, `mails: { personnes, minutes }` ; et `taches: TacheDeSemaine[]` avec `jourPropose`, `deCote: TacheDeSemaine[]`. `POST cockpit/semaine/deplacer { lundi, tache, jour | null }` rend la semaine et `avant`. `valider` accepte aussi les tâches ordinaires.

- [ ] Tests : tâches de tous les espaces, une cochée disparaît ; valider écrit les dates déplacées et crée celles des plans, tout ou rien ; déplacer garde l'heure ; refus d'un congé, d'un jour passé, d'un jour hors semaine ; semaine par défaut.

### Task 6: La page

**Files:** Rewrite `web/src/pages/cockpit/Semaine.tsx` ; Modify `Aujourdhui.tsx`, `Cockpit.tsx`, `App.tsx`, `api.ts`, `web/src/cockpit.css`, `web/src/aujourdhui.css` ; Test `Semaine.test.tsx`, `Aujourdhui.test.tsx`

- [ ] Tests : cinq colonnes nommées, charge et excès dits en mots ; avant la validation, déplacer n'appelle pas le serveur ; après, si, et s'annule ; « Pas cette semaine » et le retour ; message de report ; l'autre semaine ; erreur sans perdre les choix.

## PR 3 : le Cockpit d'un client

### Task 7: Ce que le serveur dit d'un client

**Files:** Create `src/cockpit/client.ts` ; Modify `src/cockpit/routes.ts`, `src/cockpit/service.ts` ; Test `src/cockpit/client.routes.test.ts`

**Interfaces, Produces:** `GET cockpit/client` -> `{ jour, agenda, candidats, relances, attente, plan: { id, faites, total, actions, indicateurs } | null, dates }`, pour un mandat ou un prospect.

- [ ] Tests : actions en retard d'abord, puis celles du mois ; ni parent, ni rituel, ni faite ; responsable client avec prénom ; sans module ou sans plan validé, `null` ; rien d'un autre espace ; notes privées absentes.

### Task 8: La page

**Files:** Create `web/src/pages/cockpit/client.ts`, `web/src/pages/cockpit/Client.tsx` ; Modify `Cockpit.tsx`, `api.ts`, `aujourdhui.css` ; Test `client.test.ts`, `Client.test.tsx`, `Cockpit.test.tsx`

- [ ] Tests : la phrase dans l'ordre de la conception ; un bouton seulement s'il mène quelque part ; « Relancer <prénom> » ouvre un texte modifiable à copier ; « Plus » garde les cinq rubriques ; sans plan, le bloc est absent.

---

## Pour chaque PR

- [ ] `npm run verify` vert, revue du diff, contrôle dans le navigateur aux quatre largeurs et au clavier.
- [ ] PR, CI verte, branche à jour, fusion, mise en service, vérification en ligne.
