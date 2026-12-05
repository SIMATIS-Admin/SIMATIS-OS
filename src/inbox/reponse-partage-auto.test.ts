import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import type { Operation, Resultat } from '../cerveau/file.js';
import { RunnerInjoignable } from '../cerveau/file.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { deposerSujet } from './depot.js';
import { repondrePartage, type ReponsePartage } from './reponse-partage-auto.js';
import { sujets } from './schema.js';

const reponse = (cle: string, extra: Partial<ReponsePartage> = {}): ReponsePartage => ({
  cle,
  sujet: 'Re : Question fictive',
  texte: 'Oui, une fois par jour (réponse fictive).',
  informative: true,
  sources: 'brain/outils/fiche-fictive.md',
  ...extra,
});

describe('Réponse de l’agent à une question de l’espace partagé', () => {
  let t: TestApp;
  let ouverte: Instance;
  let fermee: Instance;
  let ops: Operation[];
  const ok = (op: Operation): Promise<Resultat> => {
    ops.push(op);
    return Promise.resolve({ ok: true, chemin: 'echanges/2026-12-05-1800-pilote-re.md' });
  };

  const deposer = (inst: Instance, cle: string) =>
    withInstance(t.app.db, inst.id, (tx) =>
      deposerSujet(tx, {
        type: 'mail_a_repondre',
        titre: 'Répondre : Question fictive',
        origine: 'messagerie',
        source: 'routine',
        sourceId: cle,
      }),
    );
  const lignes = (inst: Instance) =>
    withInstance(t.app.db, inst.id, (tx) =>
      tx.select().from(sujets).where(eq(sujets.instanceId, inst.id)).orderBy(sujets.createdAt),
    );
  const parCle = async (inst: Instance, cle: string) =>
    (
      await withInstance(t.app.db, inst.id, (tx) =>
        tx
          .select()
          .from(sujets)
          .where(and(eq(sujets.instanceId, inst.id), eq(sujets.sourceId, cle))),
      )
    )[0];

  beforeAll(async () => {
    t = await setupTestApp();
    ouverte = await createInstance(t.owner.db, {
      slug: 'auto-ouverte',
      nom: 'Ouverte',
      type: 'propre',
      config: { ecrituresReelles: true },
    });
    fermee = await createInstance(t.owner.db, { slug: 'auto-fermee', nom: 'F', type: 'propre' });
  });
  afterAll(async () => {
    await t.drop();
  });

  it('sends an informative answer alone, closes the question and tells the pilot', async () => {
    ops = [];
    const cle = 'partage:echanges/2026-12-04-1002-autre-question.md';
    await deposer(ouverte, cle);
    expect(await repondrePartage(t.app.db, ouverte, true, reponse(cle), ok)).toEqual({
      statut: 'envoyee',
    });
    expect(ops).toMatchObject([
      { espace: 'partage', type: 'message', genre: 'reponse', sujet: 'Re : Question fictive' },
    ]);
    expect(await parCle(ouverte, cle)).toMatchObject({ statut: 'traite', traitePar: 'agent' });
    expect(await parCle(ouverte, `reponse-auto:${cle}`)).toMatchObject({
      statut: 'a_traiter',
      titre: 'Réponse envoyée : Re : Question fictive',
      resume: expect.stringContaining('Sources : brain/outils/fiche-fictive.md') as unknown,
    });
  });

  it('only prepares an answer that is not informative', async () => {
    ops = [];
    const cle = 'partage:echanges/2026-12-04-1100-autre-avis.md';
    await deposer(ouverte, cle);
    const issue = await repondrePartage(
      t.app.db,
      ouverte,
      true,
      reponse(cle, { informative: false }),
      ok,
    );
    expect(issue).toMatchObject({ statut: 'preparee' });
    expect(ops).toEqual([]);
    expect(await parCle(ouverte, cle)).toMatchObject({
      statut: 'a_traiter',
      reponsePreparee: { objet: 'Re : Question fictive', texte: reponse(cle).texte },
    });
  });

  it('only prepares when real writes are closed, or the runner cannot be reached', async () => {
    ops = [];
    const cle = 'partage:echanges/2026-12-04-1200-autre-q.md';
    await deposer(fermee, cle);
    expect(await repondrePartage(t.app.db, fermee, true, reponse(cle), ok)).toMatchObject({
      statut: 'preparee',
    });
    expect(ops).toEqual([]);

    const cle2 = 'partage:echanges/2026-12-04-1300-autre-q.md';
    await deposer(ouverte, cle2);
    const injoignable = () => Promise.reject(new RunnerInjoignable());
    expect(
      await repondrePartage(t.app.db, ouverte, true, reponse(cle2), injoignable),
    ).toMatchObject({
      statut: 'preparee',
      raison: expect.stringContaining('envoi impossible') as unknown,
    });
    expect(await parCle(ouverte, cle2)).toMatchObject({ statut: 'a_traiter' });
    expect(await parCle(ouverte, `reponse-auto:${cle2}`)).toBeUndefined();
  });

  it('touches nothing for an unknown, handled or non shared-space key', async () => {
    const avant = (await lignes(ouverte)).length;
    expect(
      await repondrePartage(t.app.db, ouverte, true, reponse('partage:echanges/absent.md'), ok),
    ).toEqual({ statut: 'introuvable' });
    expect(await repondrePartage(t.app.db, ouverte, true, reponse('fil-mail'), ok)).toEqual({
      statut: 'introuvable',
    });
    const cle = 'partage:echanges/2026-12-04-1002-autre-question.md';
    expect(await repondrePartage(t.app.db, ouverte, true, reponse(cle), ok)).toEqual({
      statut: 'introuvable',
    });
    expect((await lignes(ouverte)).length).toBe(avant);
  });
});
