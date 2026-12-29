# Messages, livraison 7 : alléger l'Inbox

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** quand l'OS voit déjà la chose dans ses mails, son agenda ou ses visios, l'Inbox ne la redemande plus ; elle ne garde que les décisions.

**Architecture:** la routine « Alimenter l'Inbox » ne change pas d'outils : ce sont les outils qui répondent autrement. Un mail que Mails montre dans « À répondre » n'ouvre plus d'entrée, sa réponse préparée va dans la conversation. Le compte rendu à écrire est demandé par le serveur, sans Claude. Les notifications LinkedIn se déposent à l'arrivée du mail.

**Tech Stack:** TypeScript, Fastify, Drizzle/Postgres, React 19, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-section-messages-design.md`, « Ce qui l'alimente ».

## Global Constraints

- Une règle ne vaut que dans un espace dont les mails sont copiés et dont la copie est utilisable (`copieUtilisable`, même fournisseur que la connexion). Ailleurs, rien ne change.
- Garde-fou, mail par mail et pour toujours : une entrée n'est évitée que si Mails montre la conversation dans « À répondre » au même instant (`attend` de `src/messages/lecture.ts`). Sinon elle se crée comme avant. Cela remplace les « quelques jours de comparaison ».
- Mêmes clés de sujet (`gmail:<fil>`, `agenda:<événement>`, source `routine`) : jamais de doublon, une entrée cochée ne revient pas.
- Rien de ce que Marc a écrit, daté, suivi ou mis en attente dans une entrée n'est fermé.
- Aucun envoi, aucune écriture chez un tiers. Aucun contenu de mail dans les journaux.
- Interface et messages en français ; données d'essai fictives.

## Review Focus

1. Un mail à répondre qui n'est ni dans Mails (archivé, copie en panne, spam) ni dans l'Inbox : il doit être quelque part.
2. Une réponse préparée que Marc a jetée ou réécrite, puis la routine repasse : elle ne revient pas, son texte reste.
3. Un nouveau message arrive dans un fil déjà traité : il redevient « À répondre », avec une nouvelle réponse préparée.
4. Un rendez-vous fini pendant que l'enregistrement s'envoie encore, déplacé, annulé, sans personne d'extérieur, ou vu par deux espaces.
5. La réponse d'un contact à une campagne : elle garde ce que l'Inbox permettait (répondre depuis la Prospection).

### Task 1: Un mail à répondre se traite dans Mails

**Files:** Create `src/inbox/dans-mails.ts`, `src/inbox/dans-mails.test.ts`. Modify `src/inbox/outils-mcp.ts` (`deposer_sujet`, `preparer_reponse`), `src/messages/claude.ts`, `src/messages/lecture.ts` (exporter `attend`), `src/messages/schema.ts` et migration (`mail_conversations.reponse_preparee_at timestamptz null`), `src/messages/copie.ts` (`fusionner`).

**Interfaces (Produces):**
- `aRepondreDansMails(tx, cle: string): Promise<{ conversationId: string; preparee: boolean } | null>` : null si l'espace n'a pas de copie utilisable, si la clé n'est pas `gmail:…`, si la conversation n'est pas dans « À répondre », ou si le fil répond à une campagne (`occurrenceDe`). `preparee` : une réponse a déjà été préparée depuis le dernier mail reçu, ou une réponse est commencée.
- `preparerDansMails(tx, conversationId, { objet, texte }): Promise<'preparee' | 'gardee'>`.

- [ ] Essais : `deposer_sujet` sur un fil « À répondre » rend `{ statut: 'cree', ou: 'mails' }` et ne crée aucun sujet ; second appel `existant` ; `preparer_reponse` avec la même clé crée une réponse dans la conversation, marquée comme écrite par Claude ; réponse supprimée par Marc puis routine → `existant`, rien de recréé ; nouveau mail reçu ensuite → `cree` ; réponse commencée par Marc → `existant`, texte intact ; conversation archivée, en spam, sans copie utilisable, ou en réponse à une campagne → entrée d'Inbox comme avant ; entrée ouverte existante → `existant`.
- [ ] Rouge, code, vert, commit.

### Task 2: Les entrées déjà ouvertes rejoignent Mails

**Files:** Modify `src/inbox/dans-mails.ts`, `src/messages/passage.ts` (après `poserReponses`), `src/inbox/schema.ts` (issue `dans_mails`), `web/src/pages/messages/inbox` (libellé de l'issue : « Se traite dans Mails »).

**Interfaces (Produces):** `rejoindreMails(tx): Promise<number>`.

- [ ] Essais : une entrée intacte dont la conversation est dans « À répondre » est classée par l'OS, et sa réponse préparée reste dans la conversation au passage suivant (`poserReponses` ne l'efface pas) ; une entrée avec un texte de Marc, une échéance choisie, une étoile, une mise en attente ou une campagne reste ouverte ; rejouer ne change rien ; le nombre du Cockpit ne compte plus le mail deux fois.
- [ ] Rouge, code, vert, commit.

### Task 3: Une tâche depuis un mail

L'entrée d'Inbox permettait « Transformer en tâche » : Mails doit l'offrir avant que l'entrée disparaisse.

**Files:** Modify `web/src/pages/messages/Volet.tsx` et son essai ; réutiliser la fenêtre de création de tâche existante.

- [ ] Essais : « Ajouter une tâche » dans « À faire » ouvre la fenêtre, titre « Répondre à <prénom nom> : <objet> », contact relié ; créée, elle s'affiche dans la liste ; sans fiche reliée, le bouton n'est pas proposé.
- [ ] Rouge, code, vert, commit.

### Task 4: Brouillon oublié

**Files:** Modify `src/inbox/outils-mcp.ts`, `web/src/pages/messages/Liste.tsx` et essais.

- [ ] Essais : `deposer_sujet` de type `brouillon_non_envoye` rend `ignore` (« se voit dans Mails, Brouillons ») quand la copie est utilisable ; entrée créée comme avant sinon ; dans Brouillons, un brouillon de plus de 3 jours porte « Commencé il y a N jours », un plus récent rien.
- [ ] Rouge, code, vert, commit.

### Task 5: Le compte rendu à écrire se demande tout seul

**Files:** Create `src/inbox/rdv-passes.ts`, `src/inbox/rdv-passes.test.ts`. Modify `src/inbox/outils-mcp.ts` (`rendez_vous_passes`, `deposer_reunion_wispr`), `src/server.ts`.

**Interfaces:** Consumes `rendreLaMain` (`src/visio/rangement.ts`), `rendezVousExternes`, `cleDejaDansUnAutreEspace`. Produces `demanderComptesRendus(db, deps, maintenant): Promise<number>`, `startComptesRendus(db, opts)` (toutes les 5 minutes).

- Un rendez-vous fini depuis 1 h au moins et 24 h au plus, avec quelqu'un d'extérieur, sans enregistrement utile, non écarté, sans compte rendu. Échéance : lendemain ouvré du rendez-vous. Vu par plusieurs espaces : celui qui connaît la personne d'abord, puis Mon activité.
- [ ] Essais : chaque condition ci-dessus, une par une ; deux passages, une entrée ; la routine ensuite rend `existant` ; `rendez_vous_passes` ne rend plus un rendez-vous enregistré ; une réunion Wispr Flow au même moment (à 15 minutes près) qu'un rendez-vous enregistré par l'OS rend `ignore` ; l'agenda illisible n'arrête pas les autres espaces.
- [ ] Rouge, code, vert, commit.

### Task 6: LinkedIn, rendez-vous confirmés, réponses de campagne

**Files:** Modify `src/messages/passage.ts`, `src/inbox/linkedin.ts`, `src/routines/outils-mcp.ts` (`proposer_rendez_vous`), `src/prospection/reponses.ts` et essais.

- [ ] Essais : une notification LinkedIn copiée crée son entrée au même passage, une seule fois, même si le passage de 9 h la revoit ; objet « Prénom vient de vous envoyer un message » → « Message LinkedIn de Prénom » ; `proposer_rendez_vous` à une heure déjà proposée dans une conversation rend `ignore`, à une autre heure crée la proposition ; un mail reçu dans le fil d'une campagne passe l'occurrence à « réponse » et le contact à froid à « répondu », une réponse automatique non.
- [ ] Rouge, code, vert, commit.

### Task 7: Textes, contrôle, mise en service

- [ ] Paramètres > Connexions : les phrases « Aucun envoi direct » disent ce qui est vrai (envoi depuis Messages, au clic de Marc, si l'interrupteur est ouvert). `docs/EXPLOITATION.md` l. 195 et 208.
- [ ] Routine `alimenter-inbox` (second cerveau) : `ou: mails`, `ignore`, et ce que le serveur fait déjà.
- [ ] `npm run verify`, `TZ=UTC`, navigateur à 1440, 768, 390 et 360 px, relecture par un relecteur neuf, PR, CI, merge, déploiement, relevé des entrées avant et après.
