# Gantt visuel du plan d'action : plan de travail

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** redessiner le Gantt du module Plan d'action au style des rendus clients, à l'écran et en PDF.

**Architecture :** on garde un seul composant `GanttVue` (SVG) pour l'écran et l'export. Les règles
nouvelles (synthèse, jalons par ligne, largeur adaptée) vont dans `gantt/calcul.ts`, testées seules ;
le dessin et la barre d'outils suivent.

**Tech Stack :** React 19, TypeScript, SVG, Vitest + Testing Library (jsdom).

**Spec :** `docs/superpowers/specs/2026-12-13-plan-action-gantt-visuel-design.md`

## Global Constraints

- Aucune migration, aucune modification de `src/` (serveur) ni de `web/src/api.ts`.
- Textes de l'interface en français ; données d'essai fictives uniquement.
- `LABEL_W` reste 300 ; `PX_PAR_JOUR` reste `{ mois: 4, semaine: 16 }` (valeur de repli du zoom mois).
- Aucune note privée dans le dessin ni l'export.

## Review Focus

- Action continue sans fin : barre jusqu'au bout, mais pas de poignée (rien à étirer).
- Synthèse avec sous-actions qui se chevauchent : barres superposées acceptées, pas de plantage.
- Jalon rattaché à une sous-action en Synthèse : losange sur la ligne de l'action parente.
- Chantier replié : ses jalons rattachés disparaissent avec lui ; les jalons sans action restent.
- Plan figé : pas de bouton Édition, toujours en Présentation.

---

### Task 1 : règles de calcul

**Files :** Modify `web/src/pages/plan-action/gantt/calcul.ts`, Test `.../gantt/calcul.test.ts`

**Interfaces (produit) :**
- `lignesGantt(c, replies, contrat = [], synthese = false): LigneGantt[]`. Nouveaux types de ligne :
  `{ type: 'action'; action; niveau: 1 | 2; dessin: PlanActionDetail[]; jalons: PlanJalonLigne[] }`
  (`dessin` = actions dont on trace les barres sur cette ligne ; `jalons` = losanges de la ligne),
  `{ type: 'jalons-libres'; libelle: string; jalons: PlanJalonLigne[] }` remplace `{ type: 'jalon' }`.
  Les jalons `decision` ne sont dans aucune ligne.
- `jalonsDecision(c): PlanJalonLigne[]` triés par date.
- `segmentsAction(a, responsabilites, acteurs, parent?: PlanActionDetail)` : sans R propre, la
  sous-action prend les R du parent sur ses propres dates.
- `prolonger(a, finBornes: number): PlanActionDetail` : action continue datée sans fin → fin = dernier
  jour des bornes.
- `pxAjuste(largeurDispo: number | null, b: Bornes): number` : `null` ou ≤ 0 → 4 ; sinon
  `(largeurDispo − 300) / nbJours` borné entre 2 et 4.

- [ ] Tests : synthèse (sous-action absente des lignes, `dessin` = sous-actions datées, sinon l'action),
  détail (ligne par sous-action, `dessin` = elle-même), jalon de sous-action sur la ligne parente en
  synthèse, jalons libres regroupés par libellé, décision exclue, héritage du R parent, `prolonger`,
  `pxAjuste` (null → 4, 900 px sur 365 j → 2, grand écran → 4).
- [ ] Faire échouer, coder, faire passer, committer.

### Task 2 : le dessin

**Files :** Modify `.../gantt/GanttVue.tsx`, `.../plan-action.css`, Test `.../gantt/GanttVue.test.tsx`

**Interfaces :** nouvelle prop `synthese?: boolean` (défaut `true`). L'édition reste « `onModifier`
fourni ». En zoom mois, mesure de la largeur du conteneur (ResizeObserver si présent) → `pxAjuste`.

- [ ] Tests : bandeau de phase coupé au « : » (titre en capitales + sous-titre), mois sur deux lignes
  (`M1` puis `janv.` en relatif), pastille numérotée du chantier, barres `rx` = moitié de la hauteur,
  synthèse par défaut (pas de ligne « Sous-action fictive », barre `data-action="a2"` sur la ligne de
  a1), `synthese={false}` remet la ligne, losange `data-jalon` dans la ligne de son action, ligne
  « Revue fictive » pour un jalon libre, jalon décision = `line[data-decision]` + libellé, rituel continu
  sans fin dessiné sans poignée, « Cliquer pour placer » seulement en édition, légende limitée aux camps
  présents. Les tests existants de glisser, fantômes et contrat restent verts.
- [ ] Faire échouer, coder (palette : marine `#153a63`, vert `#3fa392`, tiers `#8a97a8`, aucun
  `#c9d3de`, orange `#e8892b`, rouge `#c8463a`), faire passer, committer.

### Task 3 : barre d'outils et en-tête

**Files :** Modify `.../gantt/BarreGantt.tsx`, `.../PlanVue.tsx`, Create `.../gantt/EnteteGantt.tsx`,
Test `.../PlanVue.test.tsx`

**Interfaces :** `BarreGantt` reçoit `mode: 'presentation' | 'edition'`, `onMode?` (absent si figé),
`synthese`, `onSynthese`. `EnteteGantt({ complet, aujourdhui, relatif })` : phrase « De M1 (décembre
2026) à M12 (novembre 2027) » ou « Du 01/12/2026 au 30/11/2027 », et trois chiffres : actions,
réalisé (% d'actions faites), en retard.

- [ ] Tests PlanVue : l'onglet Gantt s'ouvre en Présentation (pas de `[data-corps]`), « Édition »
  ajoute les poignées, « Détail » montre les sous-actions, plan figé sans bouton Édition.
- [ ] Faire échouer, coder, faire passer, committer.

### Task 4 : export PDF

**Files :** Modify `.../gantt/exportGantt.ts`, Test `.../gantt/exportGantt.test.ts`

- [ ] Tests : surtitre « Plan d'action » + nature en capitales, pied « SIMATIS Conseil & Formation »,
  dessin en synthèse (pas de ligne de sous-action), toujours sans note privée ni bouton.
- [ ] Faire échouer, coder, faire passer, `npm run verify`, committer.

### Task 5 : vérification réelle

- [ ] Serveur de dev sur une base locale, plan fictif proche des rendus : capture écran Présentation,
  Édition (glisser une barre), Détail, export PDF (aperçu d'impression).
