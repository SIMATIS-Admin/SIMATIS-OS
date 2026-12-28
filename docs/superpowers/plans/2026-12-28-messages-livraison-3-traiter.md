# Messages, livraison 3 : traiter ses mails

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Écrire, répondre, transférer, signer, classer et mettre en attente ses mails sans quitter l'OS, sur Gmail pour l'envoi dès maintenant, sur Infomaniak pour tout le reste.

**Architecture:** Trois PR qui se suivent. A « Écrire » : une table de rédactions (brouillons et envois), un seul chemin d'envoi par le connecteur de la boîte, une minuterie qui fait partir ce qui est dû. B « Classer » : un miroir des dossiers IMAP nourrit la copie existante sans changer `passage.ts` ; les gestes changent d'abord la copie, puis un pousseur aligne la boîte sur l'état voulu. C « Aider » : réponse préparée, filtres, libellés.

**Tech Stack:** celle du dépôt, plus `nodemailer` (SMTP et composition MIME), sans autre dépendance.

**Spec:** `docs/superpowers/specs/2026-12-26-section-messages-design.md`

## Global Constraints

- Rien ne part sans un clic de Marc. Envoi annulable pendant **10 secondes**. Jamais deux envois du même mail : un envoi interrompu n'est pas rejoué, il est montré « à vérifier ».
- Double verrou (`canWriteReal`) sur toute écriture vers la boîte ; fermé, rien ne part et l'écran le dit.
- Gmail : lecture et envoi seulement. Aucun nouveau droit (`SCOPES` inchangé), donc ni archivage ni libellé écrit dans Gmail : ces gestes sont fermés avec la raison « Disponible quand votre boîte sera chez Infomaniak ».
- Jamais d'effacement définitif chez le fournisseur : on déplace vers la corbeille.
- Le contenu d'un mail, une adresse ou un objet n'apparaît ni au journal, ni dans une erreur, ni dans les vues `v_*`.
- Objet vide, pièce annoncée absente (`ci-joint`, `pièce jointe`, `en pièce`) : signalés, un second clic envoie quand même. Sans destinataire, rien ne part.
- Signature : image incorporée, largeur en **attribut** `width`, image réduite à deux fois la largeur affichée.
- Un seul bouton plein par zone. Textes en français, aucun emoji. Cibles 24 px, 40 px au téléphone. 360, 768, 1280, 1440 px.
- Dépôt public : données fictives (`.example`).

## Review Focus

1. Deux clics, deux onglets ou un redémarrage pendant l'envoi : un seul mail part.
2. Réponse à un mail dont l'expéditeur a une adresse de réponse, ou à son propre mail : bons destinataires, jamais soi-même.
3. Mail reçu fabriqué pour nuire, cité dans une réponse : ni script, ni retour à la ligne dans un en-tête.
4. Un geste fait pendant que la copie lit le même mail : le geste gagne.
5. Un même mail présent dans plusieurs dossiers Infomaniak (import de Gmail) : une seule ligne, plusieurs libellés.

## PR A : écrire

### Task 1: Rédactions en base

**Files:** Create `src/messages/redaction.ts`, `src/messages/redaction.test.ts` ; Modify `src/messages/schema.ts`, `src/db/metier-tables.ts` ; migration générée.

**Interfaces — Produces:**
- Tables `mail_redactions` (boite_id, conversation_id, source_id → mail_messages, mode, a, cc, cci, objet, corps, citation, signature_id, etat, envoyer_at, message_id, tentatives, erreur, cle_envoyee, envoye_at) et `mail_redaction_pieces` (redaction_id, nom, type, taille, contenu `bytea` nul, piece_id → mail_pieces nul).
- `type Mode = 'nouveau' | 'repondre' | 'tous' | 'transferer'` ; `type EtatRedaction = 'brouillon' | 'a_envoyer' | 'envoi' | 'envoye' | 'echec' | 'a_verifier'`.
- `creerRedaction(tx, { mode, messageId? }): Promise<RedactionVue | null>` ; reprend le brouillon existant de la conversation pour `repondre`/`tous`.
- `modifierRedaction(tx, id, patch): Promise<RedactionVue | 'fermee' | null>` ; `supprimerRedaction(tx, id): Promise<boolean>` ; `lireRedaction`, `listerRedactions(tx)`.
- `ajouterPiece(tx, id, { nom, type, contenu })`, `retirerPiece(tx, id, pieceId)` ; 20 Mo par mail (`MAX_PIECES = 20 * 1024 * 1024`).
- `demanderEnvoi(tx, id, { le?: Date }, maintenant): Promise<RedactionVue | Refus | null>` ; `annulerEnvoi(tx, id): Promise<RedactionVue | 'partie' | null>`.

- [ ] Tests d'abord : destinataires de « répondre » (l'expéditeur, ou les destinataires si le dernier mail est de Marc), de « tous » (sans Marc ni ses alias, sans doublon, copies gardées) ; objet `Re : ` et `Tr : ` jamais doublés (`Re:`, `RE :`, `TR:` reconnus) ; `transferer` reprend les pièces par `piece_id`, sans destinataire ; brouillon repris ; modifier refusé hors `brouillon`/`echec` ; `demanderEnvoi` refuse sans destinataire ou avec une adresse invalide, pose `envoyer_at` à +10 s ou à l'heure voulue, et un `message_id` qui ne change plus ; `annulerEnvoi` rend `partie` une fois en `envoi` ; taille des pièces ; isolement entre instances.
- [ ] Rouge, code, vert, commit.

### Task 2: Composer le message

**Files:** Create `src/messages/composer.ts`, `src/messages/composer.test.ts` ; Modify `src/prospection/signatures.ts`, `src/prospection/schema.ts`, `package.json`.

**Interfaces — Produces:**
- `signatureHtml(s: { largeur; lien; alt }): string`, utilisée aussi par `envoi-relance.ts`, `campagnes.ts`, `vma` à la place de `max-width:480px`.
- Colonnes `prospection_signatures` : `largeur` (défaut 480), `lien`, `alt`, `defaut_reponse`.
- `composer({ de, redaction, signature, pieces, date }): Promise<Buffer>` par `nodemailer/lib/mail-composer`, avec une version texte.

- [ ] Tests : retour à la ligne dans l'objet ou un nom sans effet sur les en-têtes ; `Cci` absent du message mais présent dans l'enveloppe ; `In-Reply-To` et `References` ; image de signature en `cid`, attribut `width` ; nom de pièce accentué ; script retiré du corps et de la citation (balises permises en liste fermée, côté serveur aussi) ; lien de signature `https:` seulement.
- [ ] Rouge, code, vert, commit.

### Task 3: Envoyer

**Files:** Create `src/messages/envoi.ts`, `src/messages/envoi.test.ts`, `src/connecteurs/infomaniak/smtp.ts` et son test ; Modify `src/connecteurs/google/index.ts`, `src/connecteurs/google/google.ts`, `src/connecteurs/infomaniak/index.ts`, `src/server.ts`, `test/imap.ts` (SMTP de GreenMail).

**Interfaces — Produces:**
- Opération de connecteur `message.brut` : `{ brut: string (base64), enveloppe: { from, to[] }, threadId? }` → `{ simulation, cle?, threadId? }`. Gmail : `messages/send`. Infomaniak : SMTP puis copie dans `Sent`.
- `message.send` chez Infomaniak, même contrat que Gmail (relances, VMA, devis).
- `class EnvoiRefuse extends Error { definitif: boolean; incertain: boolean }`.
- `tournerEnvois(deps, maintenant): Promise<number>` ; `startEnvois(deps & { everyMs = 5000 })`.

- [ ] Tests : part une seule fois avec deux passages simultanés ; panne passagère → `a_envoyer`, essais à 1, 2, 4, 8, 16, 30 min ; refus définitif → `echec` et texte gardé ; coupure après l'envoi des données → `a_verifier`, jamais rejoué ; `envoi` trouvé au démarrage → `a_verifier` ; verrou fermé → `brouillon` avec « Les envois réels sont coupés dans les paramètres de cet espace. » ; un `a_verifier` dont le `message_id` arrive dans la copie passe à `envoye` ; pièces retirées de la base une fois parti ; journal sans objet ni adresse.
- [ ] Rouge, code, vert, commit.

### Task 4: Routes

**Files:** Create `src/messages/redaction.routes.ts` et son test ; Modify `src/app.ts`, `src/messages/lecture.ts` (`ConversationVue.redactions`, `Colonne.brouillons`, `Colonne.programmes`), `web/src/messages.ts`.

Routes sous `/api/i/:slug/mails` : `GET|POST /redactions`, `GET|PATCH|DELETE /redactions/:id`, `POST /redactions/:id/envoi` `{ le?, malgre? }`, `DELETE /redactions/:id/envoi`, `POST /redactions/:id/parti` (à vérifier → envoyé), `POST /redactions/:id/pieces?nom=` (corps binaire), `DELETE /redactions/:id/pieces/:piece`, `GET /personnes?q=` (contacts, puis correspondants de la copie, 8 au plus).

- [ ] Tests : codes 400, 404, 409, 413 ; objet vide ou pièce annoncée absente → 409 `{ aConfirmer }`, puis `malgre: true` ; autre instance → 404.
- [ ] Rouge, code, vert, commit.

### Task 5: La zone de rédaction

**Files:** Create `web/src/pages/messages/redaction/{Redaction,Editeur,Destinataires,Pieces}.tsx`, `useRedaction.ts`, `citation.ts`, tests.

**Interfaces — Produces:** `<Redaction r={RedactionVue} forme="reponse" | "fenetre" onPartie onFermer />` ; `useRedaction(slug, id)` : enregistrement 800 ms après la frappe, au changement d'écran et à la fermeture, mention « Gardé » ou « Pas encore gardé ».

- [ ] Tests : adresses en pastilles (Entrée, virgule, point-virgule, collage de plusieurs), suggestions au clavier, `Cc` et `Cci` à la demande, gras, italique, liste, lien ; collage nettoyé ; citation repliée ; signature visible et modifiable ; ⌘ Entrée envoie ; second clic après avertissement ; dépôt d'un fichier ; rien de perdu si l'enregistrement échoue.
- [ ] Rouge, code, vert, commit.

### Task 6: Répondre et écrire

**Files:** Modify `Lecture.tsx`, `Mails.tsx`, `Colonne.tsx`, `Liste.tsx`, `Annonce.tsx`, `useTouches.ts`, `messages.css` ; Create `redaction/Fenetre.tsx`, tests.

- [ ] « Répondre », « Répondre à tous » (dès deux personnes), « Transférer » sous le dernier mail, à la place de « Répondre dans Gmail » ; touches `r`, `a`, `f`, `c` ; « Nouveau mail » en haut de la colonne ; fenêtre en bas à droite, plein écran au téléphone, réductible ; brouillons de l'OS en tête de Brouillons ; « Envoi dans 10 s, Annuler » dans l'annonce, puis « Envoyé » ; envoi programmé (ce soir, demain matin, lundi matin, date) ; échec et à vérifier montrés dans la conversation. Bandeau de lecture seule remplacé par « Archiver et classer arrivent avec Infomaniak ».
- [ ] Rouge, code, vert, contrôle au navigateur, commit.

### Task 7: Signatures

**Files:** Create `web/src/pages/messages/Signatures.tsx` (reprise du bloc de `ProspectionReglages.tsx`, qui l'affiche à son tour), tests.

- [ ] Largeur, lien, texte de remplacement, « nouveaux messages », « réponses », aperçu ; image réduite à deux fois la largeur avant l'envoi au serveur ; lien « Signatures » en bas de la colonne des Mails.
- [ ] Rouge, code, vert, commit. Vérification complète, PR A.

## PR B : classer

### Task 8: Miroir IMAP

**Files:** Create `src/messages/infomaniak/miroir.ts`, `src/messages/infomaniak/source.ts`, `mime.ts`, tests sur GreenMail ; Modify `src/messages/schema.ts`, `src/messages/types.ts` (`lot?`), `src/messages/passage.ts`, `src/messages/copie.ts`, `src/messages/routes.ts`.

**Interfaces — Produces:**
- Tables `mail_dossiers` (chemin, usage, uid_validite, uid_suivant, modseq, nombre) et `mail_exemplaires` (dossier_id, uid, cle, drapeaux, recu_le, version, disparu).
- `sourceInfomaniak(ctx, miroir): SourceMail` : `repere` = dernier numéro de `version` ; `changements` relève les dossiers dont l'état a bougé, puis rend les clés de version supérieure ; `lister` pagine le miroir par date décroissante ; clé d'un message = empreinte de son `Message-ID`, à défaut de date, expéditeur, objet et taille.
- Emplacements : `boite` si un exemplaire est dans INBOX, `envoyes` dans Sent, `brouillons` dans Drafts, `spam` et `corbeille` si tous y sont. Autre dossier = libellé du même nom ; `[Gmail]/…`, Archives : aucun libellé.
- `rangerMessages`, boîte Infomaniak : fil trouvé par `Message-ID`, `In-Reply-To`, `References`, sinon racine ; libellés ajoutés ou retirés selon les dossiers gagnés ou quittés, jamais remplacés ; `rangerLibelles` n'en supprime aucun.

- [ ] Tests : même mail dans trois dossiers → une ligne, deux libellés ; réponse arrivée avant son parent ; déplacement et suppression depuis le téléphone ; `UIDVALIDITY` changée ; serveur sans CONDSTORE ; coupure au milieu du premier relevé ; accents, `quoted-printable`, `windows-1252`, pièces et images ; message illisible mis de côté.
- [ ] Rouge, code, vert, commit.

### Task 9: Gestes et pousseur

**Files:** Create `src/messages/gestes.ts`, `src/messages/pousser.ts`, tests ; Modify `schema.ts` (`mail_messages.a_pousser_at`, `mail_conversations.attente_at`, `attente_jusqua`), `lecture.ts`, `passage.ts`.

**Interfaces — Produces:**
- `type Geste = { geste: 'archiver' | 'boite' | 'corbeille' | 'restaurer' | 'spam' | 'pas_spam' | 'lu' | 'non_lu' | 'suivre' | 'ne_plus_suivre' } | { geste: 'libeller', ajouter: string[], retirer: string[] } | { geste: 'attente', jusqua: Date | null }`.
- `appliquer(tx, ids, geste, maintenant): Promise<Avant>` ; `remettre(tx, avant): Promise<void>` ; 200 conversations au plus.
- `pousser(boite, instance, deps)` : aligne les exemplaires sur l'état voulu (corbeille, spam, boîte, sinon premier libellé qui a un dossier, sinon Archives ; un envoyé reste dans Sent), drapeaux `\Seen` et `\Flagged` ; n'efface jamais.
- Vue `attente` ; une conversation en attente quitte la boîte et revient en tête à l'échéance ou dès qu'un mail arrive.

- [ ] Tests : geste pendant une lecture → le geste reste ; annulation exacte d'un lot ; remise en boîte depuis la corbeille quand trois exemplaires y sont ; pousseur interrompu puis repris ; verrou fermé → rien n'est écrit et les mails restent à pousser ; Gmail → 409 avec la raison ; attente échue visible en tête ; un mail reçu la réveille.
- [ ] Rouge, code, vert, commit.

### Task 10: Gestes à l'écran

**Files:** Modify `Liste.tsx`, `Lecture.tsx`, `Colonne.tsx`, `Mails.tsx`, `Annonce.tsx`, `useTouches.ts` ; Create `GestesMail.tsx`, `ChoixLibelles.tsx`, tests ; reprendre `Menu.tsx` et les échéances de l'Inbox.

- [ ] Au survol, sur une sélection et dans la conversation : archiver, supprimer, lu ou non lu, mettre en attente, libellés ; étoile cliquable ; `e`, `#`, `s`, `x`, `Maj+I`, `Maj+U`, `l`, `b`, `z` ; glisser au doigt ; après un geste la suivante s'ouvre ; annulation 10 s ; ouvrir marque comme lu ; effet immédiat à l'écran, retour en arrière si le serveur refuse.
- [ ] Rouge, code, vert, contrôle au navigateur, commit. PR B.

## PR C : aider

### Task 11: Libellés et filtres

- [ ] Créer, renommer, colorer, relier à une entreprise, supprimer (les mails restent) ; dossier créé chez Infomaniak au premier besoin. Table `mail_filtres` (de, objet, libelle_id, hors_boite), appliquée aux nouveaux mails seulement ; « Filtrer les mails de cette personne » depuis une conversation, avec le nombre de mails déjà concernés et le choix de les classer aussi.

### Task 12: Réponse préparée

- [ ] Un sujet ouvert de l'Inbox relié à la conversation et portant `reponsePreparee` : « Réponse prête » dans la liste, texte posé dans la réponse, marqué « Écrit par Claude, à relire » ; envoyer classe le sujet. « Demander à Claude » dans une conversation prépare un texte par l'exécuteur, jamais un envoi. `ReponseMail` de l'Inbox mène à la réponse dans Mails, plus à Gmail.

### Task 13: Contrôle d'ensemble

- [ ] axe-core, clavier seul, quatre largeurs, essai fictif complet sur GreenMail (recevoir, répondre, archiver, attendre, retrouver), relecture neuve, PR C, déploiement.

## Hors de cette livraison

Rendez-vous repéré dans un mail (livraison 6, avec l'invitation), bascule Gmail vers Infomaniak et essais de réception (livraison 4), brouillons de l'OS visibles depuis le téléphone.
