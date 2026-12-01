import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor, Tx } from '../db.js';
import type { Instance } from '../instances/schema.js';
import { ChatIndisponible, envoyerMessage } from './chat.js';
import { questionsAdapteesSchema } from './saisie.js';
import { diagnosticProjets } from './schema.js';
import { ProjetIntrouvable, type ProjetVue } from './service.js';
import { SupportInvalide } from './support.js';

// Baguette magique de l'étape 2 : Claude remodèle les questions du diagnostic pour ce client, à partir
// du questionnaire de base (second cerveau) et de ce que le pilote a rempli à l'étape 1. Le résultat
// est gardé dans le projet et part au site au prochain « Lancer le diagnostic ».
export const MESSAGE_ADAPTATION = 'Adapter les questions du diagnostic à ce client.';

export function demanderAdaptationQuestions(
  db: Executor,
  instance: Instance,
  id: string,
): Promise<ProjetVue> {
  return envoyerMessage(db, instance, id, MESSAGE_ADAPTATION, {
    type: 'questions_adapter',
    etape: 2,
    verifier: (projet) => {
      if (!projet.contexte.trim() && !projet.ditParDirigeant.trim() && !projet.hypotheses.trim())
        throw new ChatIndisponible(
          "Remplissez d'abord l'étape 1 (contexte, ce que le dirigeant a dit) : Claude s'appuie dessus.",
        );
      if (projet.passation)
        throw new ChatIndisponible(
          'La passation est déjà terminée : les questions ne changent plus.',
        );
    },
  });
}

export const adaptationSchema = z.object({
  projetId: z.uuid(),
  questions: questionsAdapteesSchema,
});

// Claude rend toutes les questions adaptées d'un coup ; elles remplacent les précédentes. Seule une
// demande d'adaptation en cours ouvre l'écriture, et une passation terminée ne se modifie plus.
export async function enregistrerQuestionsAdaptees(
  tx: Tx,
  input: z.infer<typeof adaptationSchema>,
): Promise<void> {
  const [projet] = await tx
    .select()
    .from(diagnosticProjets)
    .where(eq(diagnosticProjets.id, input.projetId));
  if (!projet) throw new ProjetIntrouvable('Projet introuvable dans cette instance');
  if (projet.demande !== 'questions_adapter')
    throw new SupportInvalide("Le pilote n'a pas demandé l'adaptation des questions.");
  if (projet.passation)
    throw new SupportInvalide('La passation est déjà terminée : les questions ne changent plus.');
  if (Object.keys(input.questions).length === 0)
    throw new SupportInvalide('Aucune question adaptée reçue.');
  await tx
    .update(diagnosticProjets)
    .set({ questionsAdaptees: input.questions, updatedAt: new Date() })
    .where(eq(diagnosticProjets.id, input.projetId));
}

export type QuestionDeBase = {
  cle: string;
  repere: string;
  texte: string;
  dimension: string | null;
};

// Lit la fiche du questionnaire de base du second cerveau : « ## 1. Rubrique », puis pour chaque
// question « **1.2** (n° 5 du classeur) ★ Dimension » suivie de son texte. La clé est celle du site
// (« rubrique#numéro du classeur »). Les lignes d'un autre format sont ignorées.
export function lireQuestionnaireDeBase(markdown: string): QuestionDeBase[] {
  const questions: QuestionDeBase[] = [];
  let section = '';
  const lignes = markdown.split('\n');
  for (let i = 0; i < lignes.length; i++) {
    const ligne = lignes[i]!;
    const rubrique = /^##\s+\d+\.\s+(.+?)\s*$/.exec(ligne);
    if (rubrique) {
      section = rubrique[1]!;
      continue;
    }
    const q = /^\*\*(\d+\.\d+)\*\*\s+\(n°\s*(\d+)\s+du classeur\)\s*(?:★\s*(.+?))?\s*$/.exec(ligne);
    if (!q || !section) continue;
    let j = i + 1;
    while (j < lignes.length && lignes[j]!.trim() === '') j++;
    const texte = (lignes[j] ?? '').trim();
    if (!texte || texte.startsWith('**') || texte.startsWith('#')) continue;
    questions.push({
      cle: `${section}#${q[2]}`,
      repere: q[1]!,
      texte: texte.replace(/""/g, '"'),
      dimension: q[3]?.trim() ?? null,
    });
  }
  return questions;
}
