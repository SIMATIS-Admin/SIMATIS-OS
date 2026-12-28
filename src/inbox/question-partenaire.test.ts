import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { messageLibre } from 'os-agents-relay';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import type { Operation, Resultat } from '../cerveau/file.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { messagesPartenaires, partenaires, relaisSorties } from '../partenaires/schema.js';
import { traiterEnveloppe, type RelaisDeps } from '../partenaires/service.js';
import { planifier } from '../routines/planification.js';
import { executions } from '../routines/schema.js';
import { modifierRoutine } from '../routines/service.js';
import { questionsEnAttente } from './questions-partenaire.js';
import { repondrePartage } from './reponse-partage-auto.js';
import { sujets } from './schema.js';
import { listInbox, repondreMessagePartage } from './service.js';

// Une question arrivée par le seul relais (sans fichier dans echanges/) doit pouvoir recevoir une
// réponse, de l'agent comme du pilote, et déclencher l'agent sans attendre la routine du matin.
describe('Question d’un partenaire arrivée par le relais', () => {
  let t: TestApp;
  let propre: Instance;
  let porteur: Instance;
  let deps: RelaisDeps;
  let secretsDir: string;
  let ops: Operation[];
  let compteur = 0;
  const noeudPartage = (op: Operation): Promise<Resultat> => {
    ops.push(op);
    return Promise.resolve({ ok: true });
  };

  const partenaire = async (nom: string) => {
    const [p] = await withInstance(t.app.db, porteur.id, (tx) =>
      tx
        .insert(partenaires)
        .values({
          instanceId: porteur.id,
          connexionId: `cx-${nom}`,
          noeudId: `n-${nom}`,
          nom,
          carte: {} as never,
        })
        .onConflictDoNothing()
        .returning(),
    );
    return p;
  };

  const recevoir = async (nomPartenaire: string, type: 'question' | 'info' = 'question') => {
    compteur++;
    const message = messageLibre({
      type,
      sujet: `Sujet fictif ${compteur}`,
      texte: 'Combien de sauvegardes ?',
    });
    await traiterEnveloppe(
      t.app.db,
      porteur,
      {
        id: `env-${compteur}`,
        connexion: `cx-${nomPartenaire}`,
        de: 'x',
        a: 'y',
        type: 'message',
        corps: message,
        cree_le: new Date().toISOString(),
      },
      deps,
    );
    return { message, cle: `relais:${message.messageId}` };
  };

  const sujetDe = async (instance: Instance, cle: string) =>
    (
      await withInstance(t.app.db, instance.id, (tx) =>
        tx
          .select()
          .from(sujets)
          .where(and(eq(sujets.instanceId, instance.id), eq(sujets.sourceId, cle))),
      )
    )[0];
  const envoyes = () =>
    withInstance(t.app.db, porteur.id, (tx) =>
      tx
        .select()
        .from(messagesPartenaires)
        .where(
          and(
            eq(messagesPartenaires.instanceId, porteur.id),
            eq(messagesPartenaires.sens, 'envoye'),
          ),
        ),
    );
  const sorties = () => withInstance(t.app.db, porteur.id, (tx) => tx.select().from(relaisSorties));
  const reponse = (cle: string, informative = true) => ({
    cle,
    sujet: 'Re : Sujet fictif',
    texte: 'Une par jour (réponse fictive).',
    informative,
    sources: 'brain/outils/fiche-fictive.md',
  });

  beforeAll(async () => {
    t = await setupTestApp();
    secretsDir = await mkdtemp(path.join(tmpdir(), 'relais-question-'));
    deps = { url: 'https://relais.exemple.test', secretsDir, realWrites: true };
    propre = await createInstance(t.owner.db, {
      slug: 'activite',
      nom: 'Activité',
      type: 'propre',
      config: { ecrituresReelles: true, modules: ['cerveau'] },
    });
    porteur = await createInstance(t.owner.db, {
      slug: 'mandat-alpes',
      nom: 'Alpes',
      type: 'mandat',
      config: { ecrituresReelles: true },
    });
    await partenaire('Alpes OS · Fictif');
    await partenaire('Autre OS · Fictif');
  });
  afterAll(async () => {
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });

  it('files the question in Mon activité, where it can be answered', async () => {
    const { cle, message } = await recevoir('Alpes OS · Fictif');
    expect(await sujetDe(propre, cle)).toMatchObject({
      type: 'mail_a_repondre',
      source: 'routine',
      priorite: 4,
    });
    const vus = await listInbox(t.app.db, propre, 'tout');
    expect(vus.find((s) => s.partage?.chemin === message.messageId)).toBeDefined();
    const attente = await withInstance(t.app.db, propre.id, questionsEnAttente);
    expect(attente).toContainEqual(
      expect.objectContaining({ cle, texte: 'Combien de sauvegardes ?' }),
    );
  });

  it('leaves a plain information where it was', async () => {
    const { cle } = await recevoir('Alpes OS · Fictif', 'info');
    expect(await sujetDe(propre, cle)).toBeUndefined();
  });

  it('sends the pilot’s answer through the relay, without touching the shared folder', async () => {
    ops = [];
    const { cle, message } = await recevoir('Alpes OS · Fictif');
    const sujet = await sujetDe(propre, cle);
    await repondreMessagePartage(
      t.app.db,
      propre,
      sujet!.id,
      { sujet: 'Re : fictif', corps: 'Oui.' },
      noeudPartage,
      true,
    );
    expect(ops).toEqual([]);
    expect(await envoyes()).toContainEqual(
      expect.objectContaining({ enReponseA: message.messageId, texte: 'Oui.', simulation: false }),
    );
    expect((await sorties()).length).toBeGreaterThan(0);
    expect(await sujetDe(propre, cle)).toMatchObject({ statut: 'traite', traitePar: 'pilote' });
  });

  it('keeps the question open when real writes are closed', async () => {
    const { cle } = await recevoir('Alpes OS · Fictif');
    const sujet = await sujetDe(propre, cle);
    await expect(
      repondreMessagePartage(
        t.app.db,
        propre,
        sujet!.id,
        { sujet: 'Re', corps: 'Non.' },
        noeudPartage,
        false,
      ),
    ).rejects.toThrow(/rien n'est parti/);
    expect(await sujetDe(propre, cle)).toMatchObject({ statut: 'a_traiter' });
  });

  it('lets the agent answer an informative question alone', async () => {
    const { cle } = await recevoir('Alpes OS · Fictif');
    expect(await repondrePartage(t.app.db, propre, true, reponse(cle), noeudPartage)).toEqual({
      statut: 'envoyee',
    });
    expect(await sujetDe(propre, cle)).toMatchObject({ statut: 'traite', traitePar: 'agent' });
  });

  it('only prepares the answer to a partner the pilot did not authorise', async () => {
    const { cle } = await recevoir('Autre OS · Fictif');
    const avant = (await envoyes()).length;
    expect(await repondrePartage(t.app.db, propre, true, reponse(cle), noeudPartage)).toMatchObject(
      { statut: 'preparee' },
    );
    expect((await envoyes()).length).toBe(avant);
  });

  it('calls the agent as soon as a question waits, once per new question', async () => {
    const runs = () =>
      withInstance(t.app.db, propre.id, (tx) =>
        tx
          .select()
          .from(executions)
          .where(and(eq(executions.instanceId, propre.id), eq(executions.routine, 'question'))),
      );
    await recevoir('Alpes OS · Fictif');
    await planifier(t.app.db);
    expect(await runs()).toHaveLength(1);
    await withInstance(t.app.db, propre.id, (tx) =>
      tx.update(executions).set({ statut: 'terminee', fin: new Date() }),
    );
    await planifier(t.app.db);
    expect(await runs()).toHaveLength(1);
    await recevoir('Alpes OS · Fictif');
    await planifier(t.app.db);
    expect(await runs()).toHaveLength(2);
    // Mise en pause avant de partir, puis réactivée : la question attend toujours sa réponse.
    for (const actif of [false, true])
      await withInstance(t.app.db, propre.id, (tx) => modifierRoutine(tx, 'question', { actif }));
    await planifier(t.app.db);
    expect((await runs()).filter((e) => e.statut === 'demandee')).toHaveLength(1);
  });
});
