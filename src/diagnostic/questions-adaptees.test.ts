import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { ChatIndisponible } from './chat.js';
import {
  demanderAdaptationQuestions,
  enregistrerQuestionsAdaptees,
  lireQuestionnaireDeBase,
  MESSAGE_ADAPTATION,
} from './questions-adaptees.js';
import { diagnosticProjets } from './schema.js';
import { createProjet, updateProjet } from './service.js';
import { SupportInvalide } from './support.js';

// Questionnaire fictif, au format de la fiche du second cerveau.
const BASE = `# Questions fictives

## Comment l'utiliser
- Texte à ignorer.

## 1. Rubrique Un

**1.1** (n° 1 du classeur) ★ Dimension fictive  
La direction a-t-elle un projet fictif ?

**1.2** (n° 5 du classeur)  
Le plan fictif est-il écrit ?

## 2. Rubrique Deux

**2.1** (n° 3 du classeur) ★ Autre dimension  
L'entreprise a-t-elle des ""niches"" fictives ?

**2.2** (n° 4 du classeur)

**2.3** (n° 8 du classeur)  
Dernière question fictive ?
`;

describe('Lecture du questionnaire de base', () => {
  it('donne la clé du site, le repère, la dimension et le texte de chaque question', () => {
    expect(lireQuestionnaireDeBase(BASE)).toEqual([
      {
        cle: 'Rubrique Un#1',
        repere: '1.1',
        texte: 'La direction a-t-elle un projet fictif ?',
        dimension: 'Dimension fictive',
      },
      {
        cle: 'Rubrique Un#5',
        repere: '1.2',
        texte: 'Le plan fictif est-il écrit ?',
        dimension: null,
      },
      {
        cle: 'Rubrique Deux#3',
        repere: '2.1',
        texte: 'L\'entreprise a-t-elle des "niches" fictives ?',
        dimension: 'Autre dimension',
      },
      {
        cle: 'Rubrique Deux#8',
        repere: '2.3',
        texte: 'Dernière question fictive ?',
        dimension: null,
      },
    ]);
  });

  it('ignore un texte sans question, sans planter', () => {
    expect(lireQuestionnaireDeBase('')).toEqual([]);
    expect(lireQuestionnaireDeBase('**1.1** (n° 1 du classeur)\nTexte sans rubrique')).toEqual([]);
  });
});

describe('Baguette magique de l’étape 2', () => {
  let t: TestApp;
  let simatis: Instance;

  beforeAll(async () => {
    t = await setupTestApp();
    simatis = await createInstance(t.owner.db, {
      slug: 'simatis-questions',
      nom: 'SIMATIS',
      type: 'propre',
    });
  });
  afterAll(async () => {
    await t.drop();
  });

  const relire = async (id: string) =>
    (
      await withInstance(t.app.db, simatis.id, (tx) =>
        tx.select().from(diagnosticProjets).where(eq(diagnosticProjets.id, id)),
      )
    )[0]!;
  const projet = async (
    nom: string,
    maj: Parameters<typeof updateProjet>[3] = { contexte: 'Contexte fictif' },
  ) => {
    const p = await createProjet(t.app.db, simatis, { nom, activite: 'services' });
    await updateProjet(t.app.db, simatis, p.id, maj);
    return p.id;
  };
  const questions = { 'Rubrique Un#1': { texte: 'Votre projet fictif est-il précis ?' } };

  it('lance la demande à l’étape 2, avec son message', async () => {
    const id = await projet('Questions A');
    await demanderAdaptationQuestions(t.app.db, simatis, id);
    const p = await relire(id);
    expect(p.demande).toBe('questions_adapter');
    expect(p.conversation.at(-1)).toMatchObject({
      de: 'pilote',
      etape: 2,
      texte: MESSAGE_ADAPTATION,
    });
  });

  it('refuse sans étape 1, après la passation et pendant que Claude répond', async () => {
    const vide = await projet('Questions B', {});
    await expect(demanderAdaptationQuestions(t.app.db, simatis, vide)).rejects.toThrow(/étape 1/);
    const passee = await projet('Questions C');
    await withInstance(t.app.db, simatis.id, (tx) =>
      tx
        .update(diagnosticProjets)
        .set({
          passation: {
            recueLe: '2026-12-02T15:00:00.000Z',
            tempsMs: 1,
            reponses: {},
            commentaires: {},
          },
        })
        .where(eq(diagnosticProjets.id, passee)),
    );
    await expect(demanderAdaptationQuestions(t.app.db, simatis, passee)).rejects.toThrow(
      /terminée/,
    );
    const occupe = await projet('Questions D');
    await demanderAdaptationQuestions(t.app.db, simatis, occupe);
    await expect(demanderAdaptationQuestions(t.app.db, simatis, occupe)).rejects.toThrow(
      ChatIndisponible,
    );
  });

  it('enregistre les questions et remplace les précédentes, seulement pendant la demande', async () => {
    const id = await projet('Questions E', {
      contexte: 'Contexte fictif',
      questionsAdaptees: { 'Ancienne#1': { texte: 'Ancienne ?' } },
    });
    await expect(
      withInstance(t.app.db, simatis.id, (tx) =>
        enregistrerQuestionsAdaptees(tx, { projetId: id, questions }),
      ),
    ).rejects.toThrow(SupportInvalide);
    await demanderAdaptationQuestions(t.app.db, simatis, id);
    await withInstance(t.app.db, simatis.id, (tx) =>
      enregistrerQuestionsAdaptees(tx, { projetId: id, questions }),
    );
    expect((await relire(id)).questionsAdaptees).toEqual(questions);
  });

  it('refuse une réponse vide et une passation terminée entre-temps', async () => {
    const id = await projet('Questions F');
    await demanderAdaptationQuestions(t.app.db, simatis, id);
    await expect(
      withInstance(t.app.db, simatis.id, (tx) =>
        enregistrerQuestionsAdaptees(tx, { projetId: id, questions: {} }),
      ),
    ).rejects.toThrow(/Aucune question/);
    await withInstance(t.app.db, simatis.id, (tx) =>
      tx
        .update(diagnosticProjets)
        .set({
          passation: {
            recueLe: '2026-12-02T15:00:00.000Z',
            tempsMs: 1,
            reponses: {},
            commentaires: {},
          },
        })
        .where(eq(diagnosticProjets.id, id)),
    );
    await expect(
      withInstance(t.app.db, simatis.id, (tx) =>
        enregistrerQuestionsAdaptees(tx, { projetId: id, questions }),
      ),
    ).rejects.toThrow(/terminée/);
    expect((await relire(id)).questionsAdaptees).toBeNull();
  });
});
