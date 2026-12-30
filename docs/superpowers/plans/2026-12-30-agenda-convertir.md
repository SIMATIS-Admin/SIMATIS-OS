# Agenda : noms, conversion, renvoi (plan)

**But :** livrer `docs/superpowers/specs/2026-12-30-agenda-convertir-design.md`.
**Contraintes :** données fictives seulement ; aucune migration ; tests écrits avec le code ; `npm run verify` avant chaque commit.

## À surveiller

- Une saisie envoyée deux fois, ou une réponse perdue : pas de second rendez-vous.
- Une panne entre les deux écritures : le rendez-vous reste quelque part, une seule fois à l'écran.
- Une série ouverte sur une date autre que la première.
- Un invité retiré ou ajouté dans la fenêtre de conversion.
- Un rendez-vous d'un autre organisateur : jamais convertible.

## Tâches

1. **Noms.** `src/visio/nomenclature.ts` : `nommerRdv({ lettre, entreprise, hote, motif })` remplace `titreVisio` ; `lireTitre` lit aussi « T » et « B ». `src/agenda/invites.ts` : l'entreprise comme Marc l'écrit dans ses titres. `web/…/evenements.ts` : `nomDe` rend le titre. `web/…/courrier.ts` : `titreAuto` choisit V, P ou T. Hôte par défaut : `SIMATIS`.
2. **Le fichier repris.** `src/agenda/import-google.ts` : `sansTracesGoogle(description, { meet })`. `src/agenda/ical.ts` : `adopterIcs(ics, { uid, organisateur, invites, maintenant })` ; `invitation` accepte `uid` et `redemander`, et date chaque envoi.
3. **Écrire.** `EcrivainAgenda.adopter?` (reprend un événement d'un autre agenda du même compte) et `relire` (de quoi renvoyer une invitation sans rien changer).
4. **Gestes.** `src/agenda/origine.ts` : `uidChezGoogle(tx, e)`. `gestes.convertir`, `gestes.renvoyer`, l'annulation en deux temps, l'identité d'origine dans les mails. Routes `POST agenda/evenements/:id/convertir` et `/renvoyer`. `FicheEvenement.aConvertir`.
5. **Récurrents.** `src/visio/invitation.ts` : `rythmeDit`, fin de série, phrase « remplace la précédente ». `src/agenda/prevenir.ts` : le rythme dans la phrase et dans la ligne de date.
6. **Interface.** `Fiche.tsx`, `Invitation.tsx` (modes `convertir` et `renvoyer`), `useEdition.ts`, `Agenda.tsx`.
7. **Essai** dans le navigateur, revue, PR, livraison, puis essai réel sur les adresses de Marc.
