# Cockpit, le nouvel écran : plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Une phrase, un bouton, deux listes : ce que Claude a préparé et ce que Marc fait lui-même ; « Commencer » ouvre l'objet, et un mail envoyé s'annule pendant 30 secondes.

**Architecture:** Le serveur ajoute au jour du Cockpit ce qui attend (Inbox, mails), le lien des rendez-vous et le devis d'une affaire. Toutes les règles d'affichage vivent dans des fichiers sans React. `Aujourdhui.tsx` (973 lignes) se découpe : un hook pour les données et les écritures, des blocs pour la vue. L'enchaînement réutilise la feuille de relance existante dans un autre cadre ; les envois en attente vivent dans un module hors de React.

**Tech Stack:** Fastify 5, Drizzle, Postgres 18, React 19, vitest, testcontainers. Aucune dépendance, aucune migration.

**Spec:** `docs/superpowers/specs/2026-12-28-cockpit-nouvel-ecran-design.md`

## Global Constraints

- Dépôt public : données fictives seulement, dans le code comme dans les tests.
- Un seul bouton plein par écran. Aucun emoji. Texte en français simple.
- Cibles de 44 px, contrastes AA, pas de défilement horizontal à 360, 768, 1 280 et 1 440 px.
- Une écriture passe par `agir` : un double-clic compte une fois, l'écran relit le jour même après un échec.
- Ne pas toucher `MenuPlus.tsx`, `shell/Barre.tsx`, `styles.css`, `src/inbox/*`, `web/src/pages/messages/*`. Dans `api.ts`, le bloc Cockpit seulement.
- Aucun mail réel pendant les essais.

## Review Focus

1. Double-clic sur « Envoyer » : le second clic tombe sur le mail suivant, jamais lu. → tâche 7
2. Onglet fermé, Mac endormi ou envoi refusé pendant les 30 secondes : jamais de mail parti deux fois, jamais de « envoyé » faux. → tâche 6
3. Mandat, contact ou titre très long, agenda à la nomenclature inattendue (« V - » sans « x », deux « x », tirets collés). → tâche 2
4. Rendez-vous qui se chevauchent, dépassent la journée ou commencent la veille : la frise et la phrase restent justes. → tâche 2
5. Deux tâches pour la même personne, dont l'une n'est plus candidate : un seul mail, les deux réglées, aucune ligne fantôme. → tâches 3 et 7

---

## PR 1 : l'écran

### Task 1: Ce que le serveur dit de plus

**Files:** Create `src/cockpit/attente.ts` ; Modify `src/cockpit/selection.ts`, `src/cockpit/service.ts`, `src/cockpit/agenda-pilote.ts`, `src/messages/lecture.ts` (une fonction), `web/src/api.ts` (bloc Cockpit) ; Test `src/cockpit/selection.test.ts`, `src/cockpit/selection.routes.test.ts`

**Interfaces, Produces:**

```ts
// src/cockpit/attente.ts
export type NatureEntree = 'visio' | 'linkedin' | 'test' | TypeSujet;
export function natureEntree(type: TypeSujet, origine: OrigineSujet): NatureEntree;
export type AttenteCockpit = {
  inbox: { n: number; natures: Partial<Record<NatureEntree, number>>; proposees: number };
  mails: { n: number; noms: string[] }; // 3 noms au plus, le plus récent d'abord
};
// JourDuCockpit gagne `attente: AttenteCockpit`
// SelectionDuJour['agenda'][n] gagne `lien: string | null` ; null pour un créneau réservé
// Candidat gagne `appel?: true` et, pour un devis en brouillon, `ecran: '#/<slug>/devis/ouvrir/<id>'`
// src/messages/lecture.ts
export function mailsARepondre(tx: Tx, maintenant: Date): Promise<{ n: number; noms: string[] }>;
```

- [ ] Tests purs : relire un mail prêt ou de campagne compte 2 min, une durée saisie l'emporte ; `appel` sur une tâche d'appel liée à une personne ; le devis l'emporte sur la fiche si le titre dit devis ou proposition, sinon la fiche.
- [ ] Tests de route : `attente.inbox.n` égale `compterInbox`, natures et propositions comptées sur tout le périmètre ; mails du seul espace propre ; lien d'un rendez-vous Google vers l'espace propre, d'un rendez-vous de l'OS vers son espace, identifiant encodé ; `null` pour un créneau réservé ; lecture des mails en échec → zéro, le jour s'ouvre.
- [ ] Voir échouer, écrire, voir passer, committer.

### Task 2: La journée et la phrase

**Files:** Create `web/src/pages/cockpit/journee.ts`, `phrase.ts` et leurs tests

**Interfaces, Produces:**

```ts
// journee.ts
export function nomCourt(titre: string): { nom: string; motif: string | null };
export type BlocJour =
  | { genre: 'passe' | 'rdv'; titre: string; motif: string | null; debut: string; fin: string; lien: string | null; hauteur: number }
  | { genre: 'libre'; minutes: number; reserve: boolean; hauteur: number }
  | { genre: 'maintenant' };
export function frise(s: Pick<SelectionCockpit, 'agenda' | 'heures'>, maintenant: number): BlocJour[];
// phrase.ts
export type Geste = { genre: 'lot'; lot: Lot } | { genre: 'ligne'; ligne: LigneCockpit } | { genre: 'lien'; lien: string };
export function phrase(e: {
  temps: FenetreDeTemps; agenda: CreneauCockpit[]; agendaLu: boolean; maintenant: number;
  lots: Lot[]; priorites: LigneCockpit[]; resteApres: number; enCours: boolean;
}): { titre: string; sous: string; bouton: { texte: string; geste: Geste } | null };
```

- [ ] `nomCourt` : « V - Nordalis x Marc - Diagnostic » → Nordalis, Diagnostic ; « V - Nordalis » → Nordalis ; « Point équipe » inchangé ; « V-Max x Marc » → Max ; une entreprise qui contient « x » entre espaces garde la première partie.
- [ ] `frise` : passés d'abord, trait à l'heure, trous de 10 min et plus, trou réservé si un créneau « B - Marc » en couvre la moitié, chevauchements sans trou négatif, soirée après la fin des heures sans trou ; hauteurs bornées (rendez-vous 56 à 160, trou 34 à 120).
- [ ] `phrase` : chaque ligne des deux tableaux de la conception, marge de 3 minutes, heure fixée dans le quart d'heure devant les lots, lot entamable à partir de 10 minutes.
- [ ] Voir échouer, écrire, voir passer, committer.

### Task 3: Lots et tâches

**Files:** Modify `web/src/pages/cockpit/temps.ts`, `temps.test.ts` ; Create `lots.ts`, `lots.test.ts`

**Interfaces, Produces:**

```ts
export type Lot = { id: string; genre: 'relances' | 'campagne' | 'mails' | 'inbox'; icone: IconName; titre: string; detail: string; minutes: number; lien: string | null; taches: CandidatCockpit[] };
export function lots(candidats: CandidatCockpit[], attente: AttenteCockpit, o: { slug: string; boite: string; nomEspace: (slug: string) => string }): Lot[];
export function aFaire(candidats: CandidatCockpit[]): { priorites: LigneCockpit[]; plusTard: LigneCockpit[] };
export function aPreparer(candidats: CandidatCockpit[], relances: SelectionCockpit['relances']): { espace: string; n: number; etat: 'en_cours' | 'demandee' | 'plein' | 'possible' }[];
```

- [ ] `lots` : ordre relances, campagnes, mails, Inbox ; une personne compte une fois ; lot vide absent ; pluriels ; détail de l'Inbox par nature, la plus nombreuse d'abord.
- [ ] `aFaire` : cinq lignes, sujets et mails préparés exclus, mails d'un même espace réunis à la place du premier, `remplir`, `choixPossibles` et `CARTES_MAX` lié au temps retirés.
- [ ] Voir échouer, écrire, voir passer, committer.

### Task 4: L'écran

**Files:** Create `useJour.ts`, `EnTete.tsx`, `Lots.tsx`, `Journee.tsx`, `EnCours.tsx` ; Modify `Aujourdhui.tsx`, `Carte.tsx`, `Alertes.tsx`, `web/src/pages/Cockpit.tsx`, `web/src/aujourdhui.css` ; Test `Aujourdhui.test.tsx`, `Cockpit.test.tsx`

**Interfaces, Produces:** `useJour(slug)` → `{ jour, maintenant, donnees, erreur, erreurAction, setErreurAction, message, attente, charger, relire, agir, annuler }` ; `Aujourdhui({ slug, boite, aConfirmer, rubriques })`.

- [ ] Tests d'écran : « Commencer » de l'en-tête ouvre ce que dit la sous-phrase ; chaque ligne du tableau « Commencer ouvre l'objet » ; bandeau en cours et ses trois gestes ; congé sans liste ni semaine réclamée ; terminé avec le prochain jour ; déconnexion en rouge ; chaque geste conservé (cocher, durée, reporter, ajouter, annuler, « Plus tard », « Fait », menu).
- [ ] Voir échouer, écrire, voir passer.
- [ ] Contrôle visuel sur l'OS d'essai, quatre largeurs, ambiance avec photo, clavier, contrastes ; relecture indépendante ; corriger ; committer.
- [ ] Vérification complète, PR, CI, fusion, mise en service.

## PR 2 : enchaîner

### Task 5: L'envoi d'une relance, hors de l'écran

**Files:** Create `web/src/envoiRelance.ts` et son test ; Modify `web/src/pages/AideRelanceVolet.tsx`

**Interfaces, Produces:**

```ts
export type Relance = { espace: string; to: string; objet: string; corps: string; signatureId: string | null; fil: string | null; propositionId: string | null; tacheIds: string[]; suite: Suite; action: ActionRelance };
export type Issue = { etat: 'parti'; simulation: boolean } | { etat: 'ferme' } | { etat: 'refuse'; motif: string } | { etat: 'sans_suite'; motif: string };
export function envoyerRelance(r: Relance): Promise<Issue>;
export function cloreRelance(r: Omit<Relance, 'to' | 'objet' | 'corps' | 'signatureId' | 'fil'>, o: { mailParti: boolean }): Promise<{ simulation: boolean }>;
```

- [ ] Tests : ordre envoi, brouillon rangé, tâches cochées, suite créée ; refus avant l'envoi → rien d'autre ; échec après → `sans_suite` ; écritures fermées → `ferme`. Les tests actuels de la feuille restent verts sans être modifiés.

### Task 6: Les départs en attente

**Files:** Create `web/src/departs.ts`, `web/src/pages/cockpit/Departs.tsx`, tests ; Modify `web/src/App.tsx` (une ligne)

**Interfaces, Produces:**

```ts
export const DELAI = 30_000;
export type Depart = { id: string; nom: string; relance: Relance; partLe: number; etat: 'attente' | 'envoi' | 'parti' | 'ferme' | 'refuse' | 'sans_suite' | 'endormi'; motif?: string };
export function programmer(d: { id: string; nom: string; relance: Relance }): void;
export function annuler(id: string): boolean; // faux dès que l'envoi a commencé
export function reessayer(id: string): void;  // `sans_suite` : la suite seule ; `refuse` : interdit ici
export function useDeparts(): Depart[];
```

- [ ] Tests, horloge simulée : rien avant 30 s ; annuler ; deux départs en parallèle ; plus de 5 min de retard → `endormi` ; l'onglet prévient tant qu'un départ attend ou part ; `sans_suite` ne renvoie jamais le mail.

### Task 7: La page

**Files:** Create `web/src/pages/cockpit/Enchainer.tsx`, `web/src/enchainer.css`, test ; Modify `AideRelanceVolet.tsx` (cadre et envoi reçus en paramètre, identifiants uniques), `Aujourdhui.tsx`, `App.tsx`, `Cockpit.tsx` ; Delete `RelancesGroupees.tsx`

**Interfaces:** Consumes tâches 5 et 6. Produces `Enchainer({ slug, jour, taches, titre, suivant, onFermer })` ; `VoletRelance` gagne `cadre?: typeof Fenetre`, `onEnvoyer?: (r: Relance) => void`, `verrou?: boolean`.

- [ ] Tests : liste et états ; texte gardé d'un contact à l'autre ; envoyer passe à la suivante et compte ; annuler rouvre avec le texte ; bouton fermé une seconde après le changement ; refus rendu avec la raison ; fin avec bilan et « Ensuite » ; adresse directe et Retour ; tâche seule sans liste ; plusieurs espaces dans un lot.
- [ ] Contrôle visuel, relecture indépendante, vérification complète, PR, CI, fusion, mise en service.
