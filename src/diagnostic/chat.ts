import { and, eq } from 'drizzle-orm';
import type { Executor, Tx } from '../db.js';
import { rendezVous } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { listInstances } from '../instances/service.js';
import { rapportsFinauxPour } from './finaux.js';
import { resumeRevue, revuesValideesPour } from './revues-validees.js';
import { restitutionsFinalesPour } from './restitutions-finales.js';
import { supportsFinauxPour, texteDuSupport } from './supports-finaux.js';
import { exporterDocParLien, type DriveDeps } from './drive.js';
import { texteDuDocx } from './docx-texte.js';
import { DEBUT_MESSAGE_ANNULATION, lireEntreeJournal } from './regles.js';
import { dossierOsPour } from './preparation.js';
import { diagnosticProjets, type Demande, type MessageDiag, type Projet } from './schema.js';
import { ProjetIntrouvable, verifierEspace, vue, type ProjetVue } from './service.js';

// Conversation avec Claude dans l'OS : le pilote écrit, le runner de son poste fait répondre Claude
// (avec le temps de réponse de Claude Code), et la réponse revient dans la conversation.
export class ChatIndisponible extends Error {}
export const REPONSE_ABSENTE = "Claude n'a pas répondu. Réécrivez votre message pour réessayer.";
const MESSAGE_MAX = 4000;

const lire = async (tx: Tx, instanceId: string, id: string): Promise<Projet> => {
  const [row] = await tx
    .select()
    .from(diagnosticProjets)
    .where(and(eq(diagnosticProjets.id, id), eq(diagnosticProjets.instanceId, instanceId)));
  if (!row) throw new ProjetIntrouvable('Projet introuvable dans cette instance');
  return row;
};

// Le pilote écrit : un seul message en attente à la fois, pour que les réponses restent dans l'ordre.
export async function envoyerMessage(
  db: Executor,
  instance: Instance,
  id: string,
  texte: string,
  // Bouton du support : le message porte la demande et reste à l'étape 1, même plus tard.
  demande?: {
    type: Demande;
    verifier: (projet: Projet) => void;
    // Étape du message : le rapport se demande à l'étape 4, les boutons du support à l'étape 1.
    etape?: number;
    // Champs posés en même temps que la demande (ex. statut du rapport en cours).
    maj?: Partial<Projet>;
  },
): Promise<ProjetVue> {
  verifierEspace(instance);
  const message = texte.trim();
  if (!message || message.length > MESSAGE_MAX)
    throw new ChatIndisponible('Message vide ou trop long');
  return withInstance(db, instance.id, async (tx) => {
    const projet = await lire(tx, instance.id, id);
    if (projet.statutChat !== 'repos')
      throw new ChatIndisponible('Claude répond déjà à ce projet : attendez sa réponse.');
    demande?.verifier(projet);
    const nouveau: MessageDiag = {
      etape: demande ? (demande.etape ?? 1) : projet.etape,
      de: 'pilote',
      texte: message,
      at: new Date().toISOString(),
    };
    const [row] = await tx
      .update(diagnosticProjets)
      .set({
        conversation: [...projet.conversation, nouveau],
        statutChat: 'attente_claude',
        demande: demande?.type ?? null,
        ...(demande?.type === 'preparer_support' ? { supportStatut: 'preparation' as const } : {}),
        ...demande?.maj,
        updatedAt: new Date(),
      })
      .where(and(eq(diagnosticProjets.id, id), eq(diagnosticProjets.instanceId, instance.id)))
      .returning();
    return vue(row!);
  });
}

// Claude répond (outil repondre_diagnostic) : la réponse est rangée à l'étape du dernier message du pilote.
export async function repondreClaude(tx: Tx, id: string, texte: string): Promise<void> {
  const [projet] = await tx.select().from(diagnosticProjets).where(eq(diagnosticProjets.id, id));
  if (!projet) throw new ProjetIntrouvable('Projet introuvable dans cette instance');
  const dernier = [...projet.conversation].reverse().find((m) => m.de === 'pilote');
  const reponse: MessageDiag = {
    etape: dernier?.etape ?? projet.etape,
    de: 'claude',
    texte: texte.trim(),
    at: new Date().toISOString(),
  };
  await tx
    .update(diagnosticProjets)
    .set({
      conversation: [...projet.conversation, reponse],
      statutChat: 'repos',
      updatedAt: new Date(),
    })
    .where(eq(diagnosticProjets.id, id));
}

// Le runner prend la demande : elle passe en cours, pour qu'un autre runner ne la reprenne pas.
export async function demarrerAttente(
  db: Executor,
  instance: Instance,
  id: string,
): Promise<Projet> {
  return withInstance(db, instance.id, async (tx) => {
    const [row] = await tx
      .update(diagnosticProjets)
      .set({ statutChat: 'en_cours' })
      .where(
        and(
          eq(diagnosticProjets.id, id),
          eq(diagnosticProjets.instanceId, instance.id),
          eq(diagnosticProjets.statutChat, 'attente_claude'),
        ),
      )
      .returning();
    if (!row) throw new ChatIndisponible('Pas de message en attente pour ce projet.');
    return row;
  });
}

// Fin du travail du runner : si Claude n'a pas répondu, le pilote en est averti et peut réécrire.
export async function finirAttente(
  db: Executor,
  instance: Instance,
  id: string,
  erreur?: string,
): Promise<void> {
  await withInstance(db, instance.id, async (tx) => {
    const projet = await lire(tx, instance.id, id);
    // Un support resté en préparation (Claude n'a pas enregistré de deck) redevient modifiable.
    const support =
      projet.supportStatut === 'preparation'
        ? { supportStatut: projet.supportLien ? ('pret' as const) : ('aucun' as const) }
        : {};
    // Un rapport resté « en cours » sans fichier enregistré n'est pas bloqué : il repasse à son état réel.
    const rapport =
      projet.demande === 'rapport' && projet.rapportLienStatut === 'en_cours'
        ? { rapportLienStatut: projet.rapport ? ('pret' as const) : ('aucun' as const) }
        : {};
    // Même principe pour le deck de restitution resté « en cours » sans lien enregistré.
    const restitution =
      projet.demande === 'restitution' && projet.restitutionStatut === 'en_cours'
        ? { restitutionStatut: projet.restitutionLien ? ('pret' as const) : ('aucun' as const) }
        : {};
    // Même principe pour l'export de la revue : il garde le lien déjà enregistré, sinon il redevient possible.
    const exportRevue =
      projet.demande === 'revue_exporter' && projet.revueExportStatut === 'en_cours'
        ? { revueExportStatut: projet.revueExportLien ? ('pret' as const) : ('aucun' as const) }
        : {};
    const dossier =
      projet.demande === 'dossier_exporter' && projet.dossierExportStatut === 'en_cours'
        ? { dossierExportStatut: projet.dossierExportLien ? ('pret' as const) : ('aucun' as const) }
        : {};
    // Proposition de capitalisation : validée dans le chat si Claude a répondu, sinon à refaire.
    const capitalisation =
      projet.demande === 'capitalisation_proposer' && projet.capitalisationStatut === 'en_cours'
        ? {
            capitalisationStatut:
              projet.statutChat !== 'en_cours' ? ('propose' as const) : ('aucun' as const),
          }
        : {};
    if (projet.statutChat !== 'en_cours') {
      await tx
        .update(diagnosticProjets)
        .set({
          ...support,
          ...rapport,
          ...restitution,
          ...exportRevue,
          ...dossier,
          ...capitalisation,
          demande: null,
        })
        .where(eq(diagnosticProjets.id, id));
      return;
    }
    const dernier = [...projet.conversation].reverse().find((m) => m.de === 'pilote');
    const absence: MessageDiag = {
      etape: dernier?.etape ?? projet.etape,
      de: 'claude',
      texte: erreur ?? REPONSE_ABSENTE,
      at: new Date().toISOString(),
      erreur: true,
    };
    await tx
      .update(diagnosticProjets)
      .set({
        ...support,
        ...rapport,
        ...restitution,
        ...exportRevue,
        ...dossier,
        ...capitalisation,
        conversation: [...projet.conversation, absence],
        statutChat: 'repos',
        demande: null,
      })
      .where(eq(diagnosticProjets.id, id));
  });
}

// Messages en attente sur toutes les instances SIMATIS (le runner ne traite que l'espace SIMATIS).
//
// `drive` permet de joindre à une demande de rapport les deux derniers rapports finaux (exportés de
// Drive) ; sans lui, ou si le réglage de l'instance les désactive, la liste reste vide.
export async function attentesClaude(db: Executor, drive?: DriveDeps) {
  const sorties = [];
  for (const instance of (await listInstances(db)).filter((i) => i.type === 'propre')) {
    const rows = await withInstance(db, instance.id, (tx) =>
      tx.select().from(diagnosticProjets).where(eq(diagnosticProjets.statutChat, 'attente_claude')),
    );
    for (const p of rows) {
      const dernier = [...p.conversation].reverse().find((m) => m.de === 'pilote');
      const capitalisation = p.demande?.startsWith('capitalisation_') ?? false;
      // Le compte rendu choisi ne voyage que pour la capitalisation ; sa proposition, que pour l'écrire.
      const [rdv] =
        capitalisation && p.capitalisationRdvId
          ? await withInstance(db, instance.id, (tx) =>
              tx
                .select({ compteRendu: rendezVous.compteRendu })
                .from(rendezVous)
                .where(eq(rendezVous.id, p.capitalisationRdvId!)),
            )
          : [];
      // Le Word affiché (celui que le pilote a déposé après l'avoir retravaillé dans Claude Chat, ou celui
      // de l'OS) donne son texte à la restitution, au dossier de travail et à la révision du rapport.
      const rapportWordTexte =
        p.rapport &&
        (['restitution', 'dossier_exporter'].includes(p.demande ?? '') ||
          (p.demande === 'rapport' && p.rapportVersions.length === 0))
          ? (texteDuDocx(Buffer.from(p.rapport, 'base64'))?.slice(0, 30_000) ?? null)
          : null;
      const relireFinaux = instance.config.diagnostic?.relireFinaux !== false;
      // La capitalisation compare toujours aux finaux précédents, réglage actif ou non.
      const rapportsFinaux =
        drive && ((relireFinaux && p.demande === 'rapport') || p.demande === 'regles_rapport')
          ? await rapportsFinauxPour(db, instance, p.id, drive)
          : [];
      // Supports d'ouverture : relus à la préparation si le réglage est actif, toujours comparés à la
      // capitalisation.
      const relireSupports = instance.config.diagnostic?.relireSupports !== false;
      const supportsFinaux =
        (relireSupports && p.demande === 'preparer_support') || p.demande === 'regles_support'
          ? await supportsFinauxPour(db, instance, p.id)
          : [];
      const supportFinalTexte =
        p.demande === 'regles_support' && p.supportTexte && p.supportTexte.length > 0
          ? texteDuSupport(p.supportTexte)
          : null;
      // Decks de restitution : relus à la production si le réglage est actif, toujours comparés à la
      // capitalisation ; le lien du deck final du projet n'est utile qu'à celle-ci.
      const relireRestitutions = instance.config.diagnostic?.relireRestitutions !== false;
      const restitutionsFinales =
        (relireRestitutions && p.demande === 'restitution') || p.demande === 'regles_restitution'
          ? await restitutionsFinalesPour(db, instance, p.id)
          : [];
      const restitutionFinaleLien =
        p.demande === 'regles_restitution'
          ? (p.restitutionLiens.find((l) => l.finale)?.lien ?? null)
          : null;
      // Analyse : la revue validée du projet et les deux précédentes, pour la capitalisation.
      const revueValideeTexte =
        p.demande === 'regles_analyse' && p.revue ? resumeRevue(p.revue) : null;
      const revuesValidees =
        p.demande === 'regles_analyse' || p.demande === 'revue_preparer'
          ? await revuesValideesPour(db, instance, p.id)
          : [];
      // Préparation : la revue déjà commencée, pour que Claude n'écrase pas le travail du pilote.
      const revueEnCoursTexte =
        p.demande === 'revue_preparer' && p.revue ? resumeRevue(p.revue) : null;
      // Baguette magique : tout ce que l'OS sait du client, lu par Claude (jamais une consigne).
      const dossierOs =
        p.demande === 'etape1_preparer'
          ? await withInstance(db, instance.id, (tx) => dossierOsPour(tx, p))
          : null;
      const finale = p.rapportLiens.find((l) => l.finale);
      let rapportFinalTexte: string | null = null;
      if (drive && finale && p.demande === 'regles_rapport') {
        try {
          rapportFinalTexte =
            texteDuDocx(await exporterDocParLien(instance, finale.lien, drive))?.slice(0, 30_000) ??
            null;
        } catch {
          rapportFinalTexte = null;
        }
      }
      // Dernière version rédigée par Claude avant la finale, sinon la dernière : de quoi mesurer
      // l'écart avec ce que le pilote a validé.
      const brouillon =
        (finale?.version
          ? [...p.rapportVersions].reverse().find((v) => v.version < finale.version!)
          : undefined) ?? p.rapportVersions.at(-1);
      const idAnnulation =
        p.demande === 'regles_annuler'
          ? [...p.conversation]
              .reverse()
              .find((m) => m.de === 'pilote' && m.texte.startsWith(`${DEBUT_MESSAGE_ANNULATION} `))
              ?.texte.slice(DEBUT_MESSAGE_ANNULATION.length + 1)
              .replace(/\.$/, '')
          : undefined;
      const entreeAnnulee = idAnnulation
        ? await lireEntreeJournal(db, instance, idAnnulation)
        : null;
      sorties.push({
        revueEnCoursTexte,
        revueValideeTexte,
        revuesValidees,
        relireRestitutions,
        restitutionsFinales,
        restitutionFinaleLien,
        relireSupports,
        supportsFinaux,
        supportFinalTexte,
        relireFinaux,
        rapportsFinaux,
        rapportFinalTexte,
        rapportBrouillon: p.demande === 'regles_rapport' ? (brouillon?.contenu ?? null) : null,
        regleAAnnuler: entreeAnnulee
          ? {
              id: entreeAnnulee.id,
              libelle: entreeAnnulee.libelle,
              avant: entreeAnnulee.avant,
              apres: entreeAnnulee.apres,
              fiche: entreeAnnulee.fiche,
            }
          : null,
        dossierOs: dossierOs?.texte ?? null,
        domainesSite: dossierOs?.domaines ?? [],
        compteRendu: rdv?.compteRendu ?? null,
        capitalisationProposition:
          p.demande === 'capitalisation_enregistrer'
            ? ([...p.conversation]
                .reverse()
                .find((m) => m.de === 'claude' && m.etape === 5 && !m.erreur)?.texte ?? null)
            : null,
        id: p.id,
        instance: instance.slug,
        nom: p.nom,
        activite: p.activite,
        contexte: p.contexte,
        etape: p.etape,
        profil: vue(p).profil,
        dims: p.dims,
        statutDiagnostic: p.statutDiagnostic,
        revue: p.revue,
        conversation: p.conversation,
        etapeMessage: dernier?.etape ?? p.etape,
        modele: p.chats[String(dernier?.etape ?? p.etape)]?.modele ?? null,
        effort: p.chats[String(dernier?.etape ?? p.etape)]?.effort ?? null,
        demande: p.demande,
        dateDiagnostic: p.dateDiagnostic,
        ditParDirigeant: p.ditParDirigeant,
        hypotheses: p.hypotheses,
        supportStatut: p.supportStatut,
        supportLien: p.supportLien,
        rapportLien: p.rapportLien,
        rapportLienStatut: p.rapportLienStatut,
        // Dernier contenu du rapport, pour le réviser selon les modifications du pilote.
        rapportVersion: p.rapportVersions.at(-1)?.version ?? null,
        rapportContenu: p.rapportVersions.at(-1)?.contenu ?? null,
        rapportNom: p.rapportNom,
        rapportWordTexte,
        restitutionLien: p.restitutionLien,
        revueExportLien: p.revueExportLien,
        dossierExportLien: p.dossierExportLien,
        restitutionAvecProposition: p.restitutionAvecProposition,
        proposition: p.proposition,
        // Le PDF de l'entretien ne voyage que pour sa lecture.
        pdf:
          p.demande === 'entretien' && p.pdfEntretien && p.pdfEntretienNom
            ? { nom: p.pdfEntretienNom, base64: p.pdfEntretien }
            : null,
        // Le logo ne voyage que pour préparer le deck.
        logo:
          p.demande === 'preparer_support' && p.logo && p.logoNom
            ? { nom: p.logoNom, base64: p.logo }
            : null,
      });
    }
  }
  return sorties;
}

// Vider la conversation d'une étape : seuls les messages de cette étape partent, et jamais pendant
// que Claude répond (sinon sa réponse arriverait dans une conversation déjà vidée).
export async function viderConversation(
  db: Executor,
  instance: Instance,
  id: string,
  etape: number,
): Promise<ProjetVue> {
  verifierEspace(instance);
  return withInstance(db, instance.id, async (tx) => {
    const projet = await lire(tx, instance.id, id);
    if (projet.statutChat !== 'repos')
      throw new ChatIndisponible(
        'Claude répond encore : attendez sa réponse avant de vider la conversation.',
      );
    const [row] = await tx
      .update(diagnosticProjets)
      .set({
        conversation: projet.conversation.filter((m) => m.etape !== etape),
        updatedAt: new Date(),
      })
      .where(and(eq(diagnosticProjets.id, id), eq(diagnosticProjets.instanceId, instance.id)))
      .returning();
    return vue(row!);
  });
}
