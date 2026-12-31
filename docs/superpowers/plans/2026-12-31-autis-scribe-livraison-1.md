# Le scribe et les trois rubriques d'Autis (livraison 1) : plan de réalisation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Autis se range en trois rubriques (Enregistrements, Le scribe, Classeur) et le scribe répond par écrit et à voix haute, à partir du second cerveau.

**Architecture:** Le serveur expose quatre gestes sans état sous `/api/autis/scribe` : écouter (son → texte), répondre (échanges → texte au fil de l'eau), dire (phrase → MP3) et réglages. Le navigateur tient la conversation dans un objet sans React (`ConversationScribe`), qui enchaîne écoute, réponse et lecture phrase par phrase. Les rubriques filtrent la liste existante du carnet.

**Tech Stack:** Fastify, zod, TypeScript, React, Vitest ; API Mistral et Claude appelées par `fetch`, sans nouvelle dépendance.

**Spec:** `docs/superpowers/specs/2026-12-28-autis-assistant-design.md`

## Global Constraints

- Dépôt public : données fictives seulement ; aucune clé ; journaux sans question, réponse ni extrait.
- Écoute : `voxtral-mini-transcribe-3-1`, `language=fr`, `context_bias` répété. Voix : `voxtral-mini-tts-3-1`, sans champ `language`, `response_format: mp3`.
- Voix : Baptiste `voice_3161` (défaut), Julien `voice_3159`, Lea `voice_589`, Marie `voice_592`, Manon `voice_3137`, Camille `voice_3141`.
- Claude : `AUTIS_SCRIBE_MODEL`, à défaut `claude-sonnet-5-6`, `output_config.effort = "low"`, aucun outil.
- Phrase d'essai, au mot près : « Imotep à toi, je suis Autis, le Scribe qui scribe tout ».
- Le texte s'affiche toujours avant la voix ; aucun repli vers une autre voix ; aucun son conservé.
- Clés : `reglages-scribe.json` dans `AUTIS_DATA_DIR`, puis clé Anthropic de la relecture, puis `MISTRAL_API_KEY` / `ANTHROPIC_API_KEY`. Jamais renvoyées.
- Pas de migration, pas de dépendance, `src/dictee` et `web/src/dictee` intacts.

## Review Focus

- Réseau coupé au milieu d'une réponse : le texte reçu reste, la réponse est dite incomplète, on peut continuer (tâche 5).
- Conversation arrêtée ou recommencée pendant une réponse : rien de l'ancienne n'arrive dans la nouvelle, aucune phrase ne part à la voix (tâche 5).
- Pièce bruyante : le silence n'arrive jamais ; la question part à 60 secondes ou sur appui (tâche 4).
- Bruit sans parole : la transcription vide compte comme un silence, sans appel à Claude (tâche 5).
- Micro repris par un appel : la conversation s'arrête avec une explication, rien n'est envoyé (tâche 4).

---

### Task 1: Réglages, recherche et mise à jour du clone

**Files:** Create `src/autis/scribe/reglages.ts`, `src/autis/scribe/recherche.ts` et leurs tests ; Modify `src/transcription/reglages.ts`, `src/autis/cerveau.ts`, `src/autis/cerveau.test.ts`.

**Interfaces — Produces:**
- `ReglagesRelecture.cleAnthropic(): Promise<string | undefined>` (clé enregistrée, puis environnement)
- `class ReglagesScribe { constructor(env, relecture: { cleAnthropic(): Promise<string | undefined> } | null); etat(): Promise<{ revision: number; disponibles: { mistral: boolean; anthropic: boolean } }>; sauver(revision: number, cles: { mistral?: string; anthropic?: string }): Promise<même état>; cles(): Promise<{ mistral?: string; anthropic?: string }> }`
- `chercherExtraits(dossier: string | undefined, questions: string[]): Promise<{ chemin: string; titre: string; extrait: string }[]>` (`questions` : de la plus ancienne à la dernière)
- `ExportCerveauAutis.actualiser(): Promise<void>` : `git pull --ff-only origin main`, mis en file avec `envoyer`.

- [ ] Tests des réglages : ordre des clés, clés jamais renvoyées, révision périmée refusée (409), fichier en droits privés comme la relecture.
- [ ] Tests de recherche : fiche pertinente en tête, non-`.md` et dossiers cachés ignorés, accents et pluriels rapprochés, index réservés, `[]` sans dossier ou sans mot utile, extrait pris au bon passage d'un long fichier, question courte complétée par la précédente.
- [ ] Test du clone (dépôt git local fictif) : `actualiser` ramène une fiche poussée ailleurs ; lancée pendant un envoi, elle attend sa fin.
- [ ] Écrire le code, `npx vitest run src/autis src/transcription` vert, commit.

### Task 2: Mistral et Claude

**Files:** Create `src/autis/scribe/mistral.ts`, `src/autis/scribe/claude.ts` et leurs tests.

**Interfaces — Produces:**
- `VOIX: readonly { id: string; nom: string }[]`, `VOIX_DEFAUT = 'voice_3161'`
- `transcrireQuestion(cle: string, son: { mime: string; audio: Buffer }, vocabulaire: string[], fetchFn?): Promise<string>`
- `direPhrase(cle: string, voix: string, texte: string, fetchFn?): Promise<Buffer>`
- `type Echange = { role: 'vous' | 'scribe'; texte: string }`
- `repondre(o: { cle: string; modele: string; echanges: Echange[]; extraits: Extrait[]; signal?: AbortSignal; maintenant?: Date }, fetchFn?): AsyncGenerator<string>`

- [ ] Tests Mistral : corps exact envoyé, champ `language` absent de la voix, `context_bias` répété, 401 / 402 / 429 / délai dépassé traduits en français (`ErreurAutis`, 503).
- [ ] Tests Claude : lecture d'un flux SSE coupé au milieu d'une ligne et d'un caractère accentué, salut du scribe retiré en tête, extraits placés comme données avec la dernière question, erreurs traduites, réponse vide signalée, événement `error` du flux signalé.
- [ ] Écrire le code, tests verts, commit.

### Task 3: Routes, branchement et configuration

**Files:** Create `src/autis/scribe/routes.ts` et son test ; Modify `src/autis/runtime.ts`, `compose.yaml`, `.env.example`, `src/compose.test.ts`, `docs/EXPLOITATION.md`.

**Interfaces — Produces** (sous `/api/autis/scribe`, `Cache-Control: no-store`) :
- `GET /` → `{ revision, disponibles, voix: VOIX, voixDefaut, cerveau: boolean }`
- `PUT /cles` `{ revision, mistral?, anthropic? }` → état
- `POST /ecoute` (son, 12 Mo) → `{ texte }`
- `POST /reponse` `{ echanges }` → NDJSON : `{"sources":[{chemin,titre}]}`, puis `{"texte":"…"}`, puis `{"fin":true}` ou `{"erreur":"…"}`
- `POST /voix` `{ voix, texte }` (1 à 1 000 caractères) → `audio/mpeg`

- [ ] Tests : échange complet simulé, clé absente (503 et message), panne de chaque service, voix inconnue refusée (400), erreur en cours de flux, abandon du client qui coupe l'appel à Claude, journal sans contenu.
- [ ] Brancher dans `registerAutis` ; mise à jour du clone toutes les 10 minutes si l'export est actif.
- [ ] `MISTRAL_API_KEY` et `AUTIS_SCRIBE_MODEL` dans `compose.yaml`, `.env.example`, `src/compose.test.ts`. Commit.

### Task 4: Écoute et phrases dans le navigateur

**Files:** Create `web/src/autis/mesure.ts` (extrait de `microphone.ts`), `web/src/autis/scribe/silence.ts`, `ecoute.ts`, `phrases.ts`, `voix.ts` et tests ; Modify `web/src/autis/microphone.ts`.

**Interfaces — Produces:**
- `class MesureSonore { constructor(stream: MediaStream); niveau(): number | null; fermer(): void }`
- `class DetecteurSilence { constructor(debut: number); ajouter(niveau: number | null, instant: number): 'continue' | 'fini' | 'rien' }` : parole = 150 ms au-dessus du bruit de fond + marge ; fin = 1 200 ms sous le seuil ; rien = 8 s sans parole ; 60 s au plus.
- `class EcouteScribe { demarrer(): Promise<void>; resultat: Promise<{ son: Blob | null }>; terminer(): void; annuler(): void; niveau(): number | null }` ; rejette avec un message clair si le micro est coupé.
- `decouper(tampon: string, fin?: boolean): { phrases: string[]; reste: string }`, `pourLaVoix(texte: string): string`
- `class LecteurVoix { debloquer(): void; ajouter(son: Promise<Blob>): void; finir(): Promise<void>; couper(): void }`

- [ ] Tests de chaque unité, dont bruit permanent, micro coupé, « M. Dupont », « 3,5 », phrase sans ponctuation, sons lus dans l'ordre de demande.
- [ ] Écrire le code, `microphone.test.ts` inchangé et vert, commit.

### Task 5: Conversation

**Files:** Create `web/src/autis/scribe/conversation.ts` et son test.

**Interfaces — Produces:**
- `PHRASE_ESSAI`, `type EtatScribe = 'repos' | 'ouverture' | 'ecoute' | 'transcription' | 'reflexion' | 'lecture'`
- `class ConversationScribe { etat; messages: { id: string; role: 'vous' | 'scribe'; texte: string; sources?: { chemin: string; titre: string }[]; incomplet?: boolean }[]; erreur: string; muet: boolean; voix: string; parler(): Promise<void>; essayer(): Promise<void>; ecrire(texte: string): Promise<void>; envoyer(): void; interrompre(): void; arreter(message?: string): void; nouvelle(): void; reecouter(id: string): Promise<void>; choisirVoix(id: string): Promise<void>; basculerMuet(): void; niveau(): number | null }`

- [ ] Tests : boucle complète, essai (phrase exacte, dite puis écoute), trois silences, interruption, panne de voix (texte gardé, message, l'écoute reprend), les cas du Review Focus, muet, voix et muet mémorisés, douze derniers échanges envoyés.
- [ ] Écrire le code, tests verts, commit.

### Task 6: Rubriques et écran

**Files:** Create `web/src/autis/Rubriques.tsx`, `web/src/autis/scribe/Scribe.tsx`, `web/src/autis/scribe/ReglagesScribe.tsx` et tests ; Modify `Autis.tsx`, `classement.ts`, `Icone.tsx`, `autis.css`, `PRODUCT.md`, tests `Autis*.test.tsx`.

**Interfaces — Produces:** `type Rubrique = 'enregistrements' | 'scribe' | 'classeur'` ; `estEnregistrement(n: Brouillon): boolean` ; paramètre d'adresse `rubrique=`.

- [ ] Tests : trois rubriques sur téléphone et Mac ; Enregistrements montre sons et visios de tous les dossiers et pas les notes écrites ; Classeur montre les deux ; bouton d'essai ; micro du scribe indisponible pendant un enregistrement et l'inverse ; « Garder en note » ouvre la voie au Classeur ; conversation conservée en changeant de rubrique, micro et voix arrêtés ; clés manquantes expliquées.
- [ ] Écrire le code, adapter les tests existants au nouveau point d'entrée, `npm run verify` vert, commit.
- [ ] Essai dans le navigateur, téléphone et cadre Mac, clair et sombre, avec un second cerveau fictif.
