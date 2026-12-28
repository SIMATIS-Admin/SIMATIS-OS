import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { createToken } from '../mcp/tokens.js';
import {
  annulerDemandeAssistant,
  appliquerAssistant,
  AssistantRefuse,
  DELAI_ASSISTANT_MS,
  demandeAssistant,
  demanderAssistant,
  ecarterAssistant,
  lireAssistant,
  poserReponseAssistant,
  viderAssistant,
} from './assistant.js';
import { corrigerSujet } from './corriger.js';
import { deposerSujet, type DepotSujet } from './depot.js';
import { appliquerLot } from './lot.js';
import { remettre, type LigneARanger } from './ranger.js';

const INCONNU = '00000000-0000-4000-8000-000000000000';

describe('Inbox : assistant sur un lot', () => {
  let t: TestApp;
  let secretsDir: string;
  let app: ReturnType<typeof buildApp>;
  let propre: Instance;
  let mandat: Instance;
  let autre: Instance;
  let n = 0;
  const deps = () => ({ secretsDir, realWrites: false });

  const deposer = async (i: Instance, extra: Partial<DepotSujet> = {}) =>
    (
      await withInstance(t.app.db, i.id, (tx) =>
        deposerSujet(tx, {
          type: 'mail_a_repondre',
          titre: `Sujet fictif ${++n}`,
          origine: 'messagerie',
          source: 'routine',
          sourceId: `cle-${n}`,
          ...extra,
        }),
      )
    ).id;
  const ligne = async (id: string) => {
    const { rows } = await t.owner.pool.query<{
      statut: string;
      priorite: number;
      echeance: Date | null;
      tache_id: string | null;
      reponse_preparee: { objet: string | null; texte: string; lienBrouillon: null } | null;
      updated_at: Date;
      brouillon: string | null;
      reponse_copiee_le: Date | null;
    }>(
      `select statut, priorite, echeance, tache_id, reponse_preparee, updated_at, brouillon,
              reponse_copiee_le
         from sujets where id = $1`,
      [id],
    );
    return rows[0]!;
  };
  // Une demande posée puis la réponse de Claude : la proposition à appliquer.
  const proposer = async (i: Instance, ids: string[], operations: unknown[]) => {
    await viderAssistant(t.app.db, i);
    const c = await demanderAssistant(t.app.db, i, 'Consigne fictive', ids);
    await poserReponseAssistant(t.app.db, i, c.enCours!.demandeLe, {
      reponse: { texte: 'Voici.', operations },
    });
    const apres = await lireAssistant(t.app.db, i);
    return { conversation: apres, message: apres.messages.at(-1)! };
  };

  beforeAll(async () => {
    t = await setupTestApp();
    secretsDir = await mkdtemp(path.join(tmpdir(), 'assistant-'));
    propre = await createInstance(t.owner.db, { slug: 'as-propre', nom: 'Propre', type: 'propre' });
    mandat = await createInstance(t.owner.db, { slug: 'as-mandat', nom: 'Mandat', type: 'mandat' });
    autre = await createInstance(t.owner.db, { slug: 'as-autre', nom: 'Autre', type: 'mandat' });
    app = buildApp({ pool: t.app.pool, db: t.app.db, version: 'test', secretsDir });
  });
  afterAll(async () => {
    await app.close();
    await rm(secretsDir, { recursive: true, force: true });
    await t.drop();
  });

  it('pose la consigne avec son lot, et refuse une seconde pendant que Claude répond', async () => {
    const a = await deposer(mandat);
    const b = await deposer(mandat);
    expect((await lireAssistant(t.app.db, mandat)).messages).toEqual([]);
    const c = await demanderAssistant(t.app.db, mandat, '  Classe le premier  ', [a, b, a]);
    expect(c.messages).toMatchObject([{ de: 'marc', texte: 'Classe le premier', portee: 2 }]);
    expect(c.enCours?.ids).toEqual([a, b]);
    await expect(demanderAssistant(t.app.db, mandat, 'Encore', [a])).rejects.toThrow(
      AssistantRefuse,
    );
    await expect(viderAssistant(t.app.db, mandat)).rejects.toThrow(AssistantRefuse);
    await annulerDemandeAssistant(t.app.db, mandat);
    const libre = await lireAssistant(t.app.db, mandat);
    expect(libre.enCours).toBeNull();
    expect(libre.messages).toHaveLength(1);
    await expect(demanderAssistant(t.app.db, mandat, '   ', [a])).rejects.toThrow(/consigne/);
    await expect(demanderAssistant(t.app.db, mandat, 'x', [])).rejects.toThrow(/Aucune entrée/);
  });

  it('donne à l’exécuteur le lot numéroté, entrées des mandats comprises', async () => {
    const chez = await deposer(mandat, { titre: 'Demande fictive', resume: 'r'.repeat(900) });
    const ici = await deposer(propre, { titre: 'Note fictive' });
    const ailleurs = await deposer(autre);
    await viderAssistant(t.app.db, mandat);
    // Depuis un mandat, l'entrée d'un autre espace n'est pas lue.
    await demanderAssistant(t.app.db, mandat, 'Trie', [ailleurs, chez]);
    const vue = await demandeAssistant(t.app.db, mandat);
    expect(vue?.entrees).toMatchObject([{ n: 2, titre: 'Demande fictive', espace: 'Mandat' }]);
    expect(vue?.entrees[0]?.resume).toHaveLength(400);
    await annulerDemandeAssistant(t.app.db, mandat);
    expect(await demandeAssistant(t.app.db, mandat)).toBeNull();

    await viderAssistant(t.app.db, propre);
    await demanderAssistant(t.app.db, propre, 'Trie tout', [ici, chez]);
    const large = await demandeAssistant(t.app.db, propre);
    expect(large).toMatchObject({ instance: 'as-propre', consigne: 'Trie tout' });
    expect(large?.entrees.map((e) => [e.n, e.espace])).toEqual([
      [1, 'Propre'],
      [2, 'Mandat'],
    ]);
    await annulerDemandeAssistant(t.app.db, propre);
  });

  it('range la réponse de Claude en changements lisibles, par numéro d’entrée', async () => {
    const a = await deposer(mandat, { titre: 'Publicité fictive' });
    const b = await deposer(mandat, { titre: 'Relance fictive' });
    const { message } = await proposer(
      mandat,
      [a, b],
      [
        { op: 'sans_suite', entrees: [1] },
        { op: 'tache', entrees: [2], echeance: '2027-01-15' },
        { op: 'priorite', entrees: [1, 2, 2], priorite: 5 },
        { op: 'echeance', entrees: [2], echeance: null },
      ],
    );
    expect(message).toMatchObject({ de: 'claude', texte: 'Voici.', statut: 'en_attente' });
    expect(message.changements).toEqual([
      {
        operation: { op: 'sans_suite', ids: [a] },
        resume: 'Classer sans suite 1 entrée',
        titres: ['Publicité fictive'],
      },
      {
        operation: { op: 'tache', ids: [b], echeance: '2027-01-15T12:00:00.000Z' },
        resume: 'Transformer 1 entrée en tâche, pour le 15/01/2027',
        titres: ['Relance fictive'],
      },
      {
        operation: { op: 'priorite', ids: [a, b], priorite: 5 },
        resume: 'Passer 2 entrées en priorité 5',
        titres: ['Publicité fictive', 'Relance fictive'],
      },
      {
        operation: { op: 'echeance', ids: [b], echeance: null },
        resume: 'Retirer l’échéance de 1 entrée',
        titres: ['Relance fictive'],
      },
    ]);
    // Rien n'a bougé : Claude propose seulement.
    expect(await ligne(a)).toMatchObject({ statut: 'a_traiter', priorite: 3 });
  });

  it('tient pour un échec une réponse inutilisable ou une entrée hors du lot', async () => {
    const a = await deposer(mandat);
    for (const reponse of [
      { texte: 'x', operations: [{ op: 'sans_suite', entrees: [2] }] },
      { texte: 'x', operations: [{ op: 'envoyer', entrees: [1] }] },
      'bonjour',
    ]) {
      await viderAssistant(t.app.db, mandat);
      const c = await demanderAssistant(t.app.db, mandat, 'Consigne', [a]);
      expect(await poserReponseAssistant(t.app.db, mandat, c.enCours!.demandeLe, { reponse })).toBe(
        true,
      );
      const apres = await lireAssistant(t.app.db, mandat);
      expect(apres.enCours).toBeNull();
      expect(apres.erreur).toMatch(/Reformulez/);
      expect(apres.messages).toHaveLength(1);
    }
    // Une nouvelle consigne efface l'erreur ; une réponse arrivée pour une autre demande est ignorée.
    const c = await demanderAssistant(t.app.db, mandat, 'Autre', [a]);
    expect(c.erreur).toBeUndefined();
    expect(
      await poserReponseAssistant(t.app.db, mandat, '2020-01-01T00:00:00.000Z', {
        reponse: { texte: 'tard' },
      }),
    ).toBe(false);
    expect(
      await poserReponseAssistant(t.app.db, mandat, c.enCours!.demandeLe, { erreur: 'Panne' }),
    ).toBe(true);
    expect((await lireAssistant(t.app.db, mandat)).erreur).toBe('Panne');
    expect(
      await poserReponseAssistant(t.app.db, mandat, c.enCours!.demandeLe, { erreur: 'Encore' }),
    ).toBe(false);
  });

  it('libère la conversation quand l’exécuteur ne répond pas', async () => {
    const a = await deposer(mandat);
    await viderAssistant(t.app.db, mandat);
    const c = await demanderAssistant(t.app.db, mandat, 'Consigne', [a]);
    const plusTard = new Date(new Date(c.enCours!.demandeLe).getTime() + DELAI_ASSISTANT_MS + 1000);
    const lu = await lireAssistant(t.app.db, mandat, plusTard);
    expect(lu.enCours).toBeNull();
    expect(lu.erreur).toMatch(/exécuteur/);
  });

  it('applique les changements cochés, dans chaque espace, et dit ce qui est refusé', async () => {
    const pub = await deposer(mandat);
    const relance = await deposer(mandat, { titre: 'Préparer une offre fictive' });
    const ici = await deposer(propre);
    const dejaTraitee = await deposer(mandat);
    await appliquerLot(t.app.db, mandat, [dejaTraitee], { action: 'traite' });
    const { message } = await proposer(
      propre,
      [pub, relance, ici, dejaTraitee],
      [
        { op: 'sans_suite', entrees: [1, 4] },
        { op: 'tache', entrees: [2], echeance: '2027-01-15' },
        { op: 'priorite', entrees: [3], priorite: 5 },
        { op: 'echeance', entrees: [3], echeance: '2027-02-01' },
      ],
    );
    await expect(appliquerAssistant(t.app.db, propre, message.id, [], deps())).rejects.toThrow(
      /au moins un/,
    );
    await expect(appliquerAssistant(t.app.db, propre, message.id, [7], deps())).rejects.toThrow(
      /inconnu/,
    );
    const r = await appliquerAssistant(t.app.db, propre, message.id, [2, 0, 1], deps());
    expect(r.bilan).toBe(
      '1 entrée classée sans suite, 1 tâche créée, priorité changée sur 1 entrée. 1 entrée non modifiée : Entrée déjà traitée.',
    );
    expect(r.annulable).toEqual([pub]);
    expect(await ligne(pub)).toMatchObject({ statut: 'sans_suite' });
    expect(await ligne(dejaTraitee)).toMatchObject({ statut: 'traite' });
    expect(await ligne(ici)).toMatchObject({ priorite: 5, echeance: null });
    const devenue = await ligne(relance);
    expect(devenue.statut).toBe('tache');
    const { rows } = await t.owner.pool.query<{ titre: string; echeance: Date }>(
      'select titre, echeance from taches where id = $1',
      [devenue.tache_id],
    );
    expect(rows[0]?.titre).toBe('Préparer une offre fictive');
    expect(rows[0]?.echeance.toISOString()).toBe('2027-01-15T12:00:00.000Z');
    const fin = r.conversation.messages.at(-1)!;
    expect(fin).toMatchObject({ statut: 'appliquee', appliquees: [0, 1, 2], bilan: r.bilan });
    await expect(appliquerAssistant(t.app.db, propre, message.id, [3], deps())).rejects.toThrow(
      /déjà traités/,
    );
  });

  it('range entrée par entrée ce que le pilote a relu, sous un même lot', async () => {
    const [a, b, c, d] = [
      await deposer(mandat),
      await deposer(mandat, { titre: 'Rappeler un client fictif' }),
      await deposer(propre),
      await deposer(propre),
    ];
    const { message } = await proposer(
      propre,
      [a, b, c, d],
      [
        { op: 'sans_suite', entrees: [1, 2, 3] },
        { op: 'echeance', entrees: [4], echeance: '2027-02-01' },
      ],
    );
    const hors = await deposer(propre);
    const passee = [{ id: a, rangement: 'attente' as const, jusqua: new Date(0) }];
    const refus = (lignes: LigneARanger[]) =>
      expect(appliquerAssistant(t.app.db, propre, message.id, [], deps(), lignes)).rejects;
    await refus([{ id: hors, rangement: 'sans_suite' }]).toThrow(/inconnu/);
    await refus(passee).toThrow(/date à venir/);
    // « b » devient une tâche, « c » a été décochée.
    const r = await appliquerAssistant(t.app.db, propre, message.id, [1], deps(), [
      { id: a, rangement: 'sans_suite' },
      { id: b, rangement: 'tache', echeance: null },
    ]);
    expect(r.bilan).toBe(
      '1 entrée classée sans suite, 1 tâche créée, échéance changée sur 1 entrée.',
    );
    expect(r.faits).toBe(3);
    expect(await ligne(c)).toMatchObject({ statut: 'a_traiter' });
    expect((await ligne(d)).echeance).not.toBeNull();
    const remis = await remettre(t.app.db, propre, { lot: r.lot! });
    expect(remis.faits.sort()).toEqual([a, b].sort());
    expect(await ligne(b)).toMatchObject({ statut: 'a_traiter', tache_id: null });
  });

  it('dit quand Claude n’a pas compris la consigne', async () => {
    const a = await deposer(mandat);
    await viderAssistant(t.app.db, mandat);
    const d = await demanderAssistant(t.app.db, mandat, 'Fais le nécessaire', [a]);
    await poserReponseAssistant(t.app.db, mandat, d.enCours!.demandeLe, {
      reponse: { texte: 'Que voulez-vous changer ?', incompris: true },
    });
    const fin = (await lireAssistant(t.app.db, mandat)).messages.at(-1);
    expect(fin).toMatchObject({ texte: 'Que voulez-vous changer ?', incompris: true });
  });

  describe('faire revenir et mettre en ordre', () => {
    const jourDans = (jours: number) =>
      new Date(Date.now() + jours * 24 * 3_600_000).toISOString().slice(0, 10);
    const revient = async (id: string) =>
      (
        await t.owner.pool.query<{ revient_le: Date | null }>(
          'select revient_le from sujets where id = $1',
          [id],
        )
      ).rows[0]!.revient_le;

    it('propose de faire revenir des entrées un jour donné, puis l’applique', async () => {
      const [a, b, close] = [await deposer(mandat), await deposer(propre), await deposer(mandat)];
      const jour = jourDans(7);
      const { message } = await proposer(
        propre,
        [a, b, close],
        [{ op: 'attente', entrees: [1, 2, 3], jusqua: jour }],
      );
      const [annee, mois, j] = jour.split('-');
      expect(message.changements?.[0]).toMatchObject({
        resume: `Faire revenir 3 entrées le ${j}/${mois}/${annee}`,
      });
      expect(await revient(a)).toBeNull();
      await appliquerLot(t.app.db, mandat, [close], { action: 'traite' });
      const r = await appliquerAssistant(t.app.db, propre, message.id, undefined, deps());
      expect(r.bilan).toBe(
        '2 entrées mises en attente. 1 entrée non modifiée : Entrée déjà traitée.',
      );
      const le = (await revient(a))!;
      // Huit heures du matin à Paris, ce jour-là.
      expect(le.toLocaleString('sv-SE', { timeZone: 'Europe/Paris' })).toBe(`${jour} 08:00:00`);
      expect(await revient(b)).toEqual(le);
    });

    it('refuse une date passée, à la réponse comme à l’application', async () => {
      const a = await deposer(mandat);
      const { conversation } = await proposer(
        mandat,
        [a],
        [{ op: 'attente', entrees: [1], jusqua: jourDans(-2) }],
      );
      expect(conversation.erreur).toMatch(/date déjà passée/);
      const { message } = await proposer(
        mandat,
        [a],
        [{ op: 'attente', entrees: [1], jusqua: jourDans(3) }],
      );
      await t.owner.pool.query(
        `update inbox_assistant set conversation = replace(conversation::text, $1, $2)::jsonb where instance_id = $3`,
        [`"jusqua": "${jourDans(3)}`, `"jusqua": "${jourDans(-3)}`, mandat.id],
      );
      const r = await appliquerAssistant(t.app.db, mandat, message.id, undefined, deps());
      expect(r.bilan).toBe('Rien n’a changé. 1 entrée non modifiée : Choisissez une date à venir.');
      expect(await revient(a)).toBeNull();
    });

    it('garde l’ordre conseillé, réduit aux entrées du lot', async () => {
      const [a, b, c] = [await deposer(mandat), await deposer(propre), await deposer(mandat)];
      const demande = async (ordre: unknown) => {
        await viderAssistant(t.app.db, propre);
        const d = await demanderAssistant(t.app.db, propre, 'Par quoi commencer ?', [a, b, c]);
        await poserReponseAssistant(t.app.db, propre, d.enCours!.demandeLe, {
          reponse: { texte: 'Commence par là.', ordre },
        });
        return lireAssistant(t.app.db, propre);
      };
      expect((await demande([3, 1, 9, 3])).messages.at(-1)).toMatchObject({ ordre: [c, a] });
      expect((await demande([])).messages.at(-1)).not.toHaveProperty('ordre');
      expect((await demande([12])).messages.at(-1)).not.toHaveProperty('ordre');
      expect((await demande(Array.from({ length: 11 }, () => 1))).erreur).toMatch(/inutilisable/);
    });
  });

  it('remet à traiter, change l’échéance, et écarte une proposition sans rien toucher', async () => {
    const classee = await deposer(mandat);
    await appliquerLot(t.app.db, mandat, [classee], { action: 'sans_suite' });
    const ouverte = await deposer(mandat);
    const un = await proposer(
      mandat,
      [classee, ouverte],
      [
        { op: 'a_traiter', entrees: [1] },
        { op: 'echeance', entrees: [2], echeance: '2027-02-01' },
      ],
    );
    const r = await appliquerAssistant(t.app.db, mandat, un.message.id, undefined, deps());
    expect(r.bilan).toBe('1 entrée remise à traiter, échéance changée sur 1 entrée.');
    expect(r.annulable).toEqual([]);
    expect(await ligne(classee)).toMatchObject({ statut: 'a_traiter' });
    expect((await ligne(ouverte)).echeance?.toISOString()).toBe('2027-02-01T12:00:00.000Z');

    const deux = await proposer(mandat, [ouverte], [{ op: 'sans_suite', entrees: [1] }]);
    const ecartee = await ecarterAssistant(t.app.db, mandat, deux.message.id);
    expect(ecartee.messages.at(-1)).toMatchObject({ statut: 'ecartee' });
    expect(await ligne(ouverte)).toMatchObject({ statut: 'a_traiter' });
    await expect(ecarterAssistant(t.app.db, mandat, INCONNU)).rejects.toThrow(/introuvable/);
  });

  describe('sur une entrée', () => {
    const demander = async (i: Instance, id: string, operations: unknown[]) => {
      await viderAssistant(t.app.db, i);
      const c = await demanderAssistant(t.app.db, i, 'Prépare une réponse', [id], 'entree');
      await poserReponseAssistant(t.app.db, i, c.enCours!.demandeLe, {
        reponse: { texte: 'Voici une réponse.', operations },
      });
      return (await lireAssistant(t.app.db, i)).messages.at(-1)!;
    };

    it('ne donne à Claude que les échanges sur la même entrée, ou ceux des lots', async () => {
      const a = await deposer(mandat, { titre: 'Entrée A' });
      const b = await deposer(mandat, { titre: 'Entrée B' });
      await viderAssistant(t.app.db, mandat);
      const tour = async (
        texte: string,
        ids: string[],
        mode: 'lot' | 'entree',
        reponse: string,
      ) => {
        const c = await demanderAssistant(t.app.db, mandat, texte, ids, mode);
        await poserReponseAssistant(t.app.db, mandat, c.enCours!.demandeLe, {
          reponse: { texte: reponse, operations: [] },
        });
      };
      const fil = async (texte: string, ids: string[], mode: 'lot' | 'entree') => {
        await demanderAssistant(t.app.db, mandat, texte, ids, mode);
        const vue = await demandeAssistant(t.app.db, mandat);
        await annulerDemandeAssistant(t.app.db, mandat);
        return vue?.messages.map((m) => m.texte);
      };
      await tour('Sur A', [a], 'entree', 'Réponse pour A');
      await tour('Sur le lot', [a, b], 'lot', 'Réponse pour le lot');
      await tour('Sur B', [b], 'entree', 'Réponse pour B');
      expect(await fil('Encore A', [a], 'entree')).toEqual(['Sur A', 'Réponse pour A', 'Encore A']);
      expect(await fil('Encore B', [b], 'entree')).toEqual(['Sur B', 'Réponse pour B', 'Encore B']);
      expect(await fil('Encore le lot', [a], 'lot')).toEqual([
        'Sur le lot',
        'Réponse pour le lot',
        'Encore le lot',
      ]);
    });

    it('donne à l’exécuteur l’entrée en entier, avec la réponse déjà rangée', async () => {
      const a = await deposer(mandat, { titre: 'Demande fictive', resume: 'r'.repeat(9000) });
      const b = await deposer(mandat);
      await viderAssistant(t.app.db, propre);
      await expect(demanderAssistant(t.app.db, propre, 'x', [a, b], 'entree')).rejects.toThrow(
        /Ouvrez une entrée/,
      );
      await expect(demanderAssistant(t.app.db, propre, 'x', [INCONNU], 'entree')).rejects.toThrow(
        /Ouvrez une entrée/,
      );
      const c = await demanderAssistant(t.app.db, propre, 'Réponds', [a], 'entree');
      expect(c.messages.at(-1)).toMatchObject({ de: 'marc', entree: 'Demande fictive' });
      expect(c.messages.at(-1)?.portee).toBeUndefined();
      const vue = await demandeAssistant(t.app.db, propre);
      expect(vue).toMatchObject({ mode: 'entree' });
      expect(vue?.entrees[0]).toMatchObject({ n: 1, espace: 'Mandat', reponse: null });
      expect(vue?.entrees[0]?.resume).toHaveLength(8000);
      await annulerDemandeAssistant(t.app.db, propre);
    });

    it('range la réponse rédigée dans l’entrée, sans rien envoyer ni la faire retrier', async () => {
      const a = await deposer(mandat, { titre: 'Question fictive' });
      const avant = await ligne(a);
      const message = await demander(propre, a, [
        {
          op: 'reponse',
          objet: 'Re : question fictive',
          texte: 'Bonjour Camille,\n\nOui.\n\nMarc',
        },
        { op: 'priorite', entrees: [1], priorite: 4 },
      ]);
      expect(message.changements?.[0]).toEqual({
        operation: {
          op: 'reponse',
          ids: [a],
          objet: 'Re : question fictive',
          texte: 'Bonjour Camille,\n\nOui.\n\nMarc',
        },
        resume: 'Ranger cette réponse dans l’entrée',
        titres: ['Question fictive'],
      });
      expect((await ligne(a)).reponse_preparee).toBeNull();
      const r = await appliquerAssistant(t.app.db, propre, message.id, [0], deps());
      expect(r.bilan).toBe('Réponse rangée dans l’entrée.');
      expect(r.annulable).toEqual([]);
      const apres = await ligne(a);
      expect(apres.statut).toBe('a_traiter');
      expect(apres.priorite).toBe(3);
      expect(apres.reponse_preparee).toMatchObject({
        objet: 'Re : question fictive',
        texte: 'Bonjour Camille,\n\nOui.\n\nMarc',
        lienBrouillon: null,
      });
      expect(apres.updated_at.getTime()).toBe(avant.updated_at.getTime());
      // La réponse rangée repart vers Claude à la consigne suivante (« raccourcis-la »).
      await viderAssistant(t.app.db, propre);
      await demanderAssistant(t.app.db, propre, 'Raccourcis', [a], 'entree');
      expect((await demandeAssistant(t.app.db, propre))?.entrees[0]?.reponse).toMatch(/^Bonjour/);
      await annulerDemandeAssistant(t.app.db, propre);
    });

    it('part du texte que le pilote a sous les yeux, et la réponse réécrite prend sa place', async () => {
      const a = await deposer(mandat, { titre: 'Question fictive' });
      const garde = { brouillon: 'Ma version, déjà copiée.', copiee: true };
      await corrigerSujet(t.app.db, mandat, a, garde);
      await demanderAssistant(t.app.db, propre, 'Plus court', [a], 'entree');
      const vue = await demandeAssistant(t.app.db, propre);
      expect(vue?.entrees[0]?.reponse).toBe('Ma version, déjà copiée.');
      await annulerDemandeAssistant(t.app.db, propre);
      const message = await demander(propre, a, [{ op: 'reponse', objet: null, texte: 'Bref.' }]);
      await appliquerAssistant(t.app.db, propre, message.id, [0], deps());
      expect(await ligne(a)).toMatchObject({
        brouillon: null,
        reponse_copiee_le: null,
        reponse_preparee: { texte: 'Bref.' },
      });
    });

    it('laisse au compte rendu les notes du pilote', async () => {
      const a = await deposer(mandat, { titre: 'Réunion fictive', type: 'compte_rendu' });
      await corrigerSujet(t.app.db, mandat, a, { brouillon: 'Mes notes.' });
      const message = await demander(propre, a, [{ op: 'reponse', objet: null, texte: 'Bref.' }]);
      await appliquerAssistant(t.app.db, propre, message.id, [0], deps());
      expect(await ligne(a)).toMatchObject({ brouillon: 'Mes notes.' });
    });

    it('refuse la réponse sur une entrée déjà traitée, et toute réponse rédigée sur un lot', async () => {
      const a = await deposer(mandat);
      const message = await demander(mandat, a, [{ op: 'reponse', texte: 'Bonjour,' }]);
      expect(message.changements?.[0]?.operation).toMatchObject({ objet: null });
      await appliquerLot(t.app.db, mandat, [a], { action: 'traite' });
      const r = await appliquerAssistant(t.app.db, mandat, message.id, undefined, deps());
      expect(r.bilan).toBe('Rien n’a changé. 1 entrée non modifiée : Entrée déjà traitée.');
      expect((await ligne(a)).reponse_preparee).toBeNull();

      const b = await deposer(mandat);
      await viderAssistant(t.app.db, mandat);
      const c = await demanderAssistant(t.app.db, mandat, 'Réponds à tout', [b]);
      await poserReponseAssistant(t.app.db, mandat, c.enCours!.demandeLe, {
        reponse: { texte: 'x', operations: [{ op: 'reponse', texte: 'Bonjour,' }] },
      });
      const lot = await lireAssistant(t.app.db, mandat);
      expect(lot.erreur).toMatch(/L’entrée ouverte/);
      expect(lot.messages).toHaveLength(1);
      // Deux entrées pour une réponse : hors format.
      const d = await demanderAssistant(t.app.db, mandat, 'Réponds', [b], 'entree');
      await poserReponseAssistant(t.app.db, mandat, d.enCours!.demandeLe, {
        reponse: { texte: 'x', operations: [{ op: 'reponse', entrees: [1, 2], texte: 'B' }] },
      });
      expect((await lireAssistant(t.app.db, mandat)).erreur).toMatch(/inutilisable/);
    });
  });

  describe('routes', () => {
    const pilote = (method: 'GET' | 'POST', url: string, payload?: object) =>
      app.inject({ method, url: `/api/i/as-mandat/inbox/assistant${url}`, payload });

    it('porte la conversation de bout en bout, de la consigne à l’application', async () => {
      const a = await deposer(mandat, { titre: 'Publicité fictive' });
      await viderAssistant(t.app.db, mandat);
      const runner = (await createToken(t.owner.db, { nom: 'runner', portee: 'runner' })).token;
      const exec = (method: 'GET' | 'POST', payload?: object) =>
        app.inject({
          method,
          url: '/api/runner/inbox-assistant',
          headers: { authorization: `Bearer ${runner}` },
          payload,
        });
      expect(
        (await app.inject({ method: 'GET', url: '/api/runner/inbox-assistant' })).statusCode,
      ).toBe(401);
      expect((await pilote('POST', '', { texte: 'x', ids: [] })).statusCode).toBe(400);
      expect((await pilote('POST', '', { texte: 'x', ids: ['non'] })).statusCode).toBe(400);
      expect((await pilote('POST', '', { texte: 'x', ids: [a], mode: 'tout' })).statusCode).toBe(
        400,
      );
      const seule = await pilote('POST', '', { texte: 'Réponds', ids: [a], mode: 'entree' });
      expect(seule.json()).toMatchObject({ enCours: { mode: 'entree' } });
      expect((await pilote('POST', '/annuler')).statusCode).toBe(200);

      const pose = await pilote('POST', '', { texte: 'Classe la publicité', ids: [a] });
      expect(pose.statusCode).toBe(200);
      expect((await pilote('POST', '', { texte: 'Encore', ids: [a] })).statusCode).toBe(409);

      const file = (await exec('GET')).json<{ instance: string; demandeLe: string }[]>();
      const demande = file.find((d) => d.instance === 'as-mandat')!;
      expect(demande).toMatchObject({ consigne: 'Classe la publicité' });
      expect((await exec('POST', { instance: 'as-mandat' })).statusCode).toBe(400);
      expect(
        (
          await exec('POST', {
            instance: 'inconnue',
            demandeLe: demande.demandeLe,
            erreur: 'x',
          })
        ).statusCode,
      ).toBe(404);
      const rendu = await exec('POST', {
        instance: 'as-mandat',
        demandeLe: demande.demandeLe,
        reponse: { texte: 'Une publicité.', operations: [{ op: 'sans_suite', entrees: [1] }] },
      });
      expect(rendu.json()).toEqual({ ok: true });

      const lue = (await pilote('GET', '')).json<{
        enCours: null;
        messages: { id: string; statut?: string }[];
      }>();
      expect(lue.enCours).toBeNull();
      const message = lue.messages.at(-1)!;
      expect(message.statut).toBe('en_attente');
      expect(
        (await pilote('POST', `/${message.id}/appliquer`, { indices: ['a'] })).statusCode,
      ).toBe(400);
      const applique = await pilote('POST', `/${message.id}/appliquer`, {});
      expect(applique.json()).toMatchObject({
        bilan: '1 entrée classée sans suite.',
        annulable: [a],
      });
      expect(await ligne(a)).toMatchObject({ statut: 'sans_suite' });
      expect((await pilote('POST', `/${message.id}/ecarter`)).statusCode).toBe(409);
      expect((await pilote('POST', '/vider')).json()).toEqual({ messages: [], enCours: null });
      expect((await pilote('POST', '/annuler')).statusCode).toBe(200);
    });
  });
});
