import { describe, expect, it } from 'vitest';
import { cleImap, piecesDeLOriginal } from './original.js';

const mail = (...lignes: string[]) => Buffer.from(lignes.join('\r\n'), 'latin1');
const lire = (brut: Buffer, ...cles: string[]) =>
  Object.fromEntries([...piecesDeLOriginal(brut, cles)].map(([c, b]) => [c, b.toString('utf8')]));

const DEUX_ETAGES = mail(
  'From: a@acme.example',
  'Content-Type: multipart/mixed;',
  '\tboundary="=_dehors(1)"',
  '',
  'Pour les vieux lecteurs.',
  '--=_dehors(1)',
  'Content-Type: multipart/related; boundary=dedans',
  '',
  '--dedans',
  'Content-Type: text/html; charset=utf-8',
  'Content-Transfer-Encoding: quoted-printable',
  '',
  '<p>=C3=89tude =',
  'jointe</p>',
  '--dedans',
  'Content-Type: image/png',
  'content-transfer-encoding: BASE64',
  '',
  Buffer.from('une image').toString('base64'),
  '--dedans--',
  '--=_dehors(1)  ',
  'Content-Type: message/rfc822',
  '',
  'Subject: mail transmis',
  '',
  'Son texte',
  '--=_dehors(1)--',
  'reste',
);

describe('Pièces tirées de l’original', () => {
  it('chaque partie à son numéro, décodée', () => {
    expect(lire(DEUX_ETAGES, '1.1', '1.2', '2')).toEqual({
      '1.1': '<p>Étude jointe</p>',
      '1.2': 'une image',
      '2': 'Subject: mail transmis\r\n\r\nSon texte',
    });
  });

  it('un mail d’une seule partie est la partie 1', () => {
    const seul = mail(
      'Content-Type: application/pdf',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from('un plan').toString('base64'),
    );
    expect(lire(seul, '1', '2')).toEqual({ '1': 'un plan' });
  });

  it('une partie qui n’y est pas manque, un mail coupé ou vide ne casse rien', () => {
    expect(lire(DEUX_ETAGES, '3', '1.9', '1.1.1', 'x')).toEqual({});
    const coupe = DEUX_ETAGES.subarray(0, DEUX_ETAGES.indexOf('--dedans--') - 4);
    expect(lire(coupe, '1.1')).toEqual({ '1.1': '<p>Étude jointe</p>' });
    expect(lire(Buffer.alloc(0), '1')).toEqual({ '1': '' });
    expect(lire(mail('Content-Type: multipart/mixed', '', 'sans limite'), '1')).toEqual({});
  });

  it('traduit les numéros de Gmail', () => {
    expect(['', '0', '1', '0.1', '9.0.2'].map(cleImap)).toEqual(['1', '1', '2', '1.2', '10.1.3']);
  });
});
