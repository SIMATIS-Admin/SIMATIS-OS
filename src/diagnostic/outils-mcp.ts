import { z } from 'zod';
import { registerTool } from '../mcp/tools.js';
import { enregistrerCapitalisation } from './capitalisation.js';
import { repondreClaude } from './chat.js';
import { autoriserSiEntretien, enregistrerReponses, reponsesSchema } from './entretien.js';
import {
  autoriserSiPreparation,
  enregistrerPreparation,
  preparationSchema,
} from './preparation.js';
import { adaptationSchema, enregistrerQuestionsAdaptees } from './questions-adaptees.js';
import { enregistrerRapport } from './rapport.js';
import { enregistrerReglesRapport } from './regles.js';
import { autoriserSiDossier, enregistrerDossier } from './dossier-export.js';
import { autoriserSiExportRevue, enregistrerExportRevue } from './revue-export.js';
import { enregistrerRevueProposee, propositionsRevueSchema } from './revue-preparee.js';
import { ACTIONS_REGLE, FICHES_REGLES } from './schema.js';
import { contenuRapportSchema } from './rapport-word.js';
import {
  autoriserSiRestitution,
  enregistrerDiapositivesRestitution,
  enregistrerRestitution,
} from './restitution.js';
import { autoriserOutil, enregistrerSupport, LIEN_ARTIFACT } from './support.js';

// Outil du chat de diagnostic : Claude y répond au pilote (un seul appel par message).
registerTool({
  name: 'repondre_diagnostic',
  description:
    "Répond au pilote dans le chat d'un projet de diagnostic : un message en français, vouvoiement, sans rien inventer. Une seule réponse par message.",
  input: z.object({
    projetId: z.uuid(),
    message: z.string().trim().min(1).max(4000),
  }),
  scope: 'instance',
  handler: async ({ tx }, { projetId, message }) => {
    await repondreClaude(tx, projetId, message);
    return { ok: true };
  },
});

// Baguette magique de l'étape 1 : Claude rend le contexte, ce que le dirigeant a dit et les hypothèses.
registerTool({
  name: 'enregistrer_preparation',
  description:
    "Enregistre le pré-remplissage de l'étape 1 d'un projet de diagnostic : contexte de l'entreprise, ce que le dirigeant a dit, hypothèses à confirmer, et la date du diagnostic si un rendez-vous est déjà posé. Une seule fois, à la fin de ton travail. Tu n'écris rien d'autre.",
  input: preparationSchema,
  scope: 'instance',
  handler: async ({ tx }, input) => {
    await enregistrerPreparation(tx, input);
    return { ok: true };
  },
});

// Baguette magique de l'étape 2 : Claude rend les questions du diagnostic remodelées pour le client.
registerTool({
  name: 'enregistrer_questions_adaptees',
  description:
    "Enregistre les questions du diagnostic remodelées pour le client d'un projet : un objet clé « rubrique#numéro » (celle de la liste donnée) vers { texte, options? }. Même notion que la question de base, texte au plus 600 caractères. Une seule fois, avec toutes les questions, à la fin de ton travail.",
  input: adaptationSchema,
  scope: 'instance',
  handler: async ({ tx }, input) => {
    await enregistrerQuestionsAdaptees(tx, input);
    return { ok: true, questions: Object.keys(input.questions).length };
  },
});

// Outil du support d'ouverture : Claude rend le lien du deck du projet, puis son texte final.
registerTool({
  name: 'enregistrer_support',
  description:
    "Enregistre le support d'ouverture d'un projet de diagnostic. Après avoir créé ou adapté le deck : lien seul. Sur demande « support final » seulement, après relecture du deck publié : diapositives (titre, texte affiché, notes d'orateur), dans l'ordre du deck.",
  input: z.object({
    projetId: z.uuid(),
    lien: z.string().regex(LIEN_ARTIFACT, 'Lien d’artifact claude.ai attendu').optional(),
    diapositives: z
      .array(
        z.object({
          titre: z.string().trim().min(1).max(300),
          texte: z.string().max(8000),
          notes: z.string().max(8000),
        }),
      )
      .min(1)
      .max(40)
      .optional(),
  }),
  scope: 'instance',
  handler: async ({ tx }, { projetId, lien, diapositives }) => {
    await enregistrerSupport(tx, projetId, {
      ...(lien ? { lien } : {}),
      ...(diapositives ? { diapositives } : {}),
    });
    return { ok: true };
  },
});

// Répond aux demandes de confirmation de Claude Code pendant le support (personne pour cliquer).
registerTool({
  name: 'autoriser_outil',
  description:
    "Réservé au runner : décide des demandes de confirmation pendant le support d'ouverture. N'appelle jamais cet outil toi-même.",
  input: z.object({
    tool_name: z.string(),
    input: z.record(z.string(), z.unknown()),
    tool_use_id: z.string().optional(),
  }),
  scope: 'instance',
  handler: async ({ tx }, { tool_name, input }) =>
    (await autoriserSiRestitution(tx, tool_name, input)) ??
    (await autoriserSiExportRevue(tx, tool_name, input)) ??
    (await autoriserSiDossier(tx, tool_name, input)) ??
    (await autoriserSiPreparation(tx, tool_name, input)) ??
    (await autoriserSiEntretien(tx, tool_name, input)) ??
    autoriserOutil(tx, tool_name, input),
});

// Outil du rapport : Claude rend le texte du rapport, structuré ; l'OS le met en page en Word.
registerTool({
  name: 'enregistrer_rapport',
  description:
    "Enregistre le rapport rédigé d'un projet de diagnostic : son contenu structuré (essentiel, contexte, résultats, préconisations, plan d'action, conclusion, annexes ; blocs facultatifs : potentiel des préconisations, quand et résultat attendu des actions, conditions de réussite, blocs de conclusion). L'OS le met en page en fichier Word, sans que tu aies à produire de fichier.",
  input: z.object({
    projetId: z.uuid(),
    contenu: contenuRapportSchema,
  }),
  scope: 'instance',
  handler: async ({ tx, instance, deps }, { projetId, contenu }) => {
    const drive = await enregistrerRapport(tx, projetId, contenu, {
      instance,
      deps: { secretsDir: deps.secretsDir, realWrites: deps.realWrites },
    });
    // Claude en tient compte dans sa réponse : le lien Google Doc, ou pourquoi il n'y en a pas.
    return { ok: true, drive };
  },
});

// Règles de rédaction : Claude déclare ce qu'il a changé dans les fiches du second cerveau (ou le
// résultat d'une annulation) ; l'OS le garde au journal.
registerTool({
  name: 'enregistrer_regles_rapport',
  description:
    "Déclare au journal de l'OS les changements que tu viens de faire dans les fiches de règles de rédaction du second cerveau (rapport, support d'ouverture, analyse de la revue ou règles communes) (une consigne de style générique par changement, sans nom d'entreprise), ou le résultat d'une annulation de règle demandée par le pilote.",
  input: z.object({
    projetId: z.uuid(),
    changements: z
      .array(
        z.object({
          fiche: z.enum(FICHES_REGLES),
          action: z.enum(
            ACTIONS_REGLE.filter((a) => a !== 'annulée') as [
              'ajoutée',
              'durcie',
              'modifiée',
              'signalée',
            ],
          ),
          libelle: z.string().trim().min(1).max(200),
          avant: z.string().max(2000).nullable(),
          apres: z.string().max(2000).nullable(),
        }),
      )
      .max(20)
      .optional(),
    annulation: z
      .object({
        journalId: z.uuid(),
        effectuee: z.boolean(),
        motif: z.string().trim().max(500).optional(),
      })
      .optional(),
  }),
  scope: 'instance',
  handler: async ({ tx }, { projetId, changements, annulation }) => {
    await enregistrerReglesRapport(tx, projetId, {
      ...(changements ? { changements } : {}),
      ...(annulation
        ? {
            annulation: {
              journalId: annulation.journalId,
              effectuee: annulation.effectuee,
              ...(annulation.motif ? { motif: annulation.motif } : {}),
            },
          }
        : {}),
    });
    return { ok: true };
  },
});

// Préparation de la revue : Claude propose les textes des préconisations, du plan d'action et de la
// conclusion ; l'OS les fusionne sans toucher aux choix ni aux textes du pilote.
registerTool({
  name: 'enregistrer_revue_proposee',
  description:
    "Enregistre tes propositions de textes pour la revue d'un projet de diagnostic (préconisations, plan d'action sur trois horizons, conclusion). Tu ne fixes jamais les choix ni les textes du pilote : l'OS les conserve. Une seule fois, à la fin de ton travail.",
  input: z.object({
    projetId: z.uuid(),
    propositions: propositionsRevueSchema,
  }),
  scope: 'instance',
  handler: async ({ tx }, { projetId, propositions }) => {
    await enregistrerRevueProposee(tx, projetId, propositions);
    return { ok: true };
  },
});

// Outil de la restitution : Claude rend le lien du deck créé pour présenter le rapport, puis, sur
// demande d'export PowerPoint seulement, les diapositives relues dans le deck publié.
registerTool({
  name: 'enregistrer_restitution',
  description:
    "Enregistre le deck de restitution d'un projet de diagnostic : le lien claude.ai de l'artifact, dès sa création puis une fois publié et relu. Sur demande « export PowerPoint » seulement, après relecture du deck publié : diapositives (titre, texte affiché, notes d'orateur), dans l'ordre du deck, sans lien.",
  input: z
    .object({
      projetId: z.uuid(),
      lien: z.string().regex(LIEN_ARTIFACT, 'Lien d’artifact claude.ai attendu').optional(),
      diapositives: z
        .array(
          z.object({
            titre: z.string().trim().min(1).max(300),
            texte: z.string().max(8000),
            notes: z.string().max(8000),
          }),
        )
        .min(1)
        .max(40)
        .optional(),
    })
    .refine((v) => (v.lien === undefined) !== (v.diapositives === undefined), {
      message: 'Donner le lien du deck, ou ses diapositives, pas les deux',
    }),
  scope: 'instance',
  handler: async ({ tx }, { projetId, lien, diapositives }) => {
    if (diapositives) await enregistrerDiapositivesRestitution(tx, projetId, diapositives);
    else await enregistrerRestitution(tx, projetId, lien!);
    return { ok: true };
  },
});

// Outil de l'export de la revue : Claude rend le lien de l'artifact créé pour Claude Chat.
registerTool({
  name: 'enregistrer_revue_export',
  description:
    "Enregistre le lien claude.ai de l'artifact qui contient la revue validée d'un projet de diagnostic, dès sa création, pour que le pilote le rouvre dans Claude Chat.",
  input: z.object({
    projetId: z.uuid(),
    lien: z.string().regex(LIEN_ARTIFACT, 'Lien d’artifact claude.ai attendu'),
  }),
  scope: 'instance',
  handler: async ({ tx }, { projetId, lien }) => {
    await enregistrerExportRevue(tx, projetId, lien);
    return { ok: true };
  },
});

// Outil du dossier de travail : Claude rend le lien de l'artifact créé pour rédiger le rapport.
registerTool({
  name: 'enregistrer_dossier_rapport',
  description:
    "Enregistre le lien claude.ai de l'artifact qui réunit le dossier de travail du rapport d'un projet de diagnostic (résultat, contexte, revue, consigne de départ), dès sa création, pour que le pilote le rouvre dans Claude Chat.",
  input: z.object({
    projetId: z.uuid(),
    lien: z.string().regex(LIEN_ARTIFACT, 'Lien d’artifact claude.ai attendu'),
  }),
  scope: 'instance',
  handler: async ({ tx }, { projetId, lien }) => {
    await enregistrerDossier(tx, projetId, lien);
    return { ok: true };
  },
});

// Outil de l'entretien : Claude rend les réponses lues dans le PDF, une par question de la grille.
registerTool({
  name: 'enregistrer_reponses_entretien',
  description:
    "Enregistre les réponses de l'entretien lues dans le PDF de l'outil : une lettre (A à E, ou N/A) par question de la grille, identifiée par sa rubrique (section) et son numéro.",
  input: z.object({
    projetId: z.uuid(),
    reponses: reponsesSchema,
  }),
  scope: 'instance',
  handler: async ({ tx }, { projetId, reponses }) => {
    await enregistrerReponses(tx, projetId, reponses);
    return { ok: true };
  },
});

// Outil de la capitalisation de la restitution : Claude confirme avoir écrit dans le second cerveau
// ce que le pilote avait validé dans le chat.
registerTool({
  name: 'enregistrer_capitalisation',
  description:
    "Confirme que la capitalisation de la restitution d'un projet de diagnostic a été écrite dans le second cerveau, après validation du pilote dans le chat. À appeler une seule fois, une fois l'écriture faite.",
  input: z.object({ projetId: z.uuid() }),
  scope: 'instance',
  handler: async ({ tx }, { projetId }) => {
    await enregistrerCapitalisation(tx, projetId);
    return { ok: true };
  },
});
