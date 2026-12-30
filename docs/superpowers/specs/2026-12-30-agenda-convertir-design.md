# Agenda : noms exacts, reprise des rendez-vous Google, invitations renvoyées

Conception acceptée par Marc le 30/12/2026. Suite de la sortie de Google (`2026-12-26-section-messages-design.md`) : les anciens rendez-vous sont dans un agenda importé, ses invités ont encore l'invitation envoyée par Google.

## Intention

Marc retrouve ses rendez-vous sous le nom qu'il leur a donné. En un geste, un rendez-vous venu de Google devient un rendez-vous de son agenda, et ses invités gardent un seul rendez-vous à jour chez eux.

## Ce qui ne va pas aujourd'hui

- L'écran remplace le titre par le nom du client.
- L'import a changé l'identité (UID) des événements et perdu leurs invités. L'OS connaît encore les deux par la copie de l'ancien agenda. Prévenir un invité avec la nouvelle identité ajoute un second rendez-vous chez lui.
- Rien ne permet de renvoyer une invitation.
- Le mail d'un rendez-vous récurrent ne dit pas quand il s'arrête, ni qu'il revient quand un invité est ajouté plus tard.

## Approches

1. **Changer le fichier sur place**, dans l'agenda importé. Un fichier garde son UID chez beaucoup de serveurs, et le rendez-vous resterait hors de l'agenda principal.
2. **Supprimer et recréer.** Simple, mais les exceptions, les dates passées et les comptes rendus seraient perdus, et l'invité aurait deux rendez-vous.
3. **Reprendre le fichier entier dans l'agenda principal, sous l'identité d'origine** (retenue). La série, ses exceptions et ses fiches suivent.

## Ce qui est construit

### A. Les noms

- Partout dans l'Agenda, un rendez-vous porte son titre exact. Le client reste signalé par sa pastille et par les liens de la fiche.
- Un rendez-vous créé sans titre se nomme « V - Client x SIMATIS - Thème » en visio, « P - … » sur place, « T - … » quand le lieu dit « téléphone ». Le client est écrit comme dans les derniers titres de Marc, à défaut comme sur sa fiche.

### B. Convertir en rendez-vous OS

- La fiche d'un rendez-vous à venir, venu de l'ancien agenda Google et organisé par Marc, propose « Convertir en rendez-vous OS ». Une série se convertit entière.
- Sans invité : un clic, annulable.
- Avec invités : la fenêtre d'invitation s'ouvre remplie. « Envoyer l'invitation » convertit et prévient ; « Convertir sans envoyer » ne prévient personne.
- L'invitation porte l'UID d'origine et un numéro de version (SEQUENCE) supérieur à tout ce que Google a pu envoyer. Elle redemande une réponse. Dans l'OS, une réponse déjà donnée reste.
- Visio : si l'invitation part, une salle kMeet remplace Google Meet, et le bloc de Google Meet quitte la description. Sans envoi, l'ancien lien reste. Un lien Teams ou Zoom reste dans les deux cas.
- L'ordre d'écriture évite toute perte : le nouveau est posé, puis l'ancien retiré. Si le retrait échoue, le nouveau est repris. Annuler remet l'ancien avant de retirer le nouveau.
- Un rendez-vous pas encore converti que Marc déplace ou supprime prévient lui aussi sous l'identité d'origine.

### C. Renvoyer l'invitation

- Sur un rendez-vous à venir organisé par Marc, à côté des réponses. Le mail se relit, rien ne change dans l'agenda. Une série est renvoyée entière.

### D. Les récurrents

- Le mail écrit par l'OS et la ligne de date sous le bouton disent le rythme et la fin : « puis chaque semaine jusqu'au 24 juin 2027 ».

## Hors du chantier

- Convertir plusieurs rendez-vous d'un coup.
- Annoncer d'office un changement de rythme : « Renvoyer l'invitation » le couvre.
- Ce que fait le logiciel de l'invité d'une invitation mise à jour : la règle iCalendar est respectée, un essai réel la confirme.
