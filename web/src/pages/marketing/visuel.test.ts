import { describe, expect, it } from 'vitest';
import { composer, visuelAffiche, type Op } from './visuel.js';

const textes = (ops: Op[]) => ops.flatMap((o) => (o.genre === 'texte' ? [o] : []));
const lu = (ops: Op[]) =>
  textes(ops)
    .map((o) => o.texte)
    .join(' ');
const options = { marque: 'Démo' };

describe('Marketing : dessin des images', () => {
  it('sans image proposée, affiche la première ligne en phrase forte', () => {
    expect(visuelAffiche({ visuel: null, texte: '\nCarnet plein ?\nLa suite' })).toEqual({
      format: 'phrase',
      titre: 'Carnet plein ?',
    });
    const v = { format: 'chiffre' as const, titre: '3' };
    expect(visuelAffiche({ visuel: v, texte: 'x' })).toBe(v);
  });

  it('dessine la marque, le titre et le sous-titre', () => {
    const { pages, deborde } = composer(
      { format: 'phrase', titre: 'Carnet plein', sousTitre: 'Signature' },
      options,
    );
    expect(pages).toHaveLength(1);
    expect(lu(pages[0]!)).toBe('DÉMO Carnet plein Signature');
    expect(deborde).toBe(false);
  });

  it('écrit le chiffre en très grand', () => {
    const { pages } = composer(
      { format: 'chiffre', titre: '3', sousTitre: 'questions à poser' },
      options,
    );
    const grand = textes(pages[0]!).find((o) => o.texte === '3')!;
    expect(grand.taille).toBeGreaterThan(250);
    expect(lu(pages[0]!)).toContain('questions à poser');
  });

  it('numérote les pages du carrousel après la couverture', () => {
    const { pages } = composer(
      { format: 'carrousel', titre: 'Cinq signes', pages: ['Premier', 'Second'] },
      options,
    );
    expect(pages.map((p) => lu(p))).toEqual([
      expect.stringContaining('1 / 3'),
      expect.stringContaining('2 / 3'),
      expect.stringContaining('3 / 3'),
    ]);
    expect(lu(pages[2]!)).toContain('Second');
  });

  it('pose la photo en fond, ou invite à l’ajouter', () => {
    const v = { format: 'photo' as const, titre: 'Après le salon' };
    const avec = composer(v, { ...options, photo: '/photo' }).pages[0]!;
    expect(avec.find((o) => o.genre === 'image')).toMatchObject({ href: '/photo', l: 1080 });
    const sans = composer(v, options).pages[0]!;
    expect(sans.some((o) => o.genre === 'image')).toBe(false);
    expect(lu(sans)).toContain('Ajoutez votre photo');
  });

  it('coupe en lignes et réduit un long titre sans rien perdre', () => {
    const titre = Array.from({ length: 24 }, (_, i) => `mot${i}`).join(' ');
    const { pages, deborde } = composer({ format: 'phrase', titre }, options);
    const lignes = textes(pages[0]!).filter((o) => o.texte.startsWith('mot'));
    expect(lignes.length).toBeGreaterThan(2);
    expect(lignes.map((o) => o.texte).join(' ')).toBe(titre);
    expect(deborde).toBe(false);
  });

  it('signale un texte qui ne tient pas, en le dessinant en entier', () => {
    const titre = 'x'.repeat(200);
    const enorme = composer({ format: 'phrase', titre }, options);
    expect(enorme.deborde).toBe(true);
    expect(
      textes(enorme.pages[0]!)
        .map((o) => o.texte)
        .join(''),
    ).toContain(titre);
    expect(textes(enorme.pages[0]!).every((o) => o.x >= 0 && o.y <= 1080 * 3)).toBe(true);
  });
});
