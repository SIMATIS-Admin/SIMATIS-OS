import { describe, expect, it } from 'vitest';
import { signatureHtml } from '../prospection/signatures.js';
import { composer, enveloppe, texteDuMail, type AComposer } from './composer.js';

const PNG = Buffer.from('iVBORw0KGgo=', 'base64');
const paul = { nom: 'Paul Fictif', adresse: 'paul@acme.example' };
const mail = (plus: Partial<AComposer> = {}): AComposer => ({
  de: { nom: 'Marc Fictif', adresse: 'moi@exemple.example' },
  a: [paul],
  cc: [],
  cci: [],
  objet: 'Étude du site',
  corps: '<p>Bonjour Paul,</p><p>Voici l’étude.<br>À jeudi</p>',
  citation: '',
  messageId: '<abc@exemple.example>',
  enReponseA: null,
  references: [],
  date: new Date(Date.UTC(2026, 11, 28, 9)),
  signature: null,
  images: [],
  pieces: [],
  ...plus,
});
// Les en-têtes, lignes repliées rejointes.
const enTetes = (brut: string) => {
  const [tete = ''] = brut.split('\r\n\r\n');
  return tete.replace(/\r\n[ \t]+/g, ' ').split('\r\n');
};
const brut = async (plus?: Partial<AComposer>) => (await composer(mail(plus))).toString('utf8');
const decode = (texte: string) =>
  Buffer.from(
    texte
      .replace(/=\r\n/g, '')
      .replace(/=([\dA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))),
    'latin1',
  )
    .toString('utf8')
    .replace(/\r\n/g, '\n');

// L'emboîtement du mail, tel qu'une messagerie le lit : une partie par ligne, décalée sous la sienne.
const parties = (texte: string, retrait = ''): string[] => {
  const coupe = texte.indexOf('\r\n\r\n');
  const tete = texte.slice(0, coupe).replace(/\r\n[ \t]+/g, ' ');
  const type = /^Content-Type: ([^;\r]+)/im.exec(tete)?.[1] ?? '';
  const limite = /boundary="?([^";\r]+)/i.exec(tete)?.[1];
  const dedans = limite
    ? texte.slice(coupe).split(`--${limite}--`)[0]!.split(`--${limite}\r\n`).slice(1)
    : [];
  return [retrait + type, ...dedans.flatMap((p) => parties(p, `${retrait}  `))];
};

describe('Texte d’un mail', () => {
  it.each([
    ['<p>Bonjour,</p><p>À jeudi.<br>Marc</p>', 'Bonjour,\n\nÀ jeudi.\nMarc'],
    ['<ul><li>Un</li><li>Deux</li></ul><div>Trois</div>quatre', 'Un\nDeux\nTrois\nquatre'],
    ['<style>p { color: red }</style>Prix&nbsp;: 3 &lt; 5 &amp; <b>2</b>', 'Prix : 3 < 5 & 2'],
  ])('garde les lignes de %s', (html, texte) => {
    expect(texteDuMail(html)).toBe(texte);
  });

  it.each([['<'], ['<style'], ['<style>'], ['<script>'], ['<p '], ['\n'], [' ']])(
    'lit sans s’éterniser un mail fabriqué avec %j',
    (motif) => {
      const debut = performance.now();
      texteDuMail(motif.repeat(Math.ceil(200_000 / motif.length)));
      expect(performance.now() - debut).toBeLessThan(500);
    },
  );
});

describe('Composition d’un mail', () => {
  const invitation = (methode: string) => ({
    nom: 'invitation.ics',
    type: `text/calendar; charset=utf-8; method=${methode}`,
    contenu: Buffer.from(`BEGIN:VCALENDAR\r\nMETHOD:${methode}\r\nEND:VCALENDAR\r\n`),
  });
  const plan = { nom: 'plan.pdf', type: 'application/pdf', contenu: PNG };
  const signature = { typeMime: 'image/png', contenu: PNG, largeur: 420, lien: null, alt: 'S' };

  it('une invitation se lit comme telle dans toutes les messageries', async () => {
    const texte = await brut({ pieces: [{ ...invitation('CANCEL'), nom: 'réponse.ics' }] });
    expect(parties(texte)).toEqual([
      'multipart/alternative',
      '  text/plain',
      '  text/html',
      '  text/calendar',
    ]);
    const [, agenda = ''] = texte.replace(/\r\n[ \t]+/g, ' ').split('Content-Type: text/calendar');
    expect(agenda).toMatch(/^[^\r]*method=CANCEL[^\r]*name\*0\*=utf-8''r%C3%A9ponse\.ics/);
    expect(agenda).not.toContain('Content-Disposition');
  });

  it('une invitation signée garde sa page à côté de l’agenda, sinon Mail d’Apple reste vide', async () => {
    const images = [{ cid: 'logo@x', type: 'image/png', contenu: PNG }];
    const texte = await brut({ signature, images, pieces: [invitation('REQUEST')] });
    expect(parties(texte)).toEqual([
      'multipart/related',
      '  multipart/alternative',
      '    text/plain',
      '    text/html',
      '    text/calendar',
      '  image/png',
      '  image/png',
    ]);
    const tete = enTetes(texte);
    expect(tete).toContain('Subject: =?UTF-8?Q?=C3=89tude_du_site?=');
    expect(tete.join('\n')).toMatch(/multipart\/related; type="?multipart\/alternative"?/);
    expect(decode(texte)).toContain('src="cid:signature-abc@exemple.example"');
  });

  it('les autres pièces d’une invitation signée restent jointes', async () => {
    expect(parties(await brut({ signature, pieces: [invitation('REQUEST'), plan] }))).toEqual([
      'multipart/mixed',
      '  multipart/related',
      '    multipart/alternative',
      '      text/plain',
      '      text/html',
      '      text/calendar',
      '    image/png',
      '  application/pdf',
    ]);
  });

  it('un fichier d’agenda ajouté à la main reste une pièce jointe, sous son nom', async () => {
    const texte = await brut({
      pieces: [{ nom: 'vacances.ics', type: 'text/calendar', contenu: PNG }],
    });
    expect(parties(texte)[0]).toBe('multipart/mixed');
    expect(texte).toContain('filename=vacances.ics');
  });

  it('porte ses en-têtes, une version texte et une version HTML', async () => {
    const m = await brut({
      enReponseA: '<un@acme.example>',
      references: ['<zero@acme.example>', '<un@acme.example>'],
    });
    const tete = enTetes(m);
    expect(tete).toContain('From: Marc Fictif <moi@exemple.example>');
    expect(tete).toContain('To: Paul Fictif <paul@acme.example>');
    expect(tete).toContain('Message-ID: <abc@exemple.example>');
    expect(tete).toContain('In-Reply-To: <un@acme.example>');
    expect(tete).toContain('References: <zero@acme.example> <un@acme.example>');
    expect(tete).toContain('Date: Mon, 28 Dec 2026 09:00:00 +0000');
    expect(m).toContain('multipart/alternative');
    expect(decode(m)).toContain('Bonjour Paul,\n\nVoici l’étude.\nÀ jeudi');
    expect(decode(m)).toContain('<p>Bonjour Paul,</p>');
  });

  it('cache les destinataires en copie cachée, que l’enveloppe garde', async () => {
    const cci = [{ nom: null, adresse: 'secret@bati.example' }];
    expect(await brut({ cci })).not.toContain('secret@bati.example');
    expect(enveloppe(mail({ cci, cc: [{ nom: null, adresse: 'lea@acme.example' }] }))).toEqual({
      from: 'moi@exemple.example',
      to: ['paul@acme.example', 'lea@acme.example', 'secret@bati.example'],
    });
  });

  it('ne laisse aucun retour à la ligne ajouter un en-tête', async () => {
    const m = await brut({
      objet: 'Bonjour\r\nBcc: pirate@mal.example',
      a: [{ nom: 'Paul\r\nBcc: pirate@mal.example', adresse: 'paul@acme.example' }],
      pieces: [
        { nom: 'a\r\nX-Pirate: 1.pdf', type: 'application/pdf\r\nX-Pirate: 1', contenu: PNG },
      ],
    });
    expect(m).not.toMatch(/^(Bcc|X-Pirate):/im);
  });

  it('laisse la messagerie écrire l’expéditeur quand il n’est pas donné', async () => {
    expect(enTetes(await brut({ de: null })).some((l) => l.startsWith('From:'))).toBe(false);
  });

  it('place la signature entre le texte et le mail cité', async () => {
    const m = decode(
      await brut({
        citation: '<blockquote>Votre demande</blockquote>',
        signature: {
          typeMime: 'image/png',
          contenu: PNG,
          largeur: 420,
          lien: 'https://exemple.example/?a=1&b=2',
          alt: 'Marc "Fictif"',
        },
      }),
    );
    expect(m).toContain('width="420"');
    expect(m).toContain('href="https://exemple.example/?a=1&amp;b=2"');
    expect(m).toContain('alt="Marc &quot;Fictif&quot;"');
    expect(m).toMatch(/Content-Id: <signature-abc@exemple.example>/i);
    const [texte, signature, citation] = ['À jeudi</p>', 'cid:signature', '<blockquote>'].map((x) =>
      m.indexOf(x),
    );
    expect(texte! < signature! && signature! < citation!).toBe(true);
  });

  it('ne confond pas sa signature avec celle d’un mail cité', async () => {
    const signature = { typeMime: 'image/png', contenu: Buffer.from('nouvelle') };
    const m = await brut({
      signature: { ...signature, largeur: 480, lien: null, alt: 'S' },
      citation: '<img src="cid:signature">',
      images: [{ cid: 'signature', type: 'image/png', contenu: Buffer.from('ancienne') }],
    });
    const cids = [...m.matchAll(/^Content-Id: <([^>]+)>/gim)].map((x) => x[1]);
    expect(cids).toHaveLength(2);
    expect(new Set(cids).size).toBe(2);
  });

  it('joint les pièces sous leur nom accentué, et les images du mail cité', async () => {
    const m = await brut({
      citation: '<img src="cid:logo@x">',
      images: [{ cid: 'logo@x', type: 'image/png', contenu: PNG }],
      pieces: [{ nom: 'Étude été.pdf', type: 'application/pdf', contenu: Buffer.from('contenu') }],
    });
    expect(m).toMatch(/Content-Id: <logo@x>/i);
    expect(m).toMatch(/filename\*0?\*?=(utf-8|UTF-8)''%C3%89tude/);
    expect(m).toContain(Buffer.from('contenu').toString('base64'));
  });

  it('retire du texte et du mail cité ce qui s’exécute', async () => {
    const m = decode(
      await brut({
        corps: '<p onclick="mal()">Oui</p><script>mal()</script>',
        citation:
          '<blockquote><a href="javascript:mal()">Non</a><iframe src="x"></iframe></blockquote>',
      }),
    );
    expect(m).toContain('<p>Oui</p>');
    expect(m).not.toMatch(/mal\(\)|iframe/);
  });

  it('n’accepte qu’un lien de signature en http', () => {
    const base = { largeur: 300, alt: 'Moi' };
    expect(signatureHtml({ ...base, lien: 'javascript:alert(1)' })).not.toContain('<a');
    expect(signatureHtml({ ...base, lien: null })).toContain(
      '<img src="cid:signature" width="300"',
    );
  });
});
