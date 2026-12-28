# Routines fiables : design

Première livraison de la refonte du Cockpit et des routines, approuvée par Marc le 28/12/2026 (ordre : fiabiliser, vraies relances, nouvel écran, semaine et clients).

## Intention

Le matin, le travail préparé par Claude doit être là, ou l'OS doit dire clairement pourquoi il n'y est pas et quoi faire. Aujourd'hui, une exécution sur deux finit « en échec », le plus souvent sans que rien soit cassé, et le Cockpit n'en dit rien.

## Constat (exécutions de décembre)

| Cause | Ce qui se passe |
| --- | --- |
| Mac en veille | La demande est abandonnée après 15 minutes et n'est jamais refaite dans la journée. |
| Réveils de maintenance | La nuit, le Mac se réveille quelques secondes tous les quarts d'heure. L'exécuteur en profite pour prendre une demande, le Mac se rendort, la routine reste figée et bloque les suivantes pendant 3 heures. |
| Session Claude expirée | Chaque lancement s'arrête en deux secondes (« code 1 »). Toutes les demandes du jour sont consommées pour rien. |
| Remarque prise pour un échec | Un agenda non branché, signalé par une routine qui a fait son travail, classe l'exécution « en échec ». Le tri de l'Inbox, qui attend une routine réussie, ne part alors jamais. |
| Signe de vie absent | L'exécuteur ne se signale qu'entre deux séries : pendant une longue série, l'OS le croit arrêté. |

Hypothèse non prouvée : un lancement coupé par la veille pendant le renouvellement de la session Claude peut faire perdre cette session. Ne plus rien lancer pendant ces réveils devrait aussi réduire les déconnexions.

## Approches

- **A (retenue) : une demande attend son tour.** Mac en veille ou Claude déconnecté : la demande reste en attente et part dès que possible, jusqu'à la fin de la journée. Un nouvel essai est réservé aux vraies interruptions. Peu de code, aucun faux échec à rattraper.
- **B : laisser échouer, puis redemander.** Chaque réveil crée des échecs suivis de rattrapages. L'historique reste illisible et il faut des règles pour distinguer les échecs à refaire. Écartée.
- **C : déplacer l'exécuteur sur le serveur, toujours allumé.** Seule façon d'avoir le travail prêt à 6 h 30 quand le Mac dort. Demande une connexion Claude sur le serveur et une place pour le second cerveau ; les routines qui pilotent Chrome resteraient sur le Mac. À étudier à part : A reste utile dans les deux cas.

## Règles

### Attente

- Une demande reste ouverte jusqu'à ce que l'exécuteur la prenne. Le lendemain, une demande de la veille est fermée avec la cause `mac`.
- Exception : l'envoi SalesNav garde l'abandon à 15 minutes. Il agit chez un tiers, dans des horaires choisis : il ne doit jamais partir longtemps après le clic.
- L'exécuteur ne prend rien pendant un réveil de maintenance (le Mac n'a alors pas d'affichage : `pmset -g systemstate` ne cite pas « Graphics »). Réponse illisible : on considère le Mac éveillé.
- Mettre une routine en pause retire sa demande en attente (cause `pause`). Ce n'est ni un passage ni un échec : rien ne la suit, et elle repart si on la réactive dans la journée.
- Une demande du pilote passe avant celles de la planification, et la liste est relue après chaque routine.

### Claude déconnecté, limite atteinte, réseau coupé

- Avant une série, l'exécuteur vérifie la connexion (`claude auth status`). Déconnecté : il ne lance rien et le dit à l'OS.
- Si Claude s'arrête en erreur, la fin de sa sortie est lue. Session expirée, limite d'usage ou réseau : la demande est **remise en attente**, la série s'arrête, et l'exécuteur réessaie 10 minutes plus tard. Si des étapes étaient déjà faites, elle est fermée comme `interrompue` et compte pour un essai. Toute autre erreur est un échec, avec la cause `arret`.
- La sortie de Claude n'est jamais envoyée à l'OS : seule la catégorie l'est.

### Routine figée

- Une routine dure 50 minutes au plus (son jeton vit une heure). Le serveur ferme à 70 minutes une exécution restée ouverte.
- L'exécuteur annonce, avec son signe de vie, les exécutions qu'il a en main. Une exécution « en cours » depuis plus de 2 minutes qu'il n'annonce pas est fermée aussitôt (cause `interrompue`). Règle valable parce qu'il n'y a qu'un exécuteur.
- Le Mac s'est endormi plus de 3 minutes pendant une routine : elle est arrêtée au réveil (cause `interrompue`).
- Pendant une routine, le Mac ne se met pas en veille de lui-même (`caffeinate`). Fermer le capot sur batterie l'endort quand même : c'est voulu.

### Nouvel essai

- Seulement pour une exécution demandée par la planification et finie avec la cause `interrompue` ou `arret`, 5 minutes après sa fin, 2 fois par jour au plus et par routine.
- Jamais au-delà de 50 minutes (cause `delai`), ni quand il ne manque que le rapport d'une routine entamée : la refaire doublerait son travail.
- Jamais après un lancement plus récent du pilote. Jamais pour SalesNav. La routine « Question d'un partenaire » garde sa propre règle.

### Rien à faire

Avant de demander une routine à heure fixe, le serveur regarde s'il y a de quoi travailler. Sinon il note une exécution terminée, cause `rien` ou `connexion`, sans lancer Claude :

| Routine | Condition |
| --- | --- |
| Relance quotidienne | aucune tâche de relance échue ou du jour ; ou seulement des mails, sans messagerie |
| Nettoyage | aucune tâche de relance par mail ; ou pas de messagerie |
| Revue hebdomadaire | aucune affaire dans l'espace |

Un lancement demandé par le pilote part toujours.

### Échec ou remarque

- `rapport_routine` accepte `abouti` (oui ou non). Sans lui : une routine qui a fait quelque chose est **terminée**, même avec des remarques ; elle a échoué si elle n'a rien fait et signale un problème.
- L'exécuteur dit d'avance à Claude quelles connexions manquent dans l'espace : c'est normal, à ne pas signaler comme un échec.

### Signe de vie

Envoyé toutes les 30 secondes, à part des séries.

## Ce que Marc voit

- **Cockpit** : une alerte en tête quand la préparation est bloquée, avec le geste à faire, et maintenue tant que la cause dure. Quatre cas : Claude déconnecté (« Reconnecter Claude »), limite d'usage atteinte (rien à faire, reprise automatique), Mac muet alors que des routines attendent, routine en échec après ses nouveaux essais (« Voir les routines »).
- **Reconnecter Claude** : l'exécuteur ouvre sur le Mac la page de connexion d'Anthropic (`claude auth login`). Marc y confirme lui-même ; l'OS ne voit ni ne garde aucun identifiant.
- **Paramètres > Automatismes** : en tête, « Ce matin », un tableau par espace (Messages lus, Inbox triée, Relances rédigées, Tâches repérées) avec pour chaque case fait, rien à faire, en attente ou en échec, et l'heure ou la raison. Le bandeau dit l'état réel au lieu de « les routines partent à l'heure ».
- **Nettoyage** : l'écran ne promet plus de clôturer des tâches. La routine les repère, Marc les clôture.

Direction graphique : charte actuelle, icônes sobres, aucun emoji. Référence : maquette privée du 28/12.

## Données

- `postes.etat` (jsonb, une migration) : état de Claude (`ok`, `deconnecte`, `limite`, `reseau`), depuis quand, date d'expiration de la session.
- `rapport.cause` (jsonb existant) : `mac`, `interrompue`, `delai`, `arret`, `skill`, `engagement`, `connexion`, `rien`, `pause`. Absente des anciennes exécutions : elles s'affichent comme avant et ne sont jamais refaites.

## Hors périmètre

Contenu des relances (livraison 2), nouvel écran du Cockpit (livraison 3), choix du navigateur par la routine LinkedIn, déplacement de l'exécuteur sur le serveur (approche C).

## Livraison

Deux PR : serveur et exécuteur d'abord, affichage ensuite. L'exécuteur est relancé après la première.
