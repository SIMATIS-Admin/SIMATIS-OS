# Marketing, livraison 2 : écran et images

Spec : `docs/superpowers/specs/2026-11-29-marketing-v2-design.md`. Exécution dans la session, tests
écrits d'abord, `npm run verify` avant chaque commit.

## Contraintes
Dépôt public (exemples fictifs), aucune nouvelle dépendance, isolation par instance, interface en
français, graphisme existant, utilisable sur téléphone.

## Tâche 1 : serveur
Fichiers : `src/marketing/{contenu,schema,service,retouches,routes}.ts` et tests, migration.

- `contenuPlanSchema` refuse une fin antérieure au début et deux thèmes de même nom (casse ignorée).
- `EtatPublication` ajoute `validee` ; ordre : publiée, passée, validée, à relire.
- `marketing_publications.validee_le` ; `PATCH …/publications/:id` accepte `validee` et `visuel`.
  Valider une publication publiée est refusé. Un texte modifié par le pilote garde la validation ;
  une retouche appliquée et un import l'effacent.
- Table `marketing_photos` (une par publication, base64, supprimée avec elle) ;
  `PUT …/publications/:id/photo {typeMime, imageBase64}` (PNG ou JPEG vérifiés sur les premiers
  octets, 5 Mo), `GET` rend l'image avec `nosniff`. Un import supprime la photo.
- La vue ajoute à chaque publication `photo: string | null` (version, pour l'adresse de l'image).

## Tâche 2 : dessin des images
Fichiers : `web/src/pages/marketing/{visuel.ts,Image.tsx,export.ts}` et tests.

- `visuelAffiche(p): Visuel` : celui de la publication, sinon Phrase forte avec la première ligne.
- `composer(visuel, {marque, photo}, mesurer?) : {pages: Op[][], deborde: boolean}`, pur, carré 1080.
  Formats `phrase`, `chiffre`, `carrousel` (couverture puis une page par élément, numérotées),
  `photo` (photo plein cadre, voile sombre, titre en bas). Texte coupé en lignes, corps réduit
  jusqu'à un minimum ; au-delà, tout est dessiné et `deborde` est vrai.
- `<Image ops/>` dessine en SVG ; `telechargerPng(ops, nom)` dessine sur un canvas ; le carrousel
  s'imprime en PDF (une page carrée par diapositive).
- La consigne de la routine décrit les champs attendus par format.

## Tâche 3 : écran
Fichiers : `web/src/pages/marketing/{Marketing,Publications,Liste,Apercu,Plan}.tsx`, `marketing.css`,
`api.ts`, `App.tsx`, `nav.ts` et tests.

- Onglets Semaine et Plan (`#/<slug>/publications/onglet/plan`) ; `plan-com` y est redirigé et quitte
  le menu.
- Semaine : sélecteur Liste / Aperçu (`localStorage`, Liste par défaut), compteur de validées.
- Liste : vignette, jour, thème, état, début du texte, Valider / Annuler la validation, Modifier
  (ouvre l'Aperçu sur ce jour), Autre proposition, Publier si validée.
- Aperçu : cinq vignettes, publication telle qu'elle sortira, commandes existantes, format et champs
  de l'image, envoi de photo.
- Publier : copie le texte, télécharge l'image (ou ouvre l'impression du carrousel), ouvre LinkedIn,
  puis propose « Marquer publiée ».
- Plan : lecture, bouton Modifier ; formulaire direct s'il n'y a pas de plan.

## Points à vérifier en relecture
Photo trop lourde ou faux PNG ; texte très long ou mot sans espace sur l'image ; presse-papiers
refusé ; champ d'image modifié pendant un enregistrement ; semaine vide en Liste.
