# Inbox : tri en amont et assistant Claude — design

Même direction graphique que les chantiers précédents : charte actuelle, icônes sobres, aucun emoji.

## Intention (Marc)

L'Inbox contient beaucoup d'entrées et se traite une par une. Marc veut qu'une routine fasse le tri avant de la lui soumettre, avec un maximum d'automatisation et un simple acquittement de sa part. Il veut ensuite un assistant Claude dans la même fenêtre, pour agir vite sur la masse des entrées ou sur une entrée en particulier. Le but : vider l'Inbox en quelques minutes.

## Constat

- Aucune action groupée : la case à cocher marque aussitôt « traité ».
- Trois statuts seulement (`a_traiter`, `tache`, `traite`). Rien pour « sans suite ».
- La priorité est presque toujours 3 : l'outil de dépôt de la routine ne l'accepte pas.
- Beaucoup d'entrées arrivent sans la routine Inbox (LinkedIn, site, Test de VMA, partenaire, Autis, signaux). Le tri doit porter sur toute l'Inbox ouverte.
- « Avec Claude » existe mais ne sait que créer une entrée.

## Approches

- **A (retenue) : une routine de tri confiée à Claude, des paquets à acquitter.** Claude lit chaque entrée ouverte et propose une décision avec sa raison. Marc acquitte par paquet. Jugement fin, s'adapte à tous les types d'entrées ; coûte un passage de routine par jour.
- **B : règles codées uniquement** (par type, origine, ancienneté). Immédiat et gratuit, mais ne lit pas le contenu : ne distingue pas un mail qui mérite réponse d'un mail sans intérêt. Écartée comme seule solution ; les doublons évidents restent toutefois détectés par le code (même contact, même objet).
- **C : le tri applique seul, sans acquittement.** Écartée : contraire au principe « rien d'irréversible sans Marc » de la conception d'origine.

Pour l'assistant : reprise du mécanisme de la conversation du Plan d'action (Claude rend un texte et un jeu fermé d'opérations, cochées d'avance, « Appliquer » ou « Écarter »). Les échanges passent par l'exécuteur du poste, comme choisi en octobre pour « Avec Claude » ; pas de clé API. Une dizaine de secondes par réponse, poste allumé.

## Le tri

### Décisions possibles

Pour chaque entrée `a_traiter`, la routine propose une seule décision, avec une raison d'une phrase :

| Décision | Effet à l'acquittement |
| --- | --- |
| `classer` | l'entrée passe « sans suite » |
| `tache` | l'entrée devient une tâche (action existante), échéance proposée |
| `repondre` | aucun effet en lot : une réponse est préparée, Marc l'ouvre et la relit |
| `doublon` | l'entrée passe « sans suite », rattachée à l'entrée qu'elle double |
| `a_voir` | aucun : Marc tranche lui-même |

La routine peut aussi fixer la priorité (1 à 5) de ce qui reste.

### Règles

- Nouveau statut `sans_suite`, distinct de `traite` : une entrée sans suite n'est pas reportée dans le second cerveau.
- La proposition est stockée sur l'entrée (décision, raison, date, entrée doublée). Aucune ligne supplémentaire dans l'Inbox.
- Un choix de Marc n'est jamais écrasé : une entrée qu'il a modifiée, remise à traiter ou sortie d'un paquet n'est plus proposée par le tri.
- Une entrée déjà triée n'est pas retriée, sauf si elle a changé depuis.
- Rien n'est envoyé. Tout acquittement se défait pendant la session (« Annuler ») : les entrées reviennent à traiter, et une tâche créée par l'acquittement est supprimée si elle n'a pas été touchée.
- Dans Mon activité, qui agrège plusieurs espaces, un acquittement est réparti par espace côté serveur.

### Déclenchement

Routine « Tri de l'Inbox », par espace, planifiée après la routine Inbox du matin, et lançable par un bouton « Trier maintenant ». Sa skill vit dans le second cerveau, comme les autres. Elle lit les entrées par un outil MCP et rend ses propositions par un autre ; elle n'a aucun outil d'écriture ailleurs.

### Écran

En tête de l'Inbox, quand un tri attend :

```
Tri du 22/12 · 47 entrées
▸ À classer sans suite (21)        [Acquitter]
▸ À transformer en tâche (9)       [Acquitter]
▸ Réponse prête à relire (6)       [Voir]
▸ Doublons regroupés (4)           [Acquitter]
▸ À voir vous-même (7)
```

Un paquet s'ouvre : lignes cochées d'avance, raison en regard, décocher retire la ligne du paquet. Après acquittement, un bandeau « 21 entrées classées · Annuler ». La liste habituelle reste dessous, avec un filtre « Sans suite » pour retrouver ce qui a été classé.

La liste gagne aussi une sélection multiple : la case de chaque ligne sélectionne au lieu de marquer « traité », et une barre d'actions apparaît (traité, sans suite, priorité, échéance). La transformation en tâche par lot arrive avec les paquets (livraison 2).

## L'assistant

Panneau à droite de la liste, repliable. Deux portées :

- **le lot** : les entrées sélectionnées, ou à défaut celles du filtre affiché ;
- **une entrée** : celle qui est ouverte.

Marc écrit une consigne (« classe tout ce qui vient du site », « prépare une réponse courte »). Claude répond par un texte et des opérations, cochées d'avance, à appliquer ou écarter. Jeu fermé d'opérations : classer sans suite, transformer en tâche, fixer priorité, fixer échéance, remettre à traiter, préparer une réponse (brouillon rangé dans l'entrée, jamais envoyé).

Sa file d'échanges a sa propre boucle dans l'exécuteur, pour ne pas attendre derrière une tâche longue.

## Livraisons

1. Statut « sans suite », sélection multiple et actions groupées à la main, annulation.
2. Routine de tri, paquets et acquittement.
3. Assistant sur un lot.
4. Assistant sur une entrée (réponse préparée).

## Non-objectifs

Aucun envoi de mail ou de message par le tri ou l'assistant. Pas d'application automatique sans acquittement. Pas de règles de tri réglables à l'écran dans cette version. Pas de « reporter à plus tard » : changer l'échéance en tient lieu.

## Paris pris sans réponse de Marc

Les cinq paquets ci-dessus sont une proposition : Marc n'a pas encore dit ce qui encombre son Inbox. À revoir après le premier tri réel.

## À la charge du constructeur

Colonnes exactes et migration, vérification que le report au second cerveau ignore `sans_suite`, effet du nouveau statut sur le compteur et sur la règle « un sujet par clé, pour toujours », plafond de 200 entrées par espace, nouvelle clé de routine, textes de l'écran, tests avec des entrées fictives.
