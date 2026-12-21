# Autis, tri simple : plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** renommer, ranger et archiver les enregistrements depuis la liste, avec annulation, puis par lot et à la suite.

**Architecture:** la liste passe dans la zone principale sur Mac et téléphone ; la note ouverte prend sa place. Un état unique `lieu` remplace le couple dossier et archives. Les opérations passent par `rangement.ts`, au-dessus des méthodes existantes de `BibliothequeAutis`.

**Tech Stack:** React 19, TypeScript, Vitest, Testing Library, `<dialog>` natif.

**Spec:** `docs/superpowers/specs/2026-12-21-autis-tri-simple-design.md` ; maquette `maquettes/autis-tri-simple.html`.

## Global Constraints

- Aucun changement du serveur, des données ni de l'application Mac.
- Aucun envoi automatique au second cerveau.
- Commandes de 44 px au toucher, nom accessible, clavier complet, thèmes clair et sombre.
- Données fictives uniquement ; aucune dépendance ajoutée.
- `npm run verify` vert avant chaque commit de code.

## Review Focus

1. Synchronisation toutes les 3 s pendant la saisie d'un nom : la saisie et le focus restent (tâche 2).
2. Échec réseau pendant un renommage : la saisie reste, l'erreur s'affiche (tâche 2).
3. Annulation après suppression du dossier d'origine ou de la note : message clair, rien ne se perd (tâche 1).
4. Dossier affiché supprimé sur un autre appareil : retour à « Tous » (tâche 3).
5. Échec partiel d'un lot : les réussis sont annulables, les autres restent cochés (tâches 1 et 5).

## Lot 1

### Tâche 1 : règles de classement

**Files:** Create `web/src/autis/classement.ts`, `web/src/autis/rangement.ts` ; Test `classement.test.ts`, `rangement.test.ts`.

**Produces:**
- `type Lieu = string` : `''` accueil, `'tous'`, `'archives'`, ou identifiant de dossier.
- `sansAccents(t): string`, `quand(iso): string`, `typeNote(n): string`, `nomAffiche(n): string`, `enTraitement(n): boolean`
- `notesDu(notes, lieu): Brouillon[]`, `dossiersRecents(notes, dossiers, max = 4): string[]`
- `type Etat = { id; dossierId: string | null; archive: boolean }`
- `rangerNotes(b, ids, dossierId)`, `archiverNotes(b, ids, archive)` : `Promise<{ avant: Etat[]; echecs: string[]; erreur: string }>`
- `retablir(b, avant): Promise<{ restants: Etat[]; erreur: string }>`

- [ ] Tests : nom automatique du même jour affiché « Session · 21 déc. 10:42 », nom choisi inchangé ; sources fusionnées exclues ; récents ordonnés par `modifieLe` ; un échec sur trois garde les deux réussis dans `avant` ; `retablir` ignore une note supprimée et garde les échecs.
- [ ] Code, tests verts, commit.

### Tâche 2 : liste, champ de nom et fenêtre

**Files:** Create `Icone.tsx`, `Fenetre.tsx`, `ChoisirDossier.tsx`, `ChampNom.tsx`, `ListeEnregistrements.tsx` ; Test `ListeEnregistrements.test.tsx`.

**Produces:**
- `Fenetre({ titre, ancre?: DOMRect, fermer, children })` : près de l'ancre, ou en bas sous 760 px.
- `ChoisirDossier({ b, titre, actuel?, ancre?, fermer, choisir(id) })`
- `ChampNom({ initial, enregistrer(nom): Promise<void>, fermer(clavier: boolean) })`

- [ ] Tests : Entrée enregistre, Échap annule, sortie enregistre, nom vide rétabli, erreur affichée avec la saisie ; recherche sans accents ; « Créer » crée puis range.
- [ ] Code, tests verts, commit.

### Tâche 3 : écran principal

**Files:** Modify `Autis.tsx`, `RangementNotes.tsx`, `GestionSessions.tsx`, `autis.css`, `PRODUCT.md`, `apps/visio-mac/DESIGN.md` ; Test : adapter les tests existants, ajouter `Autis.tri.test.tsx`.

- [ ] Tests : ouverture sur l'accueil, ranger puis annuler depuis la liste, focus sur la ligne suivante, archiver puis annuler, renommer le dossier d'accueil, hors ligne expliqué, retour à la liste avec la même recherche, dossier disparu.
- [ ] Code, `npm run verify`, contrôle au navigateur (1180 × 760, 375 × 812, clair, sombre), mesures de la spec.
- [ ] Revue, PR, CI verte, merge, mise en service.

## Lot 2 (nouvelle branche)

### Tâche 4 : tri à la suite

**Files:** Create `TriSuite.tsx`, `TriSuite.test.tsx` ; Modify `Autis.tsx`, `autis.css`.

- [ ] Tests : file figée au départ ; choisir un dossier nomme, range et avance ; Passer, Archiver, Annuler le dernier, Quitter ; bilan « 3 rangés, 2 archivés, 4 passés. » ; un échec n'avance pas.
- [ ] Code, tests verts, commit.

### Tâche 5 : sélection

**Files:** Modify `ListeEnregistrements.tsx`, `Autis.tsx`, `autis.css` ; Test `Autis.tri.test.tsx`.

- [ ] Tests : tout sélectionner suit la recherche ; ranger et archiver par lot, annulation commune ; échec partiel compté et resté coché ; Terminer rend le focus.
- [ ] Code, `npm run verify`, navigateur, revue, PR, CI verte, merge, mise en service.
