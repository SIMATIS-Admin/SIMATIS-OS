import { describe, expect, it } from 'vitest';
import { sansDanger } from './sans-danger.js';

describe('sansDanger', () => {
  it.each([
    ['un script imbriqué', '<scr<script></script>ipt>x()</script>'],
    ['un script sans fin', '<p>ok</p><script>x()'],
    ['une barre à la place de l’espace', '<svg/onload=x()>'],
    ['un geste sur une image', '<img src=x onerror=x()>'],
    ['un lien sans guillemets', '<a href=javascript:x()>lien</a>'],
    ['un lien en entités', '<a href="&#106;avascript:x()">lien</a>'],
    ['un lien coupé', '<a href="java\nscript:x()">lien</a>'],
    ['un lien de données', '<a href="data:text/html,<script>x()</script>">lien</a>'],
    ['une page détournée', '<base href="https://piege.example/"><meta http-equiv="refresh">'],
    ['un cadre', '<iframe srcdoc="<script>x()</script>"></iframe>'],
    ['un formulaire', '<form action="https://piege.example/"><input name="code"></form>'],
    ['un guillemet jamais refermé', '<a title="<img src=x onerror=x()>'],
    ['un commentaire mal fermé', '<!--><img src=x onerror=x()>-->'],
    ['un titre qui se referme', '<title><img title="</title><img src=x onerror=x()>"></title>'],
  ])('retire %s', (_nom, html) => {
    const propre = sansDanger(html);
    // Ce qui reste est du texte, ou une balise connue avec ses attributs entre guillemets.
    const balises = propre.match(/<[^>]*>/g) ?? [];
    for (const b of balises) expect(b).toMatch(/^<\/?[a-z][a-z0-9]*( [a-z]+="[^"<>]*")*>$/);
    expect(balises.join('')).not.toMatch(/script|javascript|data:| on|srcdoc|base|meta|form|svg/i);
    expect(propre.replace(/<[^>]*>/g, '')).not.toContain('<');
  });

  it('garde le texte qui ressemble à du code', () => {
    const texte = '<p>Voir l’onglet = Tarifs, une option = 3 &amp; 1 &lt; 2</p>';
    expect(sansDanger(texte)).toBe(texte);
    expect(sansDanger('a < b et c > d')).toBe('a &lt; b et c &gt; d');
  });

  it('garde la mise en forme d’un mail', () => {
    const mail =
      '<table width="600" cellpadding="0" bgcolor="#ffffff"><tr><td align="center" style="color:red;padding:4px"><a href="https://exemple.example/?a=1&amp;b=2" target="_blank"><img src="cid:logo@x" width="80" alt="Logo"></a><br><font color="#333333">Texte</font></td></tr></table>';
    expect(sansDanger(mail)).toBe(mail);
  });

  it('retire d’un style ce qui charge ou déborde', () => {
    expect(
      sansDanger(
        '<p style="color:red;background:url(https://piege.example/x);position:fixed;width:expression(x());margin:0">a</p>',
      ),
    ).toBe('<p style="color:red;margin:0">a</p>');
    expect(sansDanger('<p style="background:u\\72l(//x)">a</p>')).toBe('<p>a</p>');
    expect(sansDanger('<p style="font-family:&quot;Segoe UI&quot;,Arial">a</p>')).toBe(
      '<p style="font-family:&quot;Segoe UI&quot;,Arial">a</p>',
    );
  });

  it('referme ce qui reste ouvert, et ignore ce qui n’a pas été ouvert', () => {
    expect(sansDanger('</div></blockquote><p>a<b>b')).toBe('<p>a<b>b</b></p>');
    expect(sansDanger('<p>un<p>deux<ul><li>a<li>b</ul>')).toBe(
      '<p>un</p><p>deux</p><ul><li>a</li><li>b</li></ul>',
    );
    expect(sansDanger('<table><tr><td>a<td>b<tr><td>c</table>')).toBe(
      '<table><tr><td>a</td><td>b</td></tr><tr><td>c</td></tr></table>',
    );
    // Un tableau dans une cellule ne referme pas la cellule qui le porte.
    const dedans = '<table><tr><td><table><tr><td>a</td></tr></table></td></tr></table>';
    expect(sansDanger(dedans)).toBe(dedans);
  });

  it('laisse l’habillage de la page, pas son contenu', () => {
    expect(
      sansDanger(
        '<!DOCTYPE html><html><head><title>T</title><style>p{color:red}</style></head><body onload="x()"><!--[if mso]><p>mso</p><![endif]--><o:p>Bonjour</o:p></body></html>',
      ),
    ).toBe('Bonjour');
  });

  it.each([
    ['des balises jamais fermées', '<'],
    ['des scripts ouverts', '<script '],
    ['des formulaires ouverts', '<form>'],
    ['des commentaires ouverts', '<!--'],
    ['des blancs', '<a          '],
    ['des guillemets', '<a b="'],
    ['des balises de fin', '<div></b>'],
    ['des gestes', ' onx='],
    ['des dessins ouverts', '<svg>'],
  ])('reste rapide avec %s', (_nom, morceau) => {
    const debut = performance.now();
    sansDanger(morceau.repeat(Math.ceil(1_000_000 / morceau.length)));
    expect(performance.now() - debut).toBeLessThan(2_000);
  });
});
