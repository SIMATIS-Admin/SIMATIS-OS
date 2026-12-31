import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { runCommand } from '../admin/cli.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { texteDuDocx } from './docx-texte.js';
import { rapportsFinauxPour } from './finaux.js';
import { contenuRapportFictif } from './fixtures/rapport-fictif.js';
import { genererRapportWord } from './rapport-word.js';
import { diagnosticProjets, diagnosticRapportFichiers, type LienRapport } from './schema.js';
import { createProjet, listProjets, rapportDe } from './service.js';

const doc = (n: number) => `https://docs.google.com/document/d/doc-${n}/edit`;
const word = (entreprise: string) =>
  Buffer.from(genererRapportWord({ ...contenuRapportFictif, entreprise }));

describe('Reprise des rapports restés sur Google Docs', () => {
  let t: TestApp;
  let simatis: Instance;
  let dossier: string;
  let lignes: string[];
  let numero = 0;

  beforeAll(async () => {
    t = await setupTestApp();
  });
  afterAll(async () => {
    await t.drop();
  });
  // Une instance et un dossier d'export par test : la reprise porte sur toute l'instance.
  beforeEach(async () => {
    numero += 1;
    simatis = await createInstance(t.owner.db, {
      slug: `simatis-reprise-${numero}`,
      nom: 'SIMATIS',
      type: 'propre',
    });
    dossier = await mkdtemp(path.join(tmpdir(), 'simatis-reprise-'));
    return () => rm(dossier, { recursive: true, force: true });
  });

  const lancer = (...options: string[]) => {
    lignes = [];
    return runCommand(
      ['diagnostic:reprendre-rapports', '--slug', simatis.slug, '--dossier', dossier, ...options],
      { db: t.owner.db, out: (l) => lignes.push(l) },
    );
  };
  const exporter = async (client: string, nom: string, contenu: Buffer) => {
    await mkdir(path.join(dossier, client), { recursive: true });
    await writeFile(path.join(dossier, client, nom), contenu);
  };
  const projetGoogle = async (nom: string, liens: LienRapport[], rapportNom: string) => {
    const p = await createProjet(t.app.db, simatis, { nom, activite: 'services' });
    await t.owner.db
      .update(diagnosticProjets)
      .set({
        rapport: word('Copie de l OS').toString('base64'),
        rapportNom,
        rapportLien: liens[0]!.lien!,
        rapportLiens: liens,
        rapportLienStatut: 'pret',
      })
      .where(eq(diagnosticProjets.id, p.id));
    return p.id;
  };
  const relire = async (id: string) =>
    (await listProjets(t.app.db, simatis)).find((p) => p.id === id)!;
  const fichiersEnBase = () =>
    t.owner.db
      .select({ id: diagnosticRapportFichiers.id })
      .from(diagnosticRapportFichiers)
      .where(eq(diagnosticRapportFichiers.instanceId, simatis.id));

  it('essai à blanc par défaut : dit ce qui serait repris et n écrit rien', async () => {
    const id = await projetGoogle(
      'ATELIER FICTIF NORD',
      [{ lien: doc(2), le: '2026-10-29T10:00:00.000Z', version: 2, finale: true }],
      'copie - v2.docx',
    );
    await exporter('Nord', 'Rapport - Atelier Fictif Nörd - v2.docx', word('Export'));
    expect(await lancer()).toBe(0);
    expect(lignes.join('\n')).toMatch(/ATELIER FICTIF NORD.*version 2.*Nörd - v2\.docx/);
    expect(lignes.at(-1)).toMatch(/Simulation/);
    expect(await fichiersEnBase()).toHaveLength(0);
    expect((await relire(id)).rapportLien).toBe(doc(2));
  });

  it('reprend chaque version, garde la finale, et l export devient le rapport affiché', async () => {
    const id = await projetGoogle(
      'Atelier Fictif Sud',
      [
        { lien: doc(3), le: '2026-10-29T10:00:00.000Z', version: 3, finale: true },
        { lien: doc(2), le: '2026-10-28T14:23:00.000Z', version: 2 },
        { lien: doc(1), le: '2026-10-28T14:21:00.000Z', version: 2 },
        { lien: 'https://claude.ai/artifact/AncienFictif', le: '2026-10-22T08:00:00.000Z' },
      ],
      'copie - v3.docx',
    );
    const nom = (suite: string) => `Rapport - Atelier Fictif Sud - ${suite}.docx`;
    await exporter('Sud', nom('v3'), word('Retouché dans Google'));
    await exporter('Sud', nom('v2'), word('Deuxième'));
    await exporter('Sud', nom('v2 (autre exemplaire)'), word('Premier'));
    expect(await lancer('--appliquer')).toBe(0);

    const p = await relire(id);
    // Le lien Google reste en mémoire dans la version reprise, l'ancien Word de l'OS est gardé à côté.
    expect(p.rapportLiens.map((l) => [l.version, l.nom, l.origine, l.lien, l.finale])).toEqual([
      [3, nom('v3'), 'google', doc(3), true],
      [3, 'copie - v3.docx', 'pilote', undefined, undefined],
      [2, nom('v2'), 'google', doc(2), undefined],
      [2, nom('v2 (autre exemplaire)'), 'google', doc(1), undefined],
      [undefined, undefined, undefined, 'https://claude.ai/artifact/AncienFictif', undefined],
    ]);
    expect(p.rapportNom).toBe(nom('v3'));
    expect(p.rapportLien).toBeNull();
    const texte = async (fichier?: string) =>
      texteDuDocx((await rapportDe(t.app.db, simatis, id, { fichier })).contenu);
    expect(await texte()).toContain('Retouché dans Google');
    expect(await texte(p.rapportLiens[1]!.fichier)).toContain('Copie de l OS');
    expect(await texte(p.rapportLiens[3]!.fichier)).toContain('Premier');

    // Le final repris sert de modèle à un autre projet, sans Google.
    const autre = await createProjet(t.app.db, simatis, { nom: 'Autre', activite: 'x' });
    const [final] = await rapportsFinauxPour(t.app.db, simatis, autre.id);
    expect(final!.texte).toContain('Retouché dans Google');

    // Relancée, la commande ne reprend rien deux fois.
    const avant = (await fichiersEnBase()).length;
    expect(await lancer('--appliquer')).toBe(0);
    expect(lignes.join('\n')).toContain('Aucun rapport à reprendre');
    expect(await fichiersEnBase()).toHaveLength(avant);
  });

  it('un rapport déposé depuis reste le rapport affiché', async () => {
    const id = await projetGoogle(
      'Atelier Fictif Est',
      [{ lien: doc(1), le: '2026-10-29T10:00:00.000Z', version: 1 }],
      'recent - v2.docx',
    );
    await t.owner.db
      .update(diagnosticProjets)
      .set({ rapportLien: null })
      .where(eq(diagnosticProjets.id, id));
    await exporter('Est', 'Rapport - Atelier Fictif Est - v1.docx', word('Ancien'));
    expect(await lancer('--appliquer')).toBe(0);
    const p = await relire(id);
    expect(p.rapportNom).toBe('recent - v2.docx');
    expect(p.rapportLiens.map((l) => l.origine)).toEqual(['google']);
  });

  it('un Word de l OS plus récent que le Google Doc reste affiché, et entre dans la liste', async () => {
    // Importé quand l'envoi vers Drive échouait : le lien est resté sur le Google Doc précédent.
    const id = await projetGoogle(
      'Atelier Fictif Ouest',
      [{ lien: doc(1), le: '2026-10-29T10:00:00.000Z', version: 3, finale: true }],
      'recent - v4.docx',
    );
    await exporter('Ouest', 'Rapport - Atelier Fictif Ouest - v3.docx', word('Ancien'));
    expect(await lancer('--appliquer')).toBe(0);
    expect(lignes.join('\n')).not.toContain('rapport affiché');
    const p = await relire(id);
    expect(p.rapportNom).toBe('recent - v4.docx');
    expect(p.rapportLien).toBeNull();
    expect(p.rapportLiens.map((l) => [l.version, l.origine, l.finale])).toEqual([
      [4, 'pilote', undefined],
      [3, 'google', true],
    ]);
  });

  it('ne donne pas à un projet le Word d un autre qui n a rien à reprendre', async () => {
    const id = await projetGoogle(
      'Groupe Fictif',
      [{ lien: doc(1), le: '2026-10-29T10:00:00.000Z', version: 1 }],
      'a - v1.docx',
    );
    await createProjet(t.app.db, simatis, { nom: 'Groupe Fictif Ouest', activite: 'services' });
    await exporter('x', 'Rapport - Groupe Fictif Ouest - v1.docx', word('Un autre client'));
    expect(await lancer('--appliquer')).toBe(1);
    expect(lignes.join('\n')).toMatch(/Groupe Fictif.*plusieurs projets/);
    expect((await relire(id)).rapportLiens[0]!.fichier).toBeUndefined();
  });

  it('deux Google Docs du même numéro : date affichée, et seuls des noms explicites les départagent', async () => {
    const liens = [
      { lien: doc(2), le: '2026-10-28T14:23:00.000Z', version: 2 },
      { lien: doc(1), le: '2026-10-27T14:21:00.000Z', version: 2 },
    ];
    await projetGoogle('Jumeau Fictif', liens, 'a - v2.docx');
    await exporter('x', 'Jumeau Fictif - v2.docx', word('Un'));
    // Le « (1) » du navigateur dit l'ordre des téléchargements, pas lequel est le plus récent.
    await exporter('x', 'Jumeau Fictif - v2 (1).docx', word('Deux'));
    expect(await lancer()).toBe(1);
    expect(lignes.join('\n')).toMatch(/Jumeau Fictif.*autre exemplaire/);
    await rm(path.join(dossier, 'x', 'Jumeau Fictif - v2 (1).docx'));
    await exporter('y', 'Jumeau Fictif - v2.docx', word('Deux'));
    expect(await lancer()).toBe(1);
    await rm(path.join(dossier, 'y'), { recursive: true });
    await exporter('x', 'Jumeau Fictif - v2 (autre exemplaire).docx', word('Deux'));
    expect(await lancer()).toBe(0);
    expect(lignes.join('\n')).toMatch(/28\/10\/2026.*- v2\.docx/);
    expect(lignes.join('\n')).toMatch(/27\/10\/2026.*autre exemplaire/);
  });

  it('ne devine pas : absent, en trop, illisible ou partagé entre deux projets reste sur Google', async () => {
    const lien = (n: number, version: number): LienRapport => ({
      lien: doc(n),
      le: `2026-10-2${n}T10:00:00.000Z`,
      version,
    });
    const absent = await projetGoogle('Absent Fictif', [lien(1, 1)], 'a - v1.docx');
    const enTrop = await projetGoogle('Double Fictif', [lien(2, 1)], 'b - v1.docx');
    const abime = await projetGoogle('Abime Fictif', [lien(3, 1)], 'c - v1.docx');
    const court = await projetGoogle('Groupe Fictif', [lien(4, 1)], 'd - v1.docx');
    const long = await projetGoogle('Groupe Fictif Ouest', [lien(5, 1)], 'e - v1.docx');
    await exporter('x', 'Double Fictif - v1.docx', word('Un'));
    await exporter('x', 'Double Fictif - v1 (autre exemplaire).docx', word('Deux'));
    await exporter('x', 'Abime Fictif - v1.docx', Buffer.from('PK abîmé'));
    await exporter('x', 'Groupe Fictif Ouest - v1.docx', word('Trois'));
    expect(await lancer('--appliquer')).toBe(1);
    const sortie = lignes.join('\n');
    expect(sortie).toMatch(/Absent Fictif.*aucun Word/);
    expect(sortie).toMatch(/Double Fictif.*2 Word pour 1/);
    expect(sortie).toMatch(/Abime Fictif.*illisible/);
    expect(sortie).toMatch(/Groupe Fictif Ouest.*plusieurs projets/);
    for (const id of [absent, enTrop, abime, court, long])
      expect((await relire(id)).rapportLiens[0]!.fichier).toBeUndefined();
    expect(await fichiersEnBase()).toHaveLength(0);
  });

  it('refuse un dossier introuvable', async () => {
    await rm(dossier, { recursive: true });
    expect(await lancer()).toBe(1);
  });
});
