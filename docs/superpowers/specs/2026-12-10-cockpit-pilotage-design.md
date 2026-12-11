# Cockpit : piloter la journée, la semaine et les missions

Date : 10 décembre 2026. État : **conception à valider par Marc**, rien n'est construit.
Dépôt public : aucun nom de client, aucun montant réel. Les mandats sont appelés « mandat A »,
« mandat B » ; l'objectif de chiffre d'affaires et le panier moyen sont des **réglages**, saisis dans
l'OS, jamais écrits ici. Les vrais plans et chiffres restent dans le second cerveau.

## Intention

Le cockpit actuel est une synthèse de l'espace : « À traiter », rendez-vous et tâches du jour,
retards, priorité du jour (spec `2026-11-13-menu-cockpit-design.md`). Il dit où l'on en est, il
n'organise rien.

Marc veut que le cockpit devienne **le centre de sa journée** : savoir où il en est, et décider où va
son temps entre ses mandats et sa propre activité. À partir de janvier, il sera présent chaque
semaine chez deux mandats ; il prévoit d'être bientôt chargé. Le cockpit doit lui préparer des
journées efficaces, tournées vers ce qui a été promis au client dans le plan d'action, sans que la
charge dégrade le rendu pour ses clients.

Le cockpit s'appuie sur deux chantiers conçus à part :

- le **module plan d'action** (`2026-12-10-plan-action-design.md`, branche
  `feature/plan-action-conception`, à valider) : format commun du plan, statuts, retards, indicateurs,
  miroir chez le client ;
- le **relais SIMATIS** (`2026-11-28-relais-simatis-design.md`) : synchronisation des CRM clients,
  missions (tâches confiées) et messages, dans les deux sens. Il est **considéré comme en service**
  pour cette conception (décision de Marc) ; il fonctionne déjà avec un partenaire.

## Critère de réussite (les mots de Marc)

Le cockpit est raté si les journées sont mal organisées, si les plans chez les clients n'avancent
pas, ou si Marc ne gagne pas en efficacité par rapport à aujourd'hui. Quand il sera chargé, ses
clients ne doivent voir aucune différence.

## Objectifs

1. **Le mandat du jour.** Un jour de présence chez un mandat (lu dans l'agenda) est une journée de
   ce mandat ; un jour sans présence est une journée « Mon activité ». Un sélecteur permet de changer
   le mandat du jour à tout moment. Le gros du travail va au mandat du jour ; les autres espaces
   continuent **en fond**.
2. **Le macro-planning du vendredi.** L'IA prépare la semaine suivante : répartition des jours par
   espace, découpage des actions du plan en tâches concrètes avec une durée estimée, rythmes de fond.
   Marc valide ou modifie, en une fois.
3. **Le planning du matin.** Vers 8 h, l'IA construit le programme du jour à partir du
   macro-planning validé, ajusté à ce qui a changé (messages et missions reçus par le relais,
   rendez-vous nouveaux ou annulés, retards, priorités).
4. **Tâches et actions.** Une **tâche** est un travail long, avec une durée (dossier, devis,
   cartographie) ; elle occupe un créneau. Une **action** est courte, presque instantanée (relance,
   info à chercher, réponse à une question) ; les actions se regroupent en blocs.
5. **Tout est rattaché** à un espace et, dans un mandat, à une action de son plan.
6. **Un fond de prospection permanent**, dosé selon l'écart à l'objectif (voir « L'objectif
   d'activité »), et le fond prévu par chaque plan (activités continues, indicateurs).
7. **Le marketing de Mon activité** : les envois proposés par le module Marketing arrivent comme
   actions à arbitrer.
8. **Le relais intégré** : questions et messages des clients, missions revenues, avancement du plan
   et indicateurs de l'équipe client alimentent le programme.
9. **La répartition du temps** par espace, prévue et réalisée, sans pointage.
10. **Un cockpit global** (Mon activité, qui voit tous les espaces) et la même page **filtrée sur un
    espace** pour le cockpit d'un mandat.

## Non-objectifs

- Le module plan d'action lui-même (format, Gantt, naissance, miroir) : spec à part.
- Le relais (transport, brique côté client) : spec à part.
- Refaire l'Inbox, le module Marketing, le Radar ou l'Agenda : le cockpit les lit et y renvoie.
- Un outil de gestion du temps ou de facturation au temps passé.

## Anti-objectifs

- Des journées remplies d'urgences pendant que les plans n'avancent pas.
- L'IA qui change une date du plan en silence : un glissement devient un retard visible et une
  proposition de report au client, jamais une correction discrète.
- Une validation du vendredi si lourde que Marc la saute.
- Un pointage du temps imposé à Marc.
- La « cuisine interne » de Marc (découpage en tâches, durées, répartition du temps, notes) visible
  chez le client.
- Un programme qui déborde la journée sans le dire : la surcharge doit se voir et se traiter.

## Approches étudiées

| Approche | Principe | Pour | Contre |
| --- | --- | --- | --- |
| A. La chaîne dans l'ordre | Plan partagé, puis vendredi, puis matin et écran, puis indicateurs | briques solides | rien d'utile au quotidien avant longtemps |
| B. L'écran du jour d'abord | Programme bâti sur l'existant (agenda, tâches, Inbox), plan plus tard | visible vite | exactement le scénario d'échec : urgences d'abord, plans oubliés ; travail à refaire |
| **C. Une boucle complète sur un mandat, puis l'élargissement (retenue)** | Mandat A de bout en bout (plan, vendredi, matin, écran, relais), puis les autres espaces | la boucle entière tourne sur un vrai mandat dès janvier, l'efficacité se mesure avant la charge | risque d'un cockpit taillé pour un seul plan, limité car le plan du mandat B est connu |

**Décision de Marc : C, en gardant dès la première étape l'activité de Mon activité** (prospection,
marketing, closing des affaires en cours). Le mandat B n'est pas encore signé : tant qu'il ne l'est
pas, ses actions sont des actions commerciales de Mon activité.

## Décisions prises avec Marc

| Sujet | Décision |
| --- | --- |
| Mandat du jour | Donné par la présence chez le client dans l'agenda ; jour sans présence = Mon activité ; sélecteur pour changer. |
| Découpage du plan en tâches | Proposé par l'IA, validé par Marc (pas de découpage à la main, pas de cockpit sans découpage). |
| Rythme | Vendredi : macro-planning de la semaine suivante, validé ou modifié. Chaque matin : planning du jour issu du macro-planning, adapté. |
| CRM des mandats | Dans les outils des clients ; le relais synchronise dans les deux sens ce qui concerne l'action de Marc. Le cockpit ne lit que l'OS. |
| Avancement du plan | Partagé par le relais avec le client. |
| Objectif de Mon activité | Un objectif de facturation mensuelle ; il en découle un nombre de mandats (objectif ÷ panier moyen) et le rythme de prospection. Une fois atteint, la prospection baisse à un niveau d'entretien, jamais à zéro. |
| Jour de présence | Invitation dont le titre commence par « P - » (`P - <client> x <SIMATIS>`), partagée avec le client. |
| Agenda Google | Lu, jamais écrit. Il garde les événements communs ; le programme du jour vit dans l'OS. |
| Tâches de Marc | Créées uniquement par le découpage du vendredi ; le plan d'action ne fait que les relier à ses actions. |
| Ce que compte l'objectif | Seulement le récurrent des mandats. Le reste est déclaré au cas par cas comme exceptionnel. |
| Taux de passage de l'entonnoir | Sans historique : valeurs du secteur estimées par Claude, proposées à Marc, modifiables à la main. Ensuite : recalculées automatiquement à partir des passages d'étape réels. |

## Conception

### Vocabulaire

- **Espace** : une instance de l'OS (Mon activité, ou un mandat).
- **Mandat du jour** : l'espace auquel va le gros de la journée.
- **Fond** : le travail des autres espaces, glissé dans les trous de la journée.
- **Tâche** : travail long, durée estimée, placée dans un créneau libre du programme (dans l'OS).
- **Action** : travail court (quelques minutes), regroupé en blocs.

### Le jour de présence chez un mandat (règle de Marc)

- Marc note chaque jour de présence chez un client par une invitation dont le titre commence par
  **« P - »** (P pour présent), sous la forme `P - <client> x <SIMATIS>`, partagée avec le client.
  Elle est le plus souvent sur la journée entière et « disponible » (transparente) ; elle peut aussi
  être horaire, avec un lieu et un complément après le nom (`P - <client> x <SIMATIS> - <objet>`).
- Chaque espace mandat a un réglage « nom dans l'agenda » (le `<client>` du titre). Un événement
  « P - » dont le nom correspond fait du jour un jour de cet espace ; sans correspondance, le cockpit
  le signale au lieu de deviner.
- L'événement de présence n'est pas un rendez-vous et ne réduit pas la capacité de la journée : il
  dit seulement pour qui est la journée. S'il est horaire, la présence couvre ces heures-là.

### L'agenda Google n'est jamais écrit

L'agenda reste l'outil partagé de l'organisation commune, avec les clients : réunions, points,
visios. Le cockpit le **lit** (rendez-vous du jour, jours de présence, créneaux libres) et place ces
événements dans le programme, mais **n'y écrit rien** : ni tâche, ni bloc, ni action. Tout le
programme de la journée vit dans l'OS.

### Les sources du cockpit

| Source | Ce qu'elle donne |
| --- | --- |
| Agenda (Google) | rendez-vous, jours de présence chez un mandat, créneaux libres |
| Plan d'action de chaque mandat (module à part) | actions en cours ou en retard où Marc est responsable, activités continues, jalons, priorités de chantier, indicateurs |
| CRM de chaque espace (pour un mandat : copie tenue par le relais) | tâches commerciales, affaires, passages d'étape, indicateurs |
| Relais | messages et questions du client, missions revenues, avancement signalé par l'équipe client |
| Inbox (« À traiter ») | sujets déposés par les routines |
| Module Marketing | envois proposés, à arbitrer |
| Objectif d'activité (nouveau réglage) | rythme de prospection nécessaire pour Mon activité |

### L'objectif d'activité (Mon activité)

Mon activité n'a pas de plan d'action de mission. Sa référence est un **objectif chiffré**, et le
cockpit en déduit le rythme de prospection.

L'objectif ne porte que sur le **récurrent des mandats** (décision de Marc). Les autres rentrées
(formation, prestations avec un partenaire, autres) sont **exceptionnelles** : Marc les déclare au cas
par cas (montant, mois, libellé) ; elles s'affichent à côté, sans entrer dans le calcul du rythme de
prospection.

Choix de Claude : le récurrent se mesure sur les **mandats en cours** (instances de type mandat
signées), chacun avec son montant mensuel saisi dans les réglages de l'espace ; le module Gestion
n'est pas lu pour ce calcul.

Réglages (dans l'OS, jamais dans le dépôt) :

- objectif de facturation mensuelle récurrente ;
- panier moyen d'un mandat par mois (proposé à partir des mandats actifs, modifiable) ;
- date cible pour atteindre l'objectif ;
- durée moyenne d'un mandat (pour le niveau d'entretien) ;
- taux de passage d'une étape à la suivante, sur les étapes du pipeline de Mon activité (par exemple
  contact, échange, rendez-vous, diagnostic, proposition, mandat signé).

Calcul à rebours : mandats nécessaires = objectif ÷ panier ; manque = nécessaires − actifs ; mandats
à signer par mois = manque réparti jusqu'à la date cible + remplacement des mandats qui s'arrêtent
(actifs ÷ durée moyenne) ; puis, étape par étape, propositions, rendez-vous et contacts nécessaires
par semaine. Objectif atteint : il ne reste que le remplacement, c'est le **niveau d'entretien**.

Choix de Claude, mesure du rythme réel : le haut de l'entonnoir se compte en activités déjà
présentes dans l'OS (demandes de connexion Sales Navigator, mails de prospection, appels), puis les
réponses (« ont répondu » du Radar), les rendez-vous tenus, les diagnostics, les propositions (devis)
et les mandats signés.

Taux de passage : sans historique, Claude propose des valeurs du secteur (conseil et accompagnement
commercial auprès de PME), avec ses sources ; Marc les modifie à la main. Dès qu'une étape a assez de
passages réels, le taux est recalculé automatiquement ; l'écran montre pour chaque taux s'il est
estimé, saisi ou mesuré.

Le cockpit compare le rythme réel des 7 derniers jours glissants (contacts, rendez-vous,
propositions) au rythme nécessaire (une semaine calendaire compterait chaque lundi « en retard »).
En retard, c'est-à-dire sous 50 % du nécessaire en contacts, les séances de prospection de Mon
activité sont placées avant les tâches, à pleine durée, y compris les jours chez un mandat.

Le simulateur d'entonnoir du Tableau de bord (`src/pilotage/funnel.ts`) raisonne en ventes
ponctuelles avec un objectif annuel. Ici, le modèle est **récurrent** (mandats actifs, durée,
remplacement) : à adapter ou à écrire à côté, au choix du constructeur.

Les affaires en cours (dont le mandat B avant sa signature) donnent leurs propres actions de closing,
tirées du pipeline de Mon activité. Le « plan commercial » d'avant signature du module plan d'action
peut être lu comme une référence, mais il ne produit pas de tâches.

### Le macro-planning du vendredi

Une routine de l'exécuteur (Claude, sur le poste) tourne le vendredi après-midi (heure réglable).
Elle produit une **proposition de semaine** :

1. **Jours** : pour chaque jour ouvré, l'espace du jour (présence dans l'agenda, sinon Mon activité)
   et la capacité libre (heures de travail moins rendez-vous).
2. **Tâches tirées des plans** : pour chaque action en cours ou en retard dont Marc est responsable
   (« je mène »), des tâches concrètes avec durée estimée et jour proposé, liées à l'action. Ordre :
   retards d'abord, puis priorité du chantier, puis échéance.
3. **Actions de pilotage** : pour une action « tenue par l'équipe client, que Marc pilote », pas de
   tâche longue, mais des actions courtes de contrôle (point hebdomadaire, lecture des indicateurs,
   mission à confier si un indicateur décroche).
4. **Rythmes de fond** : pour chaque espace, le volume d'actions de prospection de la semaine (rythme
   de l'objectif d'activité pour Mon activité ; activités continues et indicateurs du plan pour un
   mandat).
5. **Surcharge** : si les tâches dépassent la capacité de la semaine, la proposition le dit et
   propose quoi faire : reporter ce qui est le moins prioritaire, ou demander un report au client
   pour une action du plan (message préparé, jamais envoyé sans Marc).

Écran de validation : la semaine en colonnes, chaque tâche déplaçable, modifiable ou supprimable ;
« Tout valider » en un clic. Les tâches validées sont créées dans l'OS, liées à l'action du plan.

Choix de Claude : si la semaine n'est pas validée le lundi matin, le planning du jour part quand même
de la proposition, marquée « non validée », et le cockpit rappelle de la valider.

### Le planning du matin

Le programme est **calculé sur le serveur** de l'OS (pas par une routine Claude) : une minuterie le
prépare chaque jour ouvré à 7 h 45, pour qu'il soit prêt à 8 h même si le poste de Marc est éteint.
Il part des tâches validées du jour, puis ajoute ou ajuste :

- les rendez-vous du jour (fixes) ;
- les tâches du mandat du jour, placées dans les créneaux libres ;
- les blocs d'actions : relances, réponses aux messages et questions reçus par le relais, missions
  revenues avec une question, sujets de l'Inbox, envois marketing à arbitrer ;
- les blocs de prospection de fond, par espace, au volume du rythme de la semaine ;
- ce qui n'a pas été fait la veille ;
- une courte explication de ce qui a changé depuis le vendredi et pourquoi.

Un programme construit pendant que l'agenda est en erreur n'est jamais enregistré : l'écran le
montre avec un avertissement, et le calcul est refait à la minute suivante. Les tâches faites et les
sujets traités sont retirés du programme enregistré à chaque lecture.

Pendant la journée : cocher une tâche ou une action la marque faite (et fait avancer l'action du plan
liée) ; un élément urgent qui arrive se range dans « À placer » ; un bouton « Réorganiser la suite de
la journée » relance le placement sur les heures restantes (choix de Claude).

### Les séances de prospection et de marketing

Demande de Marc : quand le programme prévoit de la prospection ou du marketing, il y va directement,
et le cockpit lui propose un temps à y passer.

- Ces blocs sont des **séances minutées** : « Mails de prospection, 1 h », « Sales Navigator,
  30 min », « Marketing à arbitrer, 20 min ». La durée découle du rythme de la semaine (nombre de
  mails, de demandes ou d'envois à faire, multiplié par un temps unitaire réglable, ajusté avec le
  temps comme les autres durées).
- Chaque séance porte un **bouton qui ouvre l'écran du module concerné**, dans le bon espace :
  Campagnes (`prospection`) pour les mails, Radar / Sales Navigator (`radar`) pour les demandes de
  connexion, Publications (`publications`) pour le marketing. Elle affiche l'objectif de la séance
  (« 8 mails », « 10 demandes ») et ce qui a été fait.
- Choix de Claude : la séance se coche à la main ; le décompte « fait » se lit dans les activités
  enregistrées par les modules quand elles existent.
- Les modules eux-mêmes ne changent pas dans ce chantier : ils seront retravaillés à part. Le cockpit
  n'en dépend que par un lien d'ouverture et la lecture de leurs activités.

### Ce qui part chez le client, ce qui reste chez Marc

- **Partagé par le relais** : l'avancement des actions du plan, les actions commerciales du CRM de
  l'espace (relances, appels, rendez-vous), les missions confiées et leurs retours, les messages.
- **Reste dans l'OS de Marc** : le découpage en tâches internes, les durées, le planning, la
  répartition du temps, les notes.
- Choix de Claude : aujourd'hui, la synchro `crm/1` du relais envoie toutes les tâches de l'instance
  (`src/partenaires/crm-profil.ts`). Une tâche créée par le découpage du plan porte donc une marque
  « interne » et n'est jamais envoyée (ni au relais, ni à HubSpot). Une relance, un appel ou un
  rendez-vous avec un contact du client est une action commerciale : elle est partagée.
- Le contenu du plan (actions, dates) ne change qu'avec l'accord des deux côtés, selon les règles du
  module plan d'action ; le cockpit ne fait que **proposer** un report.

### La répartition du temps

- **Prévu** : la somme des durées planifiées par espace, sur la semaine et le mois.
- **Réalisé** : estimé à partir des tâches cochées et de leur durée prévue, plus les rendez-vous
  tenus. Aucune saisie d'heures.
- Affiché par espace, en semaine et en mois, à côté de l'objectif d'activité.

### Écrans

Charte actuelle de l'OS (`styles.css`, `interface.css`, `cockpit.css`, icônes de `icons.tsx`), sans
emoji ni effet décoratif.

Cockpit, vue du jour (schéma de disposition, pas de style) :

```
┌───────────────────────────────────────────────────────────────────────┐
│ Mardi 12 janv. · Mandat du jour : [ Mandat A ▾ ]   À traiter : 3     │
├───────────────────────────────┬───────────────────────────────────────┤
│ Programme                     │ Où j'en suis                          │
│ 08:30 Bloc actions (6)  20 min│ Plan mandat A : 2 actions en retard   │
│ 09:00 Tâche 2.4 Cartographie  │ Prochain jalon : 15 janv.             │
│       segment X        2 h    │ Prospection Mon activité :            │
│ 11:00 RDV dirigeant   (agenda)│   rythme 60 % du nécessaire           │
│ 14:00 Tâche 2.5 …    1 h 30   │ Objectif du mois : x mandats / y      │
│ 15:30 Mails prospection 30 min│ Temps semaine : A 60 % · MA 30 % …    │
│       8 mails  [Ouvrir]       │                                       │
│ 16:00 Marketing 20 min        │                                       │
│       2 envois  [Ouvrir]      │                                       │
│ À placer : 1                  │ Reçu par le relais : 2 messages       │
└───────────────────────────────┴───────────────────────────────────────┘
```

Autres vues : la semaine (macro-planning, validation du vendredi, répartition du temps) ; le filtre
par espace (cockpit d'un mandat). « À traiter » (l'Inbox) reste accessible comme aujourd'hui.

## Contraintes

- Dépend du module plan d'action : format commun, statuts et retards, lien action ↔ tâche (lots 1, 3
  et 4 de sa spec) pour la boucle du mandat A ; indicateurs (lot 5) et miroir (lot 6) pour le
  pilotage de l'équipe client.
- Dépend des lots 3 et 4 du relais pour l'avancement et les missions chez un client réel ; considéré
  en service dans cette conception.
- Les routines tournent sur l'exécuteur du poste : poste éteint, pas de planning du matin (le cockpit
  doit le dire et permettre de le lancer à la main).
- **Décision de Marc : seul le découpage du vendredi crée les tâches de Marc.** Le module plan
  d'action ne crée aucune tâche pour Marc : il fournit le lien action ↔ tâches et fait avancer
  l'action quand ses tâches sont cochées. Son objectif 6 (« ce qui est attribué à Marc arrive dans
  son Agenda ») est à corriger dans sa spec en ce sens. Les tâches attribuées à une personne du
  client restent du ressort du module plan d'action (envoi par le relais).
- Fichiers « chauds » (`src/db/metier-tables.ts`, journal des migrations, `package.json`) partagés
  avec le chantier plan d'action : une seule session à la fois.
- Dépôt public : données fictives uniquement dans les tests, maquettes et démos.

## Livraisons proposées, dans l'ordre

| Lot | Contenu | Dépend de | Fini quand |
| --- | --- | --- | --- |
| 1. Mon activité | Objectif d'activité (réglages, taux estimés par Claude puis mesurés), calcul du rythme, mandat du jour (agenda + sélecteur), planning du matin et nouvel écran du jour avec Mon activité, tâches CRM de tous les espaces, Inbox, messages et missions du relais, marketing à arbitrer | rien de nouveau | un jour fictif « Mon activité » se construit à 8 h avec son fond de prospection dosé par l'écart à l'objectif |
| 2. La boucle mandat A | Macro-planning du vendredi lisant le plan d'action, découpage en tâches liées aux actions, validation, planning du matin d'un jour chez le mandat, surcharge et proposition de report | plan d'action lots 1, 3, 4 | sur un plan fictif, le vendredi propose la semaine, la validation crée les tâches, cocher une tâche fait avancer l'action |
| 3. Le pilotage de l'équipe client | Actions de pilotage, indicateurs de l'équipe client, missions confiées depuis le cockpit, avancement par le relais | plan d'action lots 5, 6 ; relais lots 3, 4 | un indicateur fictif qui décroche produit une action « confier une mission », qui revient « faite » |
| 4. L'élargissement | Mandat B (dates relatives, mode « je pilote »), autres mandats, cockpit filtré par espace, répartition du temps prévue et réalisée | lot 2 | deux mandats fictifs et Mon activité se partagent une semaine fictive sans conflit |

Le lot 1 peut démarrer pendant que le module plan d'action se construit. Choix de Claude : le lot 1
lit les messages et missions du relais tels qu'ils existent aujourd'hui (liaison partenaire), par
une lecture commune à tous les espaces ; un mandat relié plus tard par les lots 3 et 4 du relais
s'y branche sans changer le cockpit.

## Choix faits par Claude (à corriger si besoin)

- Le macro-planning tourne le vendredi après-midi, le planning du jour pour 8 h ; heures réglables.
- Semaine non validée : le planning du jour part de la proposition, marquée « non validée ».
- Ordre de placement : retards, puis priorité du chantier, puis échéance.
- Les actions sont regroupées en blocs (pas une ligne d'agenda par relance).
- « Réorganiser la suite de la journée » à la demande, jamais automatiquement pendant la journée.
- Mon activité n'a pas de plan d'action : sa référence est l'objectif d'activité.
- Les durées estimées par l'IA s'ajustent avec le temps (durée prévue des tâches cochées comparée à
  ce que Marc corrige), sans pointage.

## Réalisé au lot 1 (« Mon activité »)

- Choix « mandats actifs » : Mon activité voit tous les mandats actifs de son périmètre ; le
  jour de présence vient de l'invitation « P - » de l'agenda, forçable à la main, avec retour à
  « Selon l'agenda ».
- Objectif : réglages (objectif, date cible, durée, panier, taux, étapes du pipeline, temps unitaires,
  heures, revenus exceptionnels, nom de chaque mandat dans l'agenda) ; taux proposés par Claude à la
  demande (routine `objectif`, liste d'outils fermée, aucun montant transmis à la recherche web), un
  taux saisi n'étant jamais écrasé.
- Table `cockpit_jours` (un programme par instance et par jour), routes `…/cockpit/*`, écran
  « Programme du jour » et « Où j'en suis » dans le cockpit d'une instance `propre` seulement.
- Limites connues : jours fériés non exclus ; chaque lecture du jour relit l'agenda ; les tâches du
  jour sont celles du CRM arrivées à échéance, le macro-planning du vendredi (lot 2) créera celles de Marc.

## Laissé à la réalisation

Noms des tables et des routes, forme des migrations, algorithme de placement dans les créneaux,
nombre minimal de passages pour qu'un taux soit « mesuré », format des messages de la routine,
découpage de chaque lot en plan.

## Points de départ dans le code

- `web/src/pages/Cockpit.tsx`, `Brief.tsx`, `Inbox.tsx`, `cockpit.css` : cockpit actuel.
- `src/pilotage/brief.ts`, `realisees.ts` : rendez-vous du jour, retards, activité récente.
- `src/pilotage/funnel.ts`, `tableau.ts` : entonnoir et tableau de bord.
- `src/crm/schema.ts` (`taches` : type, échéance, durée, heure), `src/crm/pipeline.ts`.
- `src/instances/service.ts` (`perimetre` : Mon activité voit les mandats actifs).
- `src/partenaires/` : relais, objets CRM synchronisés, missions, messages.
- `src/inbox/` : sujets, questions des partenaires, réponses automatiques.
- `src/routines/`, `runner/` : routines de l'exécuteur et leur planification.
- `src/marketing/` : propositions d'envoi.
