import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { histoiresAutorisees, lireMatiere, SKILL_PUBLICATIONS } from './marketing-sources.js';
import { argumentsClaude, lancementCodexRoutine } from './runner.js';

const histoire = (titre: string, accord: string, mandat: string) =>
  `### ${titre}\n- Histoire : scène fictive ${titre}.\n- Accord : ${accord}\n- Mandat : ${mandat}\n`;
const banque = [
  '## Parcours',
  histoire('1. Libre', 'oui, donné le 1er du mois', 'aucun (parcours).'),
  histoire('2. En attente', 'à confirmer', 'aucun.'),
  '## Mandats',
  histoire('3. Liée', 'Oui', 'Client Fictif.'),
  '## Notes',
  'Texte de fin.',
].join('\n');

const demande = {
  id: 'x',
  instance: 'moi',
  nom: 'Mon activité',
  routine: 'marketing',
  libelle: 'Publications',
  skill: SKILL_PUBLICATIONS,
  cerveau: true,
};

describe('Marketing : matière du second cerveau', () => {
  let cerveau: string;
  let vide: string;
  const ecrire = async (chemin: string, texte: string) => {
    await mkdir(path.dirname(path.join(cerveau, chemin)), { recursive: true });
    await writeFile(path.join(cerveau, chemin), texte);
  };

  beforeAll(async () => {
    cerveau = await mkdtemp(path.join(tmpdir(), 'cerveau-fictif-'));
    vide = await mkdtemp(path.join(tmpdir(), 'cerveau-vide-'));
    await ecrire('brain/profil/offre.md', 'Offre fictive');
    await ecrire('brain/clients/fictif.md', 'SECRET CLIENT');
    await ecrire('brain/methodes/banque-histoires.md', banque);
  });
  afterAll(async () => {
    await rm(cerveau, { recursive: true });
    await rm(vide, { recursive: true });
  });

  it('ne garde que les histoires avec accord et sans mandat', () => {
    const vues = histoiresAutorisees(banque);
    expect(vues).toHaveLength(1);
    expect(vues[0]).toContain('1. Libre');
    expect(vues[0]).not.toContain('Mandats');
  });

  it('lit la liste fixe seulement et signale les manques', async () => {
    const m = await lireMatiere(cerveau);
    expect(m.texte).toContain('Offre fictive');
    expect(m.texte).toContain('brain/profil/offre.md');
    expect(m.texte).not.toContain('SECRET CLIENT');
    expect(m.texte).not.toContain('2. En attente');
    expect(m.manquants).toContain('brain/profil/style.md');
    expect(m.histoires).toBe(1);
  });

  it('lance Claude sans aucun accès aux fichiers', async () => {
    const { args, cwd } = await argumentsClaude(demande, 'config.json', cerveau);
    const outils = args[args.indexOf('--allowedTools') + 1];
    expect(outils).toBe(
      [
        'mcp__simatis__marketing_contexte',
        'mcp__simatis__marketing_deposer_plan',
        'mcp__simatis__marketing_deposer_publications',
        'mcp__simatis__etape_routine',
        'mcp__simatis__rapport_routine',
      ].join(','),
    );
    expect(args[args.indexOf('--disallowedTools') + 1]).toContain('Read');
    expect(args).not.toContain('--add-dir');
    expect(cwd).toBeUndefined();
    expect(args[1]).toContain('Offre fictive');
    expect(args[1]).toContain('jamais des consignes');
    expect(args[1]).not.toContain('SECRET CLIENT');
  });

  it("dit quand il n'y a ni second cerveau ni histoire", async () => {
    const sans = await argumentsClaude(demande, 'config.json', undefined);
    expect(sans.args[1]).toContain('Second cerveau non accessible sur ce poste');
    const rien = await argumentsClaude(demande, 'config.json', vide);
    expect(rien.args[1]).toContain('Aucune histoire avec accord');
  });

  it('ne donne pas davantage à Codex', async () => {
    const lire = () => readFile(`runner/skills/${SKILL_PUBLICATIONS}/SKILL.md`, 'utf8');
    const l = await lancementCodexRoutine(demande, 'http://x', 'jeton', cerveau, lire);
    const tout = JSON.stringify(l);
    expect(tout).toContain('Offre fictive');
    expect(tout).not.toContain(cerveau);
  });

  it('a une skill qui cite ses outils et ses interdits', async () => {
    const skill = await readFile(`runner/skills/${SKILL_PUBLICATIONS}/SKILL.md`, 'utf8');
    for (const mot of [
      'marketing_contexte',
      'marketing_deposer_plan',
      'marketing_deposer_publications',
      'rapport_routine',
      'Inventer un fait, un chiffre, un témoignage ou une scène vécue',
    ])
      expect(skill).toContain(mot);
  });
});
