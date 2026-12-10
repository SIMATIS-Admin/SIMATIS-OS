# Liens automatiques, montant estimé, prénom et nom séparés

Date : 10 décembre 2026. État : **conception à valider** (rien n'est construit).

## Intention

Préparer SIMATIS OS à échanger ses fiches CRM avec un CRM client (le premier : l'intranet d'un client, par le relais) dont le modèle est voisin mais plus strict : prénom et nom séparés, montant obligatoire sur une affaire, tâche rattachée à une fiche. Marc veut aussi que l'OS lui-même soit plus cohérent : tout ce qui est lié de fait (un contact, son entreprise, l'affaire de cette entreprise) apparaît lié, sans saisie en double.

L'exploration du CRM client (10 décembre) a fixé les écarts avec le profil `crm/1`. Marc a tranché chacun.

## Décisions de Marc

1. **Contact d'une affaire.** Quand une affaire est rattachée à une entreprise, le contact de cette entreprise s'y rattache tout seul ; avec plusieurs contacts, Marc peut en choisir un autre.
2. **Rendez-vous.** Il en faut un objet chez le client, qui est une activité spécifique et garde la trace des échanges. L'OS a déjà cet objet : c'est une demande au client, rien à construire ici.
3. **Prénom et nom séparés** dans l'OS, découpés comme chez le client.
4. **Montant obligatoire** sur une affaire. Au passage Radar → Pipeline, l'OS **propose** un montant (panier moyen ou abonnement moyen) ; Marc le valide ou le modifie.
5. **Tâche en cascade.** Une tâche posée sur un contact se rattache aussi à son entreprise et à l'affaire liée, et apparaît dans les trois fiches. Automatique ; Marc peut retirer un lien à la main. Vrai dans l'OS comme chez le client.
6. Le nettoyage des données du client se fera plus tard (hors périmètre ici).

## Objectifs, hors périmètre, à éviter

- **Objectifs** : les trois comportements ci-dessous livrés et testés ; le format d'échange `crm/1` inchangé pour les partenaires existants.
- **Hors périmètre** : le code du client ; le nettoyage de ses données ; l'objet rendez-vous chez le client ; la brique client du relais (lot 3 du relais).
- **À éviter absolument** : casser l'échange avec Alpes OS ; une fiche réécrite ou un lien supprimé sans le vouloir ; un envoi réel vers un système tiers sans le double verrou.

## Approches considérées (prénom et nom)

| Approche | Principe | Pour | Contre |
| --- | --- | --- | --- |
| **A. Colonnes en plus du nom complet (retenue)** | `prenom` et `nom_famille` ajoutés ; `contacts.nom` reste, recalculé à partir des deux | les ~30 usages du nom complet (fiches, Radar, mails, routines) ne bougent pas ; le « Bonjour Prénom » lit le vrai prénom | deux sources du même fait, à garder synchrones |
| B. Remplacer `nom` partout | plus de nom complet stocké | modèle « pur » | reprise de tous les usages, du connecteur HubSpot et du format d'échange que partage Alpes OS ; plus long et plus risqué pour le même résultat visible |

Choix de Marc : A.

## Conception

### Livraison 1 : liens automatiques (sans migration)

- **Création d'une affaire sur une entreprise** : si aucun contact n'est précisé, l'OS relie le contact de l'entreprise le plus récemment échangé (à défaut, le plus récemment créé) comme contact principal. Le choix d'un autre contact reste possible à la création et sur la fiche. Les liens passent par `assurerLiensPrincipaux` / `lierFiches` (`src/crm/liens.ts`), pour que les liens multiples, la synchro HubSpot et le partage aux partenaires restent cohérents.
- **Création d'une tâche** (`createTache`, `src/crm/taches.ts`) : on complète les liens manquants. Contact seul → son entreprise principale, et son affaire ouverte (celle où il est lié, à défaut la plus récente de son entreprise). Affaire seule → son contact et son entreprise principaux. Entreprise seule → l'affaire ouverte la plus récente. Un lien déjà donné n'est jamais remplacé.
- **Retrait à la main** : les trois liens d'une tâche restent modifiables ; un lien retiré par Marc n'est pas recréé (le champ existant `lienChoisi` marque ce choix).
- **Fiches** : une tâche apparaît dans les trois fiches (elle le fait déjà dès qu'elle porte les trois liens).
- **Non rétroactif** : les tâches et affaires existantes ne sont pas modifiées (à décider plus tard si Marc le veut).

### Livraison 2 : montant obligatoire et proposé (sans migration)

- **Montant proposé** : moyenne des affaires gagnées de l'instance, à mode de facturation égal (pour un abonnement : le mensuel moyen) ; à défaut, moyenne de toutes les affaires ayant un montant ; à défaut, champ vide. Arrondi à l'entier. Fonction pure, testée.
- **Passage Radar → Pipeline** (`POST /api/i/:slug/contacts/:id/affaire`, écran Radar) : une petite fenêtre « Montant estimé : X € — Valider / Modifier » s'ouvre avant la création. La route exige le montant.
- **Création manuelle** (`createOpportunite`) : montant obligatoire, pré-rempli avec la même proposition.
- **Affaires déjà là** (copiées de HubSpot) sans montant : inchangées. Seule la création est contrainte ; la colonne reste nullable.

### Livraison 3 : prénom et nom séparés (migration Drizzle)

- **Schéma** : `contacts.prenom` (texte, nullable) et `contacts.nom_famille` (texte, nullable). `contacts.nom` reste, non nul, et se recalcule à chaque écriture (`prenom` + espace + `nom_famille`).
- **Reprise des contacts existants** : découpage une seule fois par la règle déjà en place (`prenomDe` : civilités ignorées, nom en majuscules reconnu) ; les cas douteux (un seul mot, trois mots ou plus, deux mots non majuscules) sont laissés sans découpage et listés pour Marc plutôt que devinés.
- **Écrans** : fiche contact et formulaires de création avec deux cases ; une seule case reste acceptée (le nom complet est alors la valeur unique, comme aujourd'hui).
- **Connecteur HubSpot** : `firstname` et `lastname` alimentent directement les deux colonnes (aujourd'hui joints dans `nom`) ; l'écriture vers HubSpot utilise les deux champs.
- **Mails** : `salutation` lit `prenom` quand il existe, sinon retombe sur `prenomDe(nom)`.
- **Échanges `crm/1`** : le champ `nom` complet continue de partir seul pour les partenaires existants (format strict inchangé, Alpes OS ne voit aucune différence). Le prénom et le nom voyagent en plus dans les champs maison `x_prenom` et `x_nom_famille`, qui sont prévus par le profil mais ne sont pas encore gérés dans `src/partenaires/crm-profil.ts` : cette livraison ajoute leur lecture et leur écriture, pour les contacts seulement. En connexion « client », le CRM client reçoit ses deux champs ; à la réception, si seul `nom` arrive, on découpe par la même règle.
- **Migration** : numéro à prendre sur `origin/main` au moment de la livraison ; rebaser et renuméroter si besoin (fichiers chauds : `drizzle/meta/_journal.json`, `src/db/metier-tables.ts`).

## Tests

Chaque livraison arrive avec ses tests (`npm run verify`) : liens complétés et jamais écrasés, lien retiré non recréé, plusieurs contacts, cloisonnement entre instances ; montant proposé (cas des trois replis) et refus d'une création sans montant ; découpage prénom/nom (civilités, majuscules, cas douteux), recomposition du nom complet, échange `crm/1` inchangé pour un partenaire existant, salutation. Les écrans se vérifient aussi dans le navigateur.

## Ordre et suite

Livraison 1, puis 2, puis 3, chacune mergée avant la suivante (branches courtes). Ensuite, côté relais : tableau de correspondance envoyé au client avec la demande d'un objet rendez-vous, puis lot 3 du relais.

## Laissé à la réalisation

Formulation exacte des fenêtres et messages, noms des colonnes de l'interface, forme des tests, découpage fin en commits.

## Mes choix (à corriger si besoin)

- Contact par défaut : le plus récemment échangé, sinon le plus récemment créé.
- Affaire par défaut d'une tâche : celle où le contact est déjà lié, sinon la plus récente de l'entreprise.
- Pas de rattrapage des données existantes pour les liens et le montant ; rattrapage des contacts seulement pour prénom et nom, avec liste des cas douteux.
- Champs maison `x_prenom` et `x_nom_famille` plutôt qu'une évolution du profil `crm/1`, pour ne rien changer chez le partenaire existant.
