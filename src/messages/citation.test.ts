import { describe, expect, it } from 'vitest';
import { citationDe } from './citation.js';

const mail = {
  de: { nom: 'Paul <Fictif>', adresse: 'paul@acme.example' },
  a: [{ nom: 'Moi', adresse: 'moi@exemple.example' }],
  cc: [],
  objet: 'Étude du site',
  recuLe: new Date(Date.UTC(2026, 11, 28, 8, 5)),
  texte: 'Bonjour,\n\n1 < 2 & fin',
  html: null as string | null,
};

describe('Texte cité', () => {
  it('cite un mail en texte, heure de Paris, sans rien laisser s’exécuter', () => {
    const c = citationDe('repondre', mail);
    expect(c).toContain('Le lundi 28 décembre 2026 à 09:05, Paul &lt;Fictif&gt; ');
    expect(c).toContain('&lt;paul@acme.example&gt; a écrit :');
    expect(c).toContain('Bonjour,<br><br>1 &lt; 2 &amp; fin');
    expect(c).toMatch(/^<div class="gmail_quote">.*<blockquote[^>]*>.*<\/blockquote><\/div>$/s);
  });

  it('garde la mise en forme d’un mail, sans script ni habillage de page', () => {
    const c = citationDe('tous', {
      ...mail,
      html: '<html><head><title>T</title><style>p{color:red}</style></head><body onload="x()"><p>Bonjour <b>Marc</b></p><script>x()</script><img src="cid:logo"></body></html>',
    });
    expect(c).toContain('<p>Bonjour <b>Marc</b></p>');
    expect(c).toContain('src="cid:logo"');
    expect(c).not.toMatch(/<script|<style|onload|<html|<body|<title|x\(\)/i);
  });

  it('transfère avec l’en-tête du mail d’origine', () => {
    const c = citationDe('transferer', {
      ...mail,
      cc: [{ nom: null, adresse: 'lea@acme.example' }],
    });
    for (const ligne of [
      'Message transféré',
      'De : Paul &lt;Fictif&gt; &lt;paul@acme.example&gt;',
      'Date : lundi 28 décembre 2026 à 09:05',
      'Objet : Étude du site',
      'À : Moi &lt;moi@exemple.example&gt;',
      'Copie : lea@acme.example',
    ])
      expect(c).toContain(ligne);
    expect(c).not.toContain('<blockquote');
  });
});
