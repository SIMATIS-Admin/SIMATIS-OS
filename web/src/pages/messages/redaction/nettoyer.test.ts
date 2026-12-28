// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { estVide, nettoyer } from './nettoyer.js';

describe('Texte collé', () => {
  it('garde la mise en forme simple et rien d’autre', () => {
    expect(
      nettoyer(
        '<style>p{color:red}</style><p class="MsoNormal" style="color:red">Bon<b>jour</b> <a href="https://exemple.example" onclick="x()">ici</a><img src="https://pub.example/x.png"></p>',
      ),
    ).toBe('<p>Bon<b>jour</b> <a href="https://exemple.example">ici</a></p>');
  });
  it('retire les scripts et les liens qui s’exécutent', () => {
    expect(nettoyer('<script>x()</script><a href="javascript:x()">ici</a>')).toBe('<a>ici</a>');
  });
  it.each([
    ['', true],
    ['<div><br></div>', true],
    ['<p>&nbsp; </p>', true],
    ['<div>Bonjour</div>', false],
  ])('« %s » est vide : %s', (html, attendu) => expect(estVide(html)).toBe(attendu));
});
