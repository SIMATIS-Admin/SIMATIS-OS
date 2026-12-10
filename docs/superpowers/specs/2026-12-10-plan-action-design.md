# Module « Plan d'action » : le socle de chaque mission

Date : 10 décembre 2026. État : **conception à valider par Marc**, rien n'est construit.
Dépôt public : les exemples ci-dessous sont fictifs (« client A », « client B »). Les deux plans réels
qui ont servi de modèle restent hors du dépôt.

## Intention

Aujourd'hui, chaque plan d'action de mission est un document produit par Claude (un Gantt en PDF, une
page HTML) : beau le jour où il est présenté, figé ensuite. Marc veut un module de l'OS où le plan
d'action **naît, vit et se suit pendant toute la mission** : actions, sous-actions, responsables,
matrice RACI, jalons, revues, indicateurs. Un peu comme MS Project, au service d'un consultant qui
pilote plusieurs missions à la fois.

Le plan sert d'abord à Marc pour s'organiser. Il a aussi un **miroir chez le client** : l'équipe du
client voit où on en est et ce qui est en retard, reçoit les actions qui lui sont attribuées, signale
leur avancement et **propose** des modifications. Marc décide seul de les accepter.

Le plan est le point de départ de toute l'intervention, quelle que soit la façon dont la mission a
commencé : un diagnostic d'endurance commerciale, un atelier stratégique, ou de simples discussions et
un contrat.

Le futur cockpit lira les données du module. Le module ne dépend pas du cockpit et n'est pas conçu
pour lui.

## Les deux plans de référence (anonymisés)

| | Client A (entrée : diagnostic) | Client B (entrée : discussions et contrat) |
| --- | --- | --- |
| Durée | 12 mois, deux semestres | 10 mois, quatre phases contractuelles |
| Structure | 5 chantiers, ~30 actions | 4 chantiers avec priorité, ~35 actions numérotées (1.1, 1.2…) |
| Dates | relatives (M1 à M12), démarrage « par hypothèse » : tout glisse si le démarrage glisse | réelles, au jour près |
| Responsabilité | deux modes qui se succèdent sur une même action : « je mène », puis « tenu par l'équipe, que je pilote » | un responsable par action, parfois plusieurs (consultant + dirigeant, consultant + tiers) |
| Jalons | bilans trimestriels, bilan du mois 6 avec décision sur la suite | 7 jalons, dont un objectif chiffré final |
| Référence | aucune | le calendrier du contrat : chaque étape est comparée à sa date contractuelle |
| Autres | — | livrable par action, activités continues (rituels), priorités de chantier |

Le format commun doit couvrir les deux sans forcer l'un dans la forme de l'autre.

## Objectifs

1. Un plan d'action par mission, rattaché à l'**instance du client** (type `mandat`), activable comme
   les autres modules de l'instance.
1 bis. **Plan commercial avant la signature** : après un diagnostic (c'est ainsi que Marc prospecte),
   un plan en dates relatives, moins détaillé, envoyé comme élément de l'offre avec le rapport. À la
   signature, il donne naissance au **plan formel** de la mission, plus détaillé, qui sert de base au
   travail.
2. **Naissance assistée** : Claude rédige un premier jet à partir de la source (rapport de
   diagnostic, export de l'atelier stratégique, notes et transcriptions de discussions, contrat).
   Marc le retravaille dans le tableau, sur le Gantt (glisser, étirer) ou en conversation avec Claude.
3. **Validation** : le client ne voit rien avant que Marc valide. La version validée devient la
   **référence**. Une référence externe (calendrier d'un contrat) peut s'y ajouter.
4. **Suivi** : avancement, retards, jalons atteints ou manqués, revues préparées et comptes rendus,
   historique de tous les changements et arbitrages.
5. **Responsabilités** : acteurs SIMATIS, client et tiers ; RACI par action, avec passage de relais
   daté sur une même action.
6. **Tâches** : ce qui est attribué à Marc arrive dans son Agenda ; le cocher fait avancer le plan.
   Ce qui est attribué à une personne du client arrive dans le CRM du client.
7. **Indicateurs automatiques dès le départ**, calculés sur la copie du CRM client que l'OS tient par
   le relais. Saisie manuelle seulement en exception.
8. **Miroir client par le relais** : même module, en mode miroir, dans le CRM du client (qui a le
   modèle de données de l'OS).
9. **Mode dégradé** : pour un client sans CRM branché (pas d'outil, ou refus d'en installer un), une
   page web du plan publiée par SIMATIS.
10. **Export PDF** pour les réunions, au style du Gantt du client A (A3 paysage).

## Non-objectifs

- Le nouveau cockpit (chantier à part, qui lira ce module).
- Un outil de gestion de projet générique (charge, coûts, chemin critique calculé) : le module sert
  des missions commerciales, pas des chantiers de construction.
- Construire le CRM d'un client (hors périmètre du relais aussi) ; seul le module miroir s'y ajoute.
- Modifier la méthode de l'atelier stratégique ou du diagnostic : ils restent des portes d'entrée.

## Anti-objectifs (échec même si « ça marche »)

- Le client modifie directement le plan : il ne fait que proposer et signaler l'avancement de ses
  propres tâches.
- Une information privée de Marc (notes, commission, hypothèses internes) visible chez le client.
- Un membre de l'équipe du client qui voit une partie que Marc ne lui a pas ouverte, ou qui agit
  sur une autre partie que la sienne.
- Les données d'un client visibles chez un autre (cloisonnement du relais).
- Un plan qui redevient un document figé : toute modification après validation laisse une trace.
- Un nom de client, un montant ou un contenu de méthode réel dans le dépôt.

## Approches étudiées

| Approche | Principe | Pour | Contre |
| --- | --- | --- | --- |
| **1. Module dans l'OS, miroir par le relais (retenue)** | Données structurées dans l'OS ; le relais porte le plan validé vers le CRM client, qui affiche le même module en mode miroir ; avancement et propositions reviennent par le relais | un seul module, deux modes ; le tuyau existe ; les indicateurs se calculent sur la copie CRM déjà présente | pas de miroir pour un client sans CRM branché |
| **2. Module dans l'OS, page client publiée par SIMATIS** | Page web sécurisée hébergée à côté du relais ; tâches toujours envoyées au CRM | marche sans CRM branché | deuxième interface, accès à gérer, données hors de chez Marc et du client |
| 3. Faire grandir l'étape « Feuille de route » de l'atelier | Le plan reste un bloc JSON de l'atelier | le plus rapide | atelier rattaché à « Mon activité », pas de tâches, de responsables ni de propositions |

Écartées d'emblée : continuer avec des documents générés (pas d'état vivant) ; brancher l'OS
directement sur le CRM client (refusé lors du cadrage du relais).

**Décision de Marc : approche 1. L'approche 2 sert de mode dégradé** quand le client n'a pas de CRM
branché ou ne souhaite pas qu'un outil soit installé ; dans ce cas, la page web permet au client de
s'organiser et à Marc aussi.

## Décisions prises avec Marc

| Sujet | Décision |
| --- | --- |
| Où vit le plan | Dans l'OS de Marc : c'est l'original. Le client en a un miroir. |
| Rôle du client | Voir l'état, les retards, ses actions ; signaler l'avancement de ce qui lui est attribué ; proposer des changements (délai, contenu, amélioration). Marc arbitre. |
| Attribution | Marc attribue actions, sous-actions, tâches ou jalons à plusieurs personnes du client (3 ou 4 par mission, chacune sur son domaine). |
| Naissance | Premier jet de Claude depuis la source, retravaillé par Marc (tableau, Gantt, conversation), validé avant tout partage. |
| Indicateurs | Remontée automatique dès le départ, depuis le CRM client. |
| CRM clients | Même modèle de données que l'OS, branchés au relais. |
| Approche | 1, avec 2 en mode dégradé. |
| Cockpit | Hors sujet ici ; il lira le module. |
| Visibilité chez le client | Selon l'utilisateur. Chaque acteur du client a un profil : **dirigeant** (voit tout le plan) ou **membre de l'équipe**. Un membre voit sa partie, **plus les parties que Marc choisit de lui montrer**, avec un niveau de visibilité réglable. |
| Droits d'un membre | Il n'agit que sur **sa partie** (avancement, commentaire, proposition de modification), même s'il voit d'autres parties : celles-ci restent en lecture seule. |
| Avant la signature | Un **plan commercial** existe : élément de l'offre, envoyé avec le rapport de diagnostic, en dates relatives. Une fois le client d'accord, il est repris plus formellement et détaillé : c'est le **plan formel**, base de la mission. |

## Conception

### Le format commun

```
Plan d'action (instance du client)
 ├─ Source : diagnostic | atelier | discussions | autre (+ lien vers l'objet source)
 ├─ Démarrage : date, « hypothèse » ou « confirmée »
 ├─ Phases : libellé, début, fin (semestres, phases d'un contrat)
 ├─ Acteurs : camp (SIMATIS | client | tiers), lien vers un contact de l'instance ou libellé libre
 │            (« prestataire »), domaine
 ├─ Chantiers : numéro, titre, priorité, couleur, ordre
 │   └─ Actions : réf. (1.1), titre, livrable, début, fin, « continue » (rituel), statut, avancement
 │       ├─ Sous-actions (un niveau suffit ; même forme qu'une action)
 │       └─ Responsabilités : acteur, rôle RACI (R, A, C, I), période (de… à…)
 ├─ Jalons : date, type (jalon | revue | bilan | décision), action liée éventuelle
 │   └─ Revue : préparation, compte rendu, décisions
 ├─ Indicateurs : mesure (catalogue ou manuelle), période, cible, valeur de départ
 │   └─ Relevés : date, valeur, source (auto | manuel)
 ├─ Références : version validée n (instantané daté) ; référence externe (dates d'un contrat)
 ├─ Propositions du client : objet visé, changement demandé, raison, auteur, décision de Marc
 └─ Historique : qui a changé quoi, quand, pourquoi (y compris les arbitrages)
```

- **Responsabilité par période** : le passage « Marc mène » → « l'équipe tient, Marc pilote » du
  client A s'écrit comme deux responsabilités datées sur la même action (R = Marc puis R = l'équipe,
  A = Marc tout du long). Le Gantt colore chaque segment selon le responsable du moment.
- **Dates relatives** : un plan peut démarrer « par hypothèse ». Changer la date de démarrage décale
  d'autant toutes les dates non réalisées ; l'affichage peut montrer M1…M12 ou les dates réelles.
- **Statut d'une action** : à venir, en cours, faite, bloquée, abandonnée. **En retard** = date de
  fin passée sans être faite, ou jalon passé non atteint. Calculé, jamais saisi.
- **Champs privés** : notes de Marc et tout champ marqué privé ne partent jamais au miroir ni dans
  l'export « client » (même principe que l'écran partagé de l'atelier).

### Cycle de vie

```
AVANT LA SIGNATURE (entreprise de « Mon activité », comme l'atelier stratégique)
Plan commercial : brouillon ──(Marc valide)──▶ envoyé avec l'offre (PDF) ──▶ figé
                                                                              │ client signe
APRÈS LA SIGNATURE (instance du mandat)                                       ▼
Plan formel : brouillon (repris du plan commercial, détaillé)
     ──(Marc valide)──▶ Validé v1 = référence ──▶ Actif (suivi) ──▶ Clos
     ▲                              │
     └── conversation, tableau, Gantt   modifications après validation : tracées ;
                                        Marc peut figer une nouvelle version (v2…)
```

- **Plan commercial** : même format, mais rattaché à une entreprise de « Mon activité » (l'instance
  du mandat n'existe pas encore). Dates relatives (M1…), niveau de détail libre, ni tâches, ni
  miroir, ni indicateurs. Son rôle : être lu et exporté en PDF avec l'offre. Une fois envoyé, il est
  figé : c'est « ce qui a été vendu ».
- **Passage au plan formel** : à la signature, Marc crée le plan formel dans l'instance du mandat à
  partir du plan commercial (copie, pas déplacement). Le plan commercial reste consultable et peut
  servir de référence (« prévu à l'offre » / « prévu au plan formel » / « réalisé »).

### Naissance d'un plan

- **Depuis l'atelier stratégique** : reprise de l'export existant `simatis-os/plan-action-brouillon`
  (objectifs et actions par trimestre).
- **Depuis un diagnostic** : Claude lit le rapport et ses préconisations.
- **Depuis des discussions** : notes, transcriptions de visios, contrat (PDF), mails.
- Dans les trois cas, Claude produit un brouillon dans le format commun. La méthode de rédaction
  (trames, règles, voix de Marc) vit dans le second cerveau et dans les skills existantes ; le dépôt
  ne contient que la mécanique.
- **Conversation** : depuis le plan, Marc demande un changement à Claude (« décale le chantier 3 d'un
  mois », « ajoute une revue trimestrielle ») ; Claude propose le changement, Marc l'applique.

### Écrans (côté Marc)

- **Accueil du module** dans l'instance : le plan, son état, ses retards, ses prochains jalons.
- **Vue Gantt** : chantiers repliables, barres par action (couleur = camp du responsable du moment),
  activités continues hachurées, jalons en losange, phases en bandeau, ligne « aujourd'hui »,
  référence en fantôme (écart visible). Zoom mois / semaine. Glisser pour déplacer, étirer pour
  allonger.
- **Vue tableau** : réf., action, responsables, début, fin, livrable, statut ; édition en ligne.
- **Vue RACI** : actions × acteurs.
- **Vue indicateurs** : cible, relevés, courbe, tendance.
- **Revues** : préparation générée (fait, en retard, propositions en attente, indicateurs), compte
  rendu, décisions appliquées au plan.
- **Export PDF** A3 paysage, version « client » sans champs privés.

Style : charte actuelle de l'OS, sans emoji ni effet décoratif (règle du chantier « menu et cockpit »).

### Tâches et Agenda

- Une action ou sous-action dont Marc est responsable sur une période produit une tâche dans son
  Agenda, liée à l'action. Cocher la tâche met à jour l'action ; changer l'action met à jour la tâche.
- Une action attribuée à une personne du client part dans le CRM du client comme tâche (par le
  relais), et son statut revient.

### Indicateurs automatiques

- Calculés dans l'OS sur la copie du CRM client tenue par le relais : rendez-vous, opportunités
  créées ou qualifiées, montant du pipeline, commandes signées, taux de réponse, et toute mesure du
  catalogue qui s'appuie sur les champs `crm/1`.
- Relevé à la fréquence de l'indicateur (semaine, mois, trimestre), conservé pour la courbe.
- Saisie manuelle possible pour un chiffre hors CRM ou avant que le CRM ne tourne.

### Miroir chez le client (approche 1)

- Le plan validé part par le relais, puis ses changements au fil de l'eau.
- Le CRM client l'affiche avec le même module en **mode miroir**, selon l'utilisateur connecté :
  plan complet pour un dirigeant ; pour un membre de l'équipe, sa partie et les parties que Marc lui
  a ouvertes, au niveau choisi. Chacun signale l'avancement de ses propres tâches (fait, en cours,
  bloqué + commentaire) et peut proposer une modification (objet, changement, raison) sur sa partie
  seulement.
- Chaque acteur client du plan est relié à un utilisateur du CRM client ; c'est ce lien qui donne
  sa vue. Le filtre se fait **avant l'envoi** quand c'est possible : une donnée qu'un membre ne doit
  pas voir ne devrait pas dépendre du seul écran du CRM client pour rester cachée (à arbitrer à la
  réalisation du lot 6, selon ce que permet le relais).
- Retour par le relais : avancement → mis à jour dans le plan de Marc ; proposition → **Inbox de
  Marc** (mécanisme des propositions existant : valider ou écarter) → décision renvoyée au client et
  inscrite à l'historique.
- Règle propre au plan, à l'inverse de la règle CRM du relais (« les données vivent chez le
  client ») : **l'original du plan vit chez Marc**, le client n'en a qu'une copie.

### Mode dégradé (approche 2)

Page web du plan publiée par SIMATIS pour un client sans CRM branché : mêmes droits que le miroir
(lecture, avancement de ses tâches, propositions). Hébergement, accès des personnes du client et
données hors de l'OS : **cadrage à part**, au moment où un client en aura besoin.

## Contraintes

- Le miroir dépend des lots 3 (brique client) et 4 (tâches et messages) du relais, pas encore livrés.
- Le relais ne transporte que de petits messages : le plan part en morceaux (instantané par chantier,
  puis changements), pas en un seul gros envoi.
- Les CRM clients doivent tourner en continu pour relever leur boîte ; quand l'OS est éteint, rien
  n'est relevé (repris au retour dans la limite de 30 jours).
- Fichiers « chauds » (`src/db/metier-tables.ts`, journal des migrations, `package.json`) : une seule
  session à la fois.
- Dépôt public : uniquement des données fictives dans les tests, maquettes et démos.

## Livraisons proposées, dans l'ordre

| Lot | Contenu | Fini quand |
| --- | --- | --- |
| 1. Le socle | Format commun en base, plan rattaché à une instance ou (plan commercial) à une entreprise de « Mon activité », vue tableau éditable, création à la main, plan fictif de démonstration | un plan fictif complet (chantiers, actions, sous-actions, acteurs, RACI, jalons) se crée et se relit |
| 2. Le Gantt | Gantt interactif, phases, jalons, responsabilité par période, démarrage par hypothèse et décalage, vue RACI, export PDF | le plan fictif du client A se redessine à l'identique et s'exporte en PDF |
| 3. La naissance | Reprise de l'export de l'atelier, brouillon par Claude depuis diagnostic ou notes, conversation de modification, plan commercial envoyé et figé, passage au plan formel à la signature, validation et références | un plan commercial fictif né d'un diagnostic devient, à la signature, un plan formel validé dont la v1 sert de référence |
| 4. Le suivi | Statuts et retards, lien avec l'Agenda, revues (préparation, compte rendu, décisions), historique, référence externe (contrat) | cocher une tâche fait avancer le plan ; une revue fictive se prépare et s'applique |
| 5. Les indicateurs | Catalogue de mesures sur la copie CRM, relevés, courbes ; saisie manuelle en exception | sur une instance fictive reliée, un indicateur se met à jour tout seul |
| 6. Le miroir client | Profil de message « plan » sur le relais, module en mode miroir dans la brique client, avancement et propositions en retour, Inbox | une proposition fictive faite côté client arrive dans l'Inbox, est acceptée, et le client voit la décision |
| 7. Le mode dégradé | Page web publiée par SIMATIS | cadrage à part |

Les lots 1 à 5 ne dépendent pas du relais. Le lot 6 attend les lots 3 et 4 du relais.

## Points de départ dans le code

- `src/atelier/` et `web/src/pages/atelier/exports.ts` : export `plan-action-brouillon`.
- `src/diagnostic/` : rapport et préconisations (source d'un brouillon), conversation par étape
  (`chat.ts`) comme modèle de conversation avec Claude.
- `src/crm/schema.ts` (`taches`) : tâches et Agenda.
- `src/propositions/` : propositions validées ou écartées depuis l'Inbox (`registry.ts`).
- `src/partenaires/` : relais, connexion « client », missions, synchro `crm/1`.
- `src/pilotage/` (`funnel.ts`, `tableau.ts`) : calculs existants réutilisables pour les indicateurs.
- `src/instances/schema.ts` : modules activables par instance (`config.modules`).
- `src/journal/` : journal d'événements, pour l'historique.

## Choix faits par Claude (à corriger si besoin)

- Plusieurs plans possibles par instance (ex. une feuille de route par année), un seul **actif**.
- Un seul niveau de sous-actions sous une action.
- Le statut « en retard » est calculé, jamais saisi.
- Les tâches du client passent par le mécanisme de tâches du relais (lot 4 du relais), sans tuyau
  propre au plan.
- **« Sa partie »** = les actions et sous-actions dont il est **responsable (R)** sur la période en
  cours, avec les jalons et revues qui s'y rattachent. Là où il est seulement A, C ou I, l'action lui
  est visible, en lecture seule.
- **Parties en plus** : Marc ouvre à un membre un chantier entier, une action, les indicateurs ou
  l'avancement global. Par défaut, rien de plus que sa partie.
- **Niveaux de visibilité** sur une partie ouverte : **aperçu** (titre, dates, statut et retard) ou
  **détail** (en plus : sous-actions, livrables, responsables, commentaires). Sa propre partie est
  toujours en détail.
- Plusieurs dirigeants possibles sur un même plan.
- Le plan formel est une **copie** du plan commercial, pas un déplacement : le plan commercial reste
  tel qu'il a été envoyé.

## Laissé à la réalisation

Noms des tables et des routes, forme exacte des migrations, découpage de chaque lot en plan,
bibliothèque ou code maison pour le Gantt, format exact des messages « plan » sur le relais.
