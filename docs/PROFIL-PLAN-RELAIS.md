# Profil « plan/1 » : le plan d'action dans le CRM d'un client

Pour la personne qui écrit la brique client, ou l'adaptation d'un CRM, chez un client relié par une connexion de type « client ». Les noms et valeurs des exemples sont fictifs.

## Principe

L'original du plan vit dans SIMATIS OS ; le CRM du client n'en garde qu'une **copie en lecture**. L'OS envoie à chaque personne du client le plan qu'elle a le droit de voir, déjà filtré : une note privée ou une action hors de son périmètre ne quitte jamais l'OS. La personne peut, depuis le CRM, signaler l'avancement d'une action dont elle est responsable ou proposer une autre date de fin. Marc décide dans l'Inbox de l'OS ; la décision revient dans la copie.

Le kit `os-agents-relay` et le relais ne changent pas. Le profil voyage dans un **message libre** : enveloppe de type `message`, sans mission, avec `metadata.type = "info"`, `metadata.profil = "plan/1"`, un texte d'une ligne pour l'humain et une partie `data` qui porte le contenu. Un CRM qui ne connaît pas le profil y voit un message ordinaire. Reconnaître un message du profil : `metadata.profil === "plan/1"` et `data.profil === "plan/1"`.

## Identifier la personne

Chaque personne du client reçoit de Marc, dans l'OS, un accès rattaché à **son identifiant dans le CRM du client** (`personne`). La brique doit donc savoir, pour un utilisateur connecté, quel est cet identifiant, et ne montrer que les messages dont `personne` est le sien.

## De l'OS vers le CRM

Tous les messages portent `profil: "plan/1"` et un `genre`.

### `plan` : l'instantané d'une personne

À chaque changement de ce que voit la personne (avancement, date, décision de Marc, nouveau jalon), l'OS renvoie son plan **en entier**, en une ou plusieurs parties de 120 Ko au plus.

```json
{
  "profil": "plan/1",
  "genre": "plan",
  "instantane": "6f1c1c5e-0000-4000-8000-000000000001",
  "partie": 1,
  "parties": 2,
  "planId": "00000000-0000-4000-8000-000000000500",
  "personne": "utilisateur-17",
  "publieLe": "2027-03-10T12:00:00.000Z",
  "empreinte": "…64 caractères hexadécimaux…",
  "contenu": { "plan": {}, "personne": {}, "chantiers": [], "actions": [], "responsabilites": [], "jalons": [], "indicateurs": [], "propositions": [] }
}
```

- Les parties d'un même instantané partagent `instantane` ; elles peuvent arriver dans le désordre. La **première** porte `plan`, `personne` (le nom et le profil, `dirigeant` ou `membre`), `chantiers`, `jalons`, `indicateurs` et `propositions` ; toutes portent des `actions` et leurs `responsabilites`.
- Tant que les `parties` d'un instantané ne sont pas toutes arrivées, la copie en cours ne change pas. Quand elles sont toutes là, **on remplace** la copie de cette personne et de ce plan, sans fusionner. Un instantané plus ancien (`publieLe`) que la copie ne la remplace pas.
- `empreinte` est celle du contenu : deux instantanés de même empreinte sont identiques.
- Contenu d'une action : `id`, `chantierId`, `parentId`, `ref`, `titre`, `livrable`, `debut`, `fin`, `continue`, `statut` (`a_venir`, `en_cours`, `faite`, `bloquee`…), `avancement` (0 à 100 ou `null`), `roles` (de cette personne : `R`, `A`, `C`, `I`) et `signalable` (vrai si elle est responsable `R` : seule cette personne signale l'avancement).
- `propositions` : les propositions de date de cette personne avec leur issue (`en_attente`, `acceptee`, `ecartee`).
- `indicateurs` n'est rempli que pour un dirigeant, ou pour un membre à qui Marc a ouvert les indicateurs.
- **Parties ouvertes à un membre** (champs optionnels, absents tant que rien n'est ouvert : un CRM qui les ignore reste correct). Marc peut ouvrir à un membre, en plus de ses actions, un chantier, une action, les indicateurs ou l'avancement global. Une action reçue en plus porte alors les mêmes champs, avec `roles: []` et `signalable: false` (lecture seule), et :
  - `niveau: "apercu"` quand elle n'est ouverte qu'en aperçu : seuls `titre`, `debut`, `fin`, `continue` et `statut` sont renseignés ; `livrable` et `avancement` valent `null`, ses sous-actions et ses responsabilités ne sont pas envoyées. Sans `niveau`, l'action est complète (détail).
  - `avancementGlobal: { "faites": n, "total": m }` (dans la première partie) : actions principales faites sur le total, hors abandonnées ; envoyé au dirigeant, et à un membre à qui l'avancement a été ouvert.
  - Une action où la personne a un rôle reste toujours complète et signalable, quelle que soit l'ouverture. Fermer une partie la retire de l'instantané suivant : la brique remplace la copie, elle n'a rien à supprimer elle-même.

### `retrait`

```json
{ "profil": "plan/1", "genre": "retrait", "planId": "…", "personne": "utilisateur-17" }
```

L'accès est révoqué, il a expiré ou le plan est clos : **effacer** la copie de cette personne pour ce plan.

## Du CRM vers l'OS

### `retour`

Un message libre du même profil, `genre: "retour"`. Le champ `id` est choisi par le CRM et **unique par retour** (1 à 80 caractères : lettres, chiffres, `_`, `-`) : un retour envoyé deux fois n'a qu'un effet, on peut donc renvoyer sans risque en cas de doute.

Avancement (la personne doit être responsable `R` de l'action) :

```json
{
  "profil": "plan/1", "genre": "retour",
  "id": "ret-0001", "planId": "00000000-0000-4000-8000-000000000500", "personne": "utilisateur-17",
  "recuLe": "2027-03-11T09:30:00.000Z",
  "type": "avancement", "actionId": "00000000-0000-4000-8000-000000000001",
  "statut": "en_cours", "avancement": 40
}
```

`statut` : `en_cours`, `faite` (l'avancement passe à 100) ou `bloquee`. « abandonnée » et « à venir » restent la décision de Marc.

Proposition de date (la personne doit être responsable `R` ou garante `A`) :

```json
{
  "profil": "plan/1", "genre": "retour",
  "id": "ret-0002", "planId": "00000000-0000-4000-8000-000000000500", "personne": "utilisateur-17",
  "recuLe": "2027-03-11T09:35:00.000Z",
  "type": "proposition", "actionId": "00000000-0000-4000-8000-000000000001",
  "nouvelleFin": "2027-05-20", "motif": "Le prestataire est en retard"
}
```

La proposition **ne change rien** tant que Marc n'a pas validé ; sa décision revient dans l'instantané suivant (`propositions`).

## Ce que l'OS fait d'un retour

L'OS vérifie tout, le CRM n'a pas à le faire : accès et plan connus, accès non révoqué ni expiré, droits de la personne sur l'action, statut et date valides. Un retour refusé reste visible dans l'onglet Partage du plan (« refusé » et la raison) ; il n'est pas renvoyé au CRM. Un retour mal formé, d'une personne inconnue ou d'un autre plan est ignoré et journalisé, sans bloquer la relève.

## Garde-fous

- Envoi réel seulement quand le verrou du serveur (`REAL_WRITES=on`) et l'interrupteur d'écritures réelles de l'instance sont tous deux ouverts ; sinon l'OS prépare tout « à blanc » et n'envoie rien.
- Le relais garde un message non relevé 30 jours au plus.
- Un CRM ne modifie jamais le plan lui-même, ne le recopie pas ailleurs et n'en garde pas d'historique : seule la dernière copie compte.
