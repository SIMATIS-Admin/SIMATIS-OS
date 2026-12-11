# Gestion : plan de l'année et rémunération du gérant — conception

Date : 10/12/2026. Section Gestion (instance « Mon activité »). Tous les chiffres de ce document sont
fictifs ; les montants réels (loyer, abonnements, adhésions, distances, lieux) sont saisis dans l'OS,
jamais écrits dans le dépôt.

## Intention

Marc veut **se projeter** : savoir combien il peut se verser chaque mois sans fragiliser SIMATIS,
comment répartir entre rémunération (chargée par l'URSSAF) et frais remboursés (non chargés), et ce
qui reste à la société pour se constituer un matelas de trésorerie. Chaque nouvel abonnement signé
doit montrer la marge qu'il ouvre : se payer un peu plus, ou mettre de côté.

Aujourd'hui la rémunération est un réglage figé de l'onglet Trésorerie, calculé sur un modèle de
salarié (cotisations salariales et patronales). Or SIMATIS est une **EURL à l'IS dont Marc est le
gérant** : il est travailleur non salarié (TNS), et ses cotisations se calculent autrement. Le calcul
actuel est donc faux pour lui, et il ne permet ni de faire varier la rémunération ni de voir l'effet
d'un choix.

## Ce que Marc veut voir

1. **Le pilotage mensuel, en cascade** (diagramme en marches), sans l'IS :

   ```
   Encaissé (HT)                       5 000 €
   − Frais de la société                 600 €   logiciels, prêt, assurances… (HT)
   − Frais remboursés (non chargés)    1 190 €   IK + péages + loyer          → vers Marc
   − Rémunération nette                1 500 €   curseur                      → vers Marc
   − Cotisations URSSAF (TNS)            680 €   calculées sur le net
   = Ce que le mois ajoute à la société   1 030 €
   Arrive sur le compte perso de Marc : 2 690 €  (net + frais remboursés)
   ```

   « Ce qui arrive sur le compte perso » s'arrête là : pas d'impôt sur le revenu, pas de budget
   personnel (décision de Marc : « après, c'est autre chose »).

2. **La projection sur 12 mois** (janvier à décembre de l'année du plan), façon business plan :
   encaissements, frais, rémunération, trésorerie de fin de mois, puis un **résultat estimé de
   l'année** et l'**IS** qui en découle, avec son impact sur la trésorerie après la clôture.

3. **« Quand payer cette grosse dépense ? »** : une dépense ponctuelle (exemple réel à venir :
   l'adhésion annuelle à un réseau) payable en une ou plusieurs fois ; l'outil montre à partir de
   quel mois elle passe sans que la trésorerie descende sous le seuil d'alerte.

## Objectifs, non-objectifs, anti-objectifs

**Objectifs**
- Un onglet **« Plan »** dans Gestion qui lit en direct les vraies données (recettes, dépenses
  récurrentes, barème et lieux IK, seuil d'alerte) et y ajoute les hypothèses de Marc.
- Faire varier la rémunération nette et voir aussitôt cotisations, compte perso et reste société.
- Frais remboursés **déduits de trajets types**, pas d'un montant libre, pour rester justifiables.
- Voir l'effet d'un abonnement « si je signe » sans le saisir comme une vraie recette.
- Corriger le modèle de rémunération (TNS) partout où il sert, Trésorerie comprise.

**Non-objectifs**
- Impôt sur le revenu de Marc, budget personnel.
- Dividendes (peu utiles en EURL : au-delà de 10 % du capital et du compte d'associé, ils sont soumis
  aux mêmes cotisations ; capital de SIMATIS faible).
- Calcul exact des cotisations TNS (provisionnelles sur N-2, régularisation) : le plan les lisse.
- Acomptes d'IS calculés automatiquement.
- Bilan, amortissements, liasse : le résultat est une estimation de pilotage, pas une comptabilité.

**Anti-objectifs** (ce qui ferait échouer l'outil même s'il « marche »)
- Un deuxième calcul de trésorerie qui contredit l'onglet Trésorerie.
- Un curseur de frais libre qui pousserait à « optimiser » des frais non justifiables
  (requalification en rémunération par l'URSSAF).
- Un simulateur qui modifie les vraies données (recettes, dépenses, IK, compte d'associé) : les
  hypothèses du plan ne sortent jamais du plan.
- Des montants réels dans le dépôt (tests, exemples, migrations) : données fictives uniquement.

## Contraintes et faits établis

- SIMATIS : EURL, IS, premier exercice clos le **31/12/2026**. Marc repart « d'une feuille blanche »
  au 1er janvier 2027 : la trésorerie de départ est saisie à la main, provisoire tant que l'exercice
  2026 n'est pas bouclé avec le comptable.
- IS : 15 % jusqu'à 42 500 € de résultat, 25 % au-delà (taux réduit, conditions supposées remplies).
  Exercice civil : solde dû vers le **15 mai** de l'année suivante. Les acomptes ne sont pas calculés.
- TVA : déclaration mensuelle (déjà établi dans `src/gestion/tva.ts`). Recettes saisies HT, dépenses
  TTC avec TVA quand elle est renseignée.
- Les IK et le loyer **créditent le compte d'associé** (`gestion_cca_mouvements`, types `ik`, `loyer`) ;
  l'argent n'arrive sur le compte perso que lors d'un `remboursement`. Le péage n'entre pas dans le
  barème IK (`ik.ts` l'exclut) : il est remboursé à part, sur justificatif.
- Barème IK à tranches, cumulé sur l'année (`ik-bareme.ts`, `indemnitesParTrajet`) : le taux baisse
  quand le kilométrage annuel monte. Le barème validé fait foi ; aucun taux n'est codé.
- Facturer au client le prix d'un billet de train alors que Marc roule en voiture est un choix
  commercial : la recette refacturée et l'IK remboursée sont deux flux indépendants.
- Graphiques en SVG faits main, comme `GestionTresorerie.tsx` : pas de nouvelle dépendance.
- Fichiers chauds (`package.json`, `drizzle/meta/_journal.json`, `src/db/metier-tables.ts`) : les éviter
  si possible.

## Approches envisagées

**A. Onglet « Plan » branché sur les vraies données (retenue par Marc).** Le plan lit en direct ce que
Gestion connaît et y superpose des hypothèses enregistrées. Le calcul (rémunération TNS, projection des
IK, agrégation mensuelle) est partagé avec l'onglet Trésorerie. Pour : un seul calcul, le plan suit
chaque nouvelle donnée réelle sans ressaisie. Contre : touche du code existant
(`tresorerie.ts`, `remuneration.ts`), d'où trois livraisons.

**B. Onglet « Plan » autonome.** Copie des chiffres une fois, puis bac à sable. Plus rapide, sans risque
pour la Trésorerie, mais deux calculs qui divergent et une ressaisie à chaque abonnement réel. Écartée :
elle va contre le besoin (« chaque nouvel abonnement me montre la marge »).

**C. Fichier Excel généré.** Écartée : Marc veut que le pilotage vive dans l'OS.

## La conception

### Les hypothèses du plan (enregistrées, propres au plan)

Un plan par année (2027 pour commencer), par instance. Il contient :

- **Trésorerie de départ** au 1er janvier (montant, mention « provisoire » tant que Marc ne l'a pas
  confirmée). Lignes ponctuelles optionnelles saisies à la main : « IS 2026 à payer » (montant et
  date), autres régularisations connues.
- **Rémunération nette mensuelle** (le curseur). Possibilité d'un montant différent à partir d'un mois
  donné (« à partir de juillet, 2 000 € ») : liste de paliers mois → net.
- **Cotisations TNS** : un taux en % du net et un minimum annuel. Pré-remplis (45 % du net ; minimum
  de l'ordre de 1 200 €/an) avec la mention « estimation à faire confirmer par le comptable », et
  modifiables. Calcul mensuel : `max(net × taux, minimum annuel / 12)`, versé le mois suivant.
- **Trajets types** : lignes « lieu IK existant × nombre d'allers-retours par mois, à partir de tel
  mois », avec pour chacune un **péage aller-retour** (TTC) et, si refacturé, un **montant HT refacturé
  au client par aller-retour** (le billet de train). Les IK se calculent par le barème validé, en
  cumulant sur l'année les trajets réels déjà saisis puis les trajets types.
- **Abonnements « si je signe »** : libellé, montant mensuel HT, mois de début (TVA 20 % par défaut,
  modifiable). Ils n'existent que dans le plan.
- **Dépenses à placer** (livraison 3) : libellé, montant HT, TVA, nombre de versements (1 à 12), mois
  du premier versement.
- **Remboursement du compte d'associé** : par défaut, les frais crédités dans le mois (IK, péages,
  loyer) sont remboursés à Marc à la fin du même mois. Interrupteur pour ne pas rembourser : l'argent
  reste dans la société et le solde dû à Marc grandit (affiché).

### Ce qui vient des vraies données (lu en direct, jamais copié)

- Recettes réelles : récurrentes et ponctuelles, **certaines et probables** (scénario central). Le pipe
  n'est pas compté, les abonnements « si je signe » jouant ce rôle (pas de double compte).
- Dépenses réelles de la société (récurrentes et ponctuelles), dont les nouveaux engagements que Marc
  saisira comme vraies dépenses (abonnement à un réseau à partir d'avril, par exemple).
- Le loyer versé à l'associé : il passe dans la marche « frais remboursés », pas dans « frais de la
  société ». Il ne doit jamais être compté deux fois (dépense récurrente et mouvement de compte
  d'associé).
- Trajets IK réels déjà saisis pour l'année, lieux et distances, barème validé de l'année (à défaut, le
  plus récent, avec un avertissement).
- Seuil d'alerte de la Trésorerie.

### Écran « Plan » (nouvel onglet de Gestion)

1. **Bandeau des réglages** : trésorerie de départ, curseur de rémunération nette, taux TNS, trajets
   types, abonnements « si je signe ». Toute modification recalcule aussitôt ; « Enregistrer » garde
   les hypothèses.
2. **Cascade du mois** : un sélecteur de mois (par défaut le mois courant de l'année du plan). Marches
   en HT : encaissé, frais de la société, frais remboursés, rémunération nette, cotisations TNS, reste
   du mois. Sous la cascade, en gros : « Arrive sur ton compte perso : X € ». Un champ « Encaissé » est
   modifiable pour tester un montant rond (« et sur 5 000 € ? ») sans rien enregistrer.
3. **Tableau des 12 mois** : lignes encaissements, frais société, frais remboursés, rémunération nette,
   cotisations, TVA à reverser, trésorerie de fin de mois ; courbe de trésorerie avec le seuil.
4. **Bloc annuel** : résultat estimé, IS estimé (15 % / 25 %), « à mettre de côté pour mai de l'année
   suivante », trésorerie de fin d'année après provision d'IS, solde dû à Marc sur le compte d'associé.
5. **Dépense à placer** (livraison 3) : pour chaque mois de début possible, la trésorerie la plus basse
   de l'année et un verdict « passe / passe sous le seuil ». Le premier mois qui passe est mis en avant.

Ton et vocabulaire : français simple, vouvoiement comme le reste de Gestion (`GestionTresorerie.tsx`) ;
le libellé clé devient « Arrive sur votre compte perso ».

### Les calculs

- **Cascade (HT, mois M)** : encaissé HT des recettes réelles et fictives de M (date d'encaissement
  supposée = date de la recette, plus le délai de paiement réglé s'il existe) ; frais société = dépenses
  HT de M hors loyer ; frais remboursés = IK de M + péages TTC + loyer ; rémunération nette ; cotisations
  TNS ; reste = encaissé − le reste.
- **Trésorerie (TTC, mois par mois)** : solde de départ + encaissements TTC − dépenses TTC − TVA nette
  du mois précédent − remboursements au compte d'associé − rémunération nette − cotisations TNS −
  lignes ponctuelles. Les recettes refacturées (billets) suivent le délai de paiement.
- **Résultat estimé de l'année** : recettes HT − dépenses HT − IK − péages HT − loyer − rémunération
  nette − cotisations TNS. Les mensualités d'emprunt sont comptées entières : la part de capital n'est
  pas une charge, le résultat est donc sous-estimé ; un avertissement le dit.
- **IS** : 15 % jusqu'à 42 500 €, 25 % au-delà ; 0 si résultat négatif. Affiché comme provision, payé en
  mai de l'année suivante (hors des 12 mois).

### La correction de la rémunération (modèle TNS)

`remuneration.ts` passe au modèle gérant TNS : net mensuel, taux de cotisations en % du net, minimum
annuel, plus `actif`. Le réglage de l'onglet Trésorerie utilise ce même modèle et les mêmes fonctions.
Un ancien réglage au format salarié ne se lit plus : la Trésorerie l'ignore et invite à le ressaisir
(pas de conversion automatique, les taux n'ayant pas le même sens).

### Livraisons

1. **Rémunération TNS, Trésorerie corrigée et cascade du mois** : nouveau modèle dans
   `remuneration.ts` et la Trésorerie, TVA à reverser et remboursements à l'associé dans la Trésorerie,
   enregistrement des hypothèses du plan, trajets types avec IK et péages, onglet Plan avec la cascade.
2. **Projection sur 12 mois, résultat et IS** : tableau, courbe, TVA à reverser, bloc annuel, compte
   d'associé.
3. **Dépense à placer** : simulation des mois de début et verdict.

Chaque livraison arrive avec ses tests (moteur pur testé sur données fictives, routes, écran), passe
`npm run verify` et se vérifie dans le navigateur.

## Précisions après relecture (choix de Claude, à vérifier par Marc)

- **Une seule rémunération.** La rémunération enregistrée dans le plan (avec ses paliers) est *la*
  rémunération : l'onglet Trésorerie la projette, il n'a plus de saisie à part. Le curseur sert à
  explorer sans rien enregistrer ; « Enregistrer » en fait la référence. L'anti-objectif « les
  hypothèses ne sortent pas du plan » vise les vraies données (recettes, dépenses, IK, compte
  d'associé), pas ce réglage.
- **Frais remboursés = dépenses `payeur = 'associe'`.** Règle unique : les dépenses payées par
  l'associé (loyer, péages, autres frais sur justificatif) forment la marche « frais remboursés » ; les
  dépenses `payeur = 'societe'` forment « frais de la société ». Les mouvements du compte d'associé ne
  servent qu'à afficher le solde dû à Marc, jamais à projeter (pas de double compte). Si le loyer n'est
  pas saisi comme dépense récurrente payée par l'associé, l'écran le signale.
- **IK : trajets réels jusqu'au mois en cours, trajets types ensuite.** Un mois qui a des trajets réels
  saisis n'additionne pas de trajets types ; le cumul annuel du barème suit cet ordre. Les péages des
  trajets types viennent du plan ; ceux des mois réels viennent des dépenses payées par l'associé (sinon
  aucun, avec un avertissement).
- **Mois écoulés.** Recettes et dépenses : celles enregistrées (elles sont déjà le réel). Rémunération :
  l'hypothèse du plan, faute de rémunération versée enregistrée. Pas de comparaison « plan contre réel »
  dans cette version.
- **Stockage.** Le plan va dans le JSON `modele` de `gestion_reglages`, sans migration ; `ecrireReglages`
  est modifié pour conserver la clé du plan au lieu de réécrire tout `modele`.
- **Trésorerie corrigée (décision de Marc, 10/12).** L'onglet Trésorerie compte désormais la TVA nette
  à reverser (mois M payée en M+1) et les remboursements de frais à l'associé (dépenses
  `payeur = 'associe'`, remboursées en fin de mois sauf si le plan dit le contraire). Ses chiffres
  baissent, mais le plan et la Trésorerie disent la même chose. Seul écart voulu : la Trésorerie compte
  le pipe, le plan le remplace par les abonnements « si je signe » ; l'écran du plan le rappelle.

## Laissé au constructeur

- Où stocker le plan : de préférence sans migration (par exemple dans le JSON `modele` de
  `gestion_reglages`, en veillant à ce que l'enregistrement des réglages ne l'écrase pas) ; une table
  dédiée est acceptable si c'est nettement plus propre.
- Le découpage du moteur : réutiliser `agreger`, `occurrencesRevenus`, `occurrencesDepenses`,
  `indemnitesParTrajet` plutôt que les recopier ; une fonction pure « plan → mois » testable seule.
- Comment reconnaître le loyer parmi les dépenses (catégorie, libellé, lien au compte d'associé) :
  choisir une règle explicite et la tester.
- Le dessin exact de la cascade et de la courbe, dans le style existant.

## Livraison 2 : choix de construction (11/12/2026, à vérifier par Marc)

- **Même moteur que le mois.** Chaque mois de l'année du plan est calculé par la cascade du mois ; la projection les met bout à bout (`POST /gestion/plan/projection`, plan et rémunération essayés comme pour la cascade). Un seul calcul pour le mois et l'année.
- **Trésorerie de pilotage, pas de seconde trésorerie.** Départ au 1er janvier (champ du plan, vide tant qu'il n'est pas saisi : aucun solde inventé) puis cumul du « reste du mois » ; hors décalages de TVA et de paiement, l'écran le dit et renvoie à l'onglet Trésorerie. Seuil d'alerte repris tel quel s'il est en montant ; le seuil sur le besoin en fonds de roulement reste dans l'onglet Trésorerie.
- **Remboursement du compte d'associé** : case enregistrée avec le plan. Décochée, les frais avancés restent dans la société et le solde dû à Marc s'affiche ; le résultat ne change pas.
- **Résultat et impôt** : somme des « reste du mois » ; impôt de 15 % jusqu'à 42 500 € puis 25 %, nul si déficit, provisionné pour mai de l'année suivante et déduit de la trésorerie de fin d'année.
- **Hors de cette livraison** : lignes ponctuelles (impôt 2026 à payer…), paliers de rémunération à l'écran (le modèle les porte déjà), année du plan réglable ; la livraison 3 (« quand payer cette dépense ») reste à faire. Le curseur de rémunération est plat sur les douze mois tant qu'il est essayé.

## Livraison 3 : choix de construction (11/12/2026, à vérifier par Marc)

- **Une question, un panneau.** L'étape 6 « Quand payer une grosse dépense ? » : pour chaque dépense (libellé, montant hors taxes, 1 à 12 versements), chaque mois de début possible reçoit la trésorerie la plus basse de l'année et un verdict « Passe » ou « Passe sous le seuil » ; le premier mois qui passe est mis en avant. `POST /gestion/plan/placement`, mêmes essais que la projection.
- **Jugée sur l'année sans elle.** Le verdict d'une dépense se calcule sur la projection de l'année sans cette dépense (mais avec les autres déjà placées) : le mois qu'elle a déjà reçu ne change pas son verdict. Calcul pur dans `plan-placement.ts`, testé contre la projection réelle (le verdict d'un mois est exactement ce que montre « Votre année » une fois la dépense placée là).
- **Versements consécutifs, mensuels.** Le dernier versement absorbe les centimes de reste. Seuls les mois où tous les versements tiennent dans l'année du plan sont proposés ; au-delà, la projection ne dit plus rien.
- **Placer ou seulement questionner.** Une dépense sans mois choisi ne pèse sur rien. « Placer » l'ajoute aux frais de la société de « Votre année » (versement par mois, résultat et impôt compris) et l'enregistrement du plan la garde. Elle n'entre pas dans l'onglet Trésorerie.
- **Hors taxes, comme les abonnements.** La projection ne suit pas la TVA : elle est comptée en hors taxes. Sans seuil d'alerte réglé en montant, le zéro sert de seuil et l'écran le dit. Sans trésorerie au 1er janvier, aucun verdict : l'écran renvoie à l'étape 5.
- **Stockage sans migration** : `depensesAPlacer` dans le plan (10 au plus), valeur par défaut vide pour les anciens plans.
- **Hors de cette livraison** : un versement qui déborde sur l'année suivante, un étalement autre que mensuel, la TVA de ces dépenses, leur effet sur l'onglet Trésorerie.
