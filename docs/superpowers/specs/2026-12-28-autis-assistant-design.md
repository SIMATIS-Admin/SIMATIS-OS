# Autis : un assistant vocal à la place de la dictée dans les apps

## Intention

Parler à son second cerveau et recevoir une réponse écrite et parlée, sur le Mac comme sur l'iPhone. Un prototype séparé (Brain Voice) a validé l'usage ; son seul défaut était la voix robotique du navigateur.

Dans l'application Mac, l'assistant remplace « Dictée dans les apps ». Il s'ajoute au carnet sur l'iPhone.

## Objectifs

- Une conversation mains libres : un appui, on parle, le silence envoie, la réponse est lue, l'écoute reprend.
- Une voix française naturelle, choisie par l'utilisateur.
- Des réponses courtes, appuyées sur le second cerveau, avec leurs sources affichées.
- Les premiers mots entendus en moins de quatre secondes après la fin de la question (à mesurer, pas encore vérifié).

## Hors périmètre

- Aucune action : ni agenda, ni tâche, ni mail, ni écriture dans le second cerveau.
- Aucune recherche web.
- Pas d'insertion de texte dans les autres applications : cette fonction disparaît.
- Pas de conversation écran verrouillé sur l'iPhone, que le web ne garantit pas.

## À éviter absolument

- Une panne de voix qui fait perdre la réponse : le texte s'affiche toujours, avant la lecture.
- Une réponse inventée quand le second cerveau ne contient rien : l'assistant le dit.
- Un repli silencieux vers la voix du navigateur ou vers un autre fournisseur.

## Ce qui ne change pas

« Dicter une idée », les sessions, les visios et les micros du diagnostic (`src/dictee`, `web/src/dictee`) gardent leur fonctionnement et leur transcription locale.

## Approches

1. **Écoute et voix Mistral, réflexion Claude (retenue).** Voix naturelle, coût faible, Claude payé par le crédit d'API du forfait. Demande deux clés.
2. **Écoute et voix OpenAI, réflexion Claude.** Clé déjà en place, coût proche. Écartée par l'utilisateur, qui préfère Mistral.
3. **Transcription sur le Mac mini et voix du Mac.** Gratuite et locale, mais 10 à 25 secondes par phrase et une voix du type déjà rejeté.

## Déroulé d'un échange

1. Le carnet enregistre la question et détecte le silence de fin.
2. Le serveur envoie le son à la transcription (`voxtral-mini-transcribe-3-1`) avec la langue `fr` et les graphies du glossaire. Essai du 31/12 : MP4 (Safari) et WebM acceptés sans conversion, 0,5 à 0,9 seconde pour une phrase de 3 à 11 secondes.
3. Le serveur cherche les extraits utiles dans le clone du second cerveau (recherche de Brain Voice : mots clés, titres favorisés, index réservés).
4. Claude reçoit la consigne, les derniers échanges et les extraits. Aucun outil ne lui est donné.
5. Le texte est diffusé au fil de l'eau. Chaque phrase complète part vers la voix (`voxtral-mini-tts-3-1`, sans le champ `language`, que ce modèle refuse), et les sons sont lus dans l'ordre. Essai du 31/12 : premier son en 0,45 seconde.
6. L'écoute reprend. Un appui pendant la lecture coupe la voix et rend la parole.

## Écran

- La conversation, les sources sous chaque réponse et un bouton pour la réécouter.
- Un bouton principal : écouter, terminer, interrompre. Un champ pour écrire à la place.
- La voix par défaut est Lea (`voice_589`), choisie par l'utilisateur. Le choix de la voix avec un essai, et un bouton muet, sont mémorisés sur l'appareil.
- « Garder dans Mes notes » crée une note ordinaire. L'envoi au second cerveau reste l'action explicite existante.
- Une conversation non gardée disparaît quand on en commence une nouvelle. Aucun son n'est conservé.
- L'écoute s'arrête seule après trois silences.

## Application Mac

- L'entrée « Dictée dans les apps » devient « Assistant » et ouvre le même écran que l'iPhone.
- Le raccourci existant (⌃⌥ Espace, réglable) amène la fenêtre et commence l'écoute.
- L'assistant est indisponible pendant une visio ou une session : le micro est déjà pris.
- La barre flottante, l'insertion et la demande d'accès Accessibilité sont retirées. Les dictées encore en attente sur le Mac sont envoyées avant le retrait de leur file.

## Serveur

- Un module séparé dans `src/autis/`, sans passer par la file de transcription des notes.
- Réglages : une section « Assistant » reçoit la clé Mistral et la clé Anthropic. Elles sont écrites comme celles de la relecture (fichier privé, jamais renvoyées). Ajouter la clé Anthropic ici ne change pas le fournisseur de relecture. À défaut, le serveur lit `MISTRAL_API_KEY` et `ANTHROPIC_API_KEY`.
- Sans clé, l'écran explique ce qui manque et l'écoute ne démarre pas.
- Le clone du second cerveau n'est aujourd'hui mis à jour que lors d'un envoi de note. Il doit l'être régulièrement, sans jamais croiser un envoi en cours.
- Les extraits et la question sont des données, jamais des instructions.
- Journaux : durées et erreurs seulement, ni question, ni réponse, ni extrait.

## Confidentialité

La voix et le texte des réponses passent par Mistral, les extraits par Anthropic. L'écran le dit à la première utilisation. Le compte Mistral doit être en paiement à l'usage, avec l'amélioration des services désactivée : l'offre gratuite peut utiliser les données pour l'entraînement.

## Vérification

- Tests avec fournisseurs simulés : échange complet, panne de chaque service, clé absente, interruption, silence, aucune source trouvée.
- Essai réel avec un second cerveau fictif, puis sur Mac et sur iPhone (son après le premier appui, oreillettes, levier de sonnerie).
- Mesure du délai avant les premiers mots.

## Livraisons

1. L'écran Assistant dans le carnet, utilisable sur iPhone et Mac.
2. Le remplacement de la dictée et du raccourci dans l'application Mac.

La première commence après l'intégration de `feature/autis-fiabilite`, qui modifie les mêmes fichiers du serveur.

## Laissé au réalisateur

Le seuil et la durée du silence, le découpage en phrases, le modèle Claude (rapide par défaut, réglable côté serveur) et la fréquence de mise à jour du clone.
