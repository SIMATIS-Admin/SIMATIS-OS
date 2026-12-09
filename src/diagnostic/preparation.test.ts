import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { ChatIndisponible } from './chat.js';
import {
  autoriserSiPreparation,
  demanderPreRemplissage,
  domainesSite,
  dossierOsPour,
  enregistrerPreparation,
  MESSAGE_PREPARATION,
  resumeTestVma,
  urlDuSite,
} from './preparation.js';
import { diagnosticProjets } from './schema.js';
import { createProjet } from './service.js';
import { SupportInvalide } from './support.js';

describe('Baguette magique de l’étape 1', () => {
  let t: TestApp;
  let simatis: Instance;

  beforeAll(async () => {
    t = await setupTestApp();
    simatis = await createInstance(t.owner.db, {
      slug: 'simatis-baguette',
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
  const sql = async <T extends Record<string, unknown> = { id: string }>(
    texte: string,
    valeurs: unknown[],
  ) => (await t.owner.pool.query<T & { id: string }>(texte, valeurs)).rows;

  // Client fictif complet : entreprise, contact, affaire, rendez-vous avec compte rendu et
  // transcript, Test de VMA, activité.
  async function clientFictif(nom: string, domaine: string | null = 'atelier-fictif.test') {
    const [e] = await sql(
      'insert into entreprises (instance_id, nom, domaine) values ($1, $2, $3) returning id',
      [simatis.id, nom, domaine],
    );
    const [c] = await sql(
      "insert into contacts (instance_id, entreprise_id, nom, fonction, email) values ($1, $2, 'Jeanne Fictive', 'Dirigeante', $3) returning id",
      [simatis.id, e!.id, `jeanne@${domaine ?? 'gmail.com'}`],
    );
    const [o] = await sql(
      "insert into opportunites (instance_id, entreprise_id, contact_id, titre, etape) values ($1, $2, $3, 'Affaire fictive', 'detection') returning id",
      [simatis.id, e!.id, c!.id],
    );
    const [r] = await sql(
      `insert into rendez_vous (instance_id, event_id, titre, debut, statut, compte_rendu, transcript)
       values ($1, $2, 'Visio de découverte fictive', now() - interval '10 days', 'rdv', 'Compte rendu fictif : elle vend par réseau.', 'Moi : bonjour\nAutres : nous vendons par recommandation') returning id`,
      [simatis.id, `rdv-${nom}`],
    );
    await sql(
      'insert into rdv_contacts (instance_id, rendez_vous_id, contact_id) values ($1, $2, $3) returning id',
      [simatis.id, r!.id, c!.id],
    );
    await t.owner.pool.query(
      `insert into vma_tests (instance_id, entreprise_id, contact_id, entreprise_nom, type, statut, invitation_id, lien, expire_le, recue_le, reponses, ecran)
       values ($1, $2, $3, $4, 'essai', 'utilisee', $5, 'https://site.test/x', now() + interval '1 day', now(), $6, $7)`,
      [
        simatis.id,
        e!.id,
        c!.id,
        nom,
        randomBytes(16).toString('hex'),
        JSON.stringify({ ambition: { caActuel: 60000, caVise: 100000, partEngageeVisee: 0.8 } }),
        JSON.stringify({
          caMensuel: { total: 9000, engage: 2000, ponctuel: 1000, regulier: 6000 },
          synthese: {
            verdict: {
              titre: 'Verdict suspendu : deux chiffres se contredisent',
              points: ['Point fictif A'],
            },
            pratiques: { titre: 'Vos pratiques sont solides : 8 sur 8.' },
          },
        }),
      ],
    );
    await t.owner.pool.query(
      "insert into activites (instance_id, type, entreprise_id, at, titre, resume) values ($1, 'note', $2, now(), 'Note fictive', 'Résumé fictif de note')",
      [simatis.id, e!.id],
    );
    return { entrepriseId: e!.id, contactId: c!.id, opportuniteId: o!.id };
  }

  it('lance la demande à l’étape 1, avec son message', async () => {
    const p = await createProjet(t.app.db, simatis, { nom: 'Baguette A', activite: 'services' });
    await demanderPreRemplissage(t.app.db, simatis, p.id);
    const apres = await relire(p.id);
    expect(apres.demande).toBe('etape1_preparer');
    expect(apres.conversation.at(-1)).toMatchObject({
      de: 'pilote',
      etape: 1,
      texte: MESSAGE_PREPARATION,
    });
  });

  it('refuse pendant que Claude répond et quand le support est final', async () => {
    const p = await createProjet(t.app.db, simatis, { nom: 'Baguette B', activite: 'services' });
    await demanderPreRemplissage(t.app.db, simatis, p.id);
    await expect(demanderPreRemplissage(t.app.db, simatis, p.id)).rejects.toThrow(ChatIndisponible);
    const f = await createProjet(t.app.db, simatis, { nom: 'Baguette C', activite: 'services' });
    await withInstance(t.app.db, simatis.id, (tx) =>
      tx
        .update(diagnosticProjets)
        .set({ supportStatut: 'final' })
        .where(eq(diagnosticProjets.id, f.id)),
    );
    await expect(demanderPreRemplissage(t.app.db, simatis, f.id)).rejects.toThrow(/final/);
  });

  it('enregistre les trois champs, et la date seulement si elle est vide', async () => {
    const p = await createProjet(t.app.db, simatis, { nom: 'Baguette D', activite: 'services' });
    await demanderPreRemplissage(t.app.db, simatis, p.id);
    const saisie = {
      projetId: p.id,
      contexte: 'Contexte fictif',
      ditParDirigeant: 'Elle vend par réseau.',
      hypotheses: '1. Hypothèse fictive',
      dateDiagnostic: '2026-12-02',
    };
    await withInstance(t.app.db, simatis.id, (tx) => enregistrerPreparation(tx, saisie));
    let apres = await relire(p.id);
    expect(apres).toMatchObject({
      contexte: 'Contexte fictif',
      ditParDirigeant: 'Elle vend par réseau.',
      hypotheses: '1. Hypothèse fictive',
      dateDiagnostic: '2026-12-02',
    });
    await withInstance(t.app.db, simatis.id, (tx) =>
      enregistrerPreparation(tx, { ...saisie, contexte: 'Deuxième', dateDiagnostic: '2027-01-01' }),
    );
    apres = await relire(p.id);
    expect(apres.contexte).toBe('Deuxième');
    expect(apres.dateDiagnostic).toBe('2026-12-02');
  });

  it('refuse d’écrire sans demande du pilote, et sur un support final', async () => {
    const p = await createProjet(t.app.db, simatis, { nom: 'Baguette E', activite: 'services' });
    const saisie = { projetId: p.id, contexte: 'X', ditParDirigeant: '', hypotheses: '' };
    await expect(
      withInstance(t.app.db, simatis.id, (tx) => enregistrerPreparation(tx, saisie)),
    ).rejects.toThrow(SupportInvalide);
    expect((await relire(p.id)).contexte).toBe('');
  });

  it('réunit tout ce que l’OS sait du client : fiches, rendez-vous, VMA, historique', async () => {
    const ids = await clientFictif('Atelier Fictif');
    const p = await createProjet(t.app.db, simatis, {
      nom: 'Baguette F',
      activite: 'services',
      ...ids,
    });
    const dossier = await withInstance(t.app.db, simatis.id, async (tx) =>
      dossierOsPour(tx, await relire(p.id)),
    );
    expect(dossier.aDesElements).toBe(true);
    expect(dossier.domaines).toEqual(['atelier-fictif.test']);
    for (const attendu of [
      'Atelier Fictif',
      'Jeanne Fictive',
      'Affaire fictive',
      'Visio de découverte fictive',
      'elle vend par réseau',
      'Transcript brut',
      'nous vendons par recommandation',
      'Verdict suspendu',
      'total 9000',
      'Note fictive',
    ])
      expect(dossier.texte).toContain(attendu);
  });

  it('n’emprunte rien à un autre client', async () => {
    await clientFictif('Autre Entreprise Fictive', 'autre-fictif.test');
    const p = await createProjet(t.app.db, simatis, { nom: 'Baguette G', activite: 'services' });
    const dossier = await withInstance(t.app.db, simatis.id, async (tx) =>
      dossierOsPour(tx, await relire(p.id)),
    );
    expect(dossier.aDesElements).toBe(false);
    expect(dossier.texte).not.toContain('Autre Entreprise Fictive');
    expect(dossier.texte).toContain('Aucun rendez-vous lié.');
    expect(dossier.texte).toContain('Aucun Test de VMA pour ce client.');
  });

  it('ne lit les pages du site que pour la demande en cours, et seulement sur le domaine du client', async () => {
    const ids = await clientFictif('Atelier Site', 'site-fictif.test');
    const p = await createProjet(t.app.db, simatis, {
      nom: 'Baguette H',
      activite: 'services',
      ...ids,
    });
    const demander = (url: unknown, outil = 'WebFetch') =>
      withInstance(t.app.db, simatis.id, (tx) => autoriserSiPreparation(tx, outil, { url }));
    expect(await demander('https://site-fictif.test/')).toBeNull(); // aucune demande en cours
    await demanderPreRemplissage(t.app.db, simatis, p.id);
    await withInstance(t.app.db, simatis.id, (tx) =>
      tx
        .update(diagnosticProjets)
        .set({ statutChat: 'en_cours' })
        .where(eq(diagnosticProjets.id, p.id)),
    );
    expect(await demander('https://site-fictif.test/offres')).toMatchObject({ behavior: 'allow' });
    expect(await demander('https://sous.site-fictif.test/')).toMatchObject({ behavior: 'allow' });
    expect(await demander('https://autre.test/?q=site-fictif.test')).toMatchObject({
      behavior: 'deny',
    });
    expect(await demander('https://site-fictif.test.autre.test/')).toMatchObject({
      behavior: 'deny',
    });
    expect(await demander('ftp://site-fictif.test/')).toMatchObject({ behavior: 'deny' });
    expect(await demander('https://site-fictif.test/', 'Read')).toMatchObject({ behavior: 'deny' });
    expect(await demander('https://site-fictif.test/', 'Bash')).toMatchObject({ behavior: 'deny' });
  });
});

describe('Domaines du site et adresses', () => {
  it('prend le domaine de la fiche, puis ceux des adresses pro, jamais une messagerie publique', () => {
    expect(
      domainesSite(
        [{ domaine: 'https://www.exemple-fictif.test/accueil' }, { domaine: null }],
        ['jeanne@exemple-fictif.test', 'paul@gmail.com', 'luc@autre-fictif.test', null],
      ),
    ).toEqual(['exemple-fictif.test', 'autre-fictif.test']);
    expect(domainesSite([], ['x@orange.fr'])).toEqual([]);
  });

  it('une page est du site si l’hôte est le domaine ou un sous-domaine', () => {
    const d = ['exemple-fictif.test'];
    expect(urlDuSite('https://exemple-fictif.test/a', d)).toBe(true);
    expect(urlDuSite('https://www.exemple-fictif.test/a', d)).toBe(true);
    expect(urlDuSite('https://pasexemple-fictif.test/', d)).toBe(false);
    expect(urlDuSite('non valide', d)).toBe(false);
    expect(urlDuSite(undefined, d)).toBe(false);
    expect(urlDuSite('https://exemple-fictif.test/', [])).toBe(false);
  });
});

describe('Résumé d’un Test de VMA', () => {
  it('donne le verdict, les revenus et l’ambition déclarés', () => {
    const texte = resumeTestVma({
      type: 'essai',
      statut: 'utilisee',
      recueLe: new Date('2026-11-27T18:00:00Z'),
      reponses: { ambition: { caActuel: 60000, caVise: 100000, partEngageeVisee: 0.8 } },
      ecran: {
        caMensuel: { total: 9000, engage: 2000, ponctuel: 1000, regulier: 6000 },
        synthese: { verdict: { titre: 'Verdict fictif', points: ['A'], remarques: ['B'] } },
      },
    });
    expect(texte).toContain('Verdict fictif');
    expect(texte).toContain('total 9000');
    expect(texte).toContain('actuel 60000');
    expect(texte).toContain('- A');
    expect(texte).toContain('- B');
  });

  it('tient debout sans résultat lisible', () => {
    expect(
      resumeTestVma({
        type: 'essai',
        statut: 'envoyee',
        recueLe: null,
        reponses: null,
        ecran: null,
      }),
    ).toContain('envoyee');
  });
});
