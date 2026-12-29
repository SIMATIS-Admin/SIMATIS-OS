import { describe, expect, it } from 'vitest';
import type { Instance } from '../instances/schema.js';
import { lienGmail, sourceGmail } from './gmail.js';
import { SourceIndisponible, type MessageLu } from './types.js';

const ctx = {
  instance: { nom: 'Espace fictif' } as Instance,
  secrets: { GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 's', GOOGLE_REFRESH_TOKEN: 'rt' },
};
const h = (name: string, value: string) => ({ name, value });
const b64 = (texte: string | Buffer) => Buffer.from(texte).toString('base64url');
const API = 'https://gmail.googleapis.com/gmail/v1/users/me';

// Google fictif : `reponses` associe un chemin (sans les paramètres) à un corps, ou à un code
// d'erreur. Tout appel est noté, pour vérifier qu'aucun n'écrit.
function fauxGoogle(
  reponse: (chemin: string, params: URLSearchParams) => unknown,
  jeton: () => Response = () => new Response(JSON.stringify({ access_token: 'at' })),
) {
  const appels: { methode: string; url: string }[] = [];
  const fetch = (url: string, init: RequestInit) => {
    if (url.startsWith('https://oauth2.googleapis.com/token')) return Promise.resolve(jeton());
    appels.push({ methode: init.method ?? 'GET', url });
    const { pathname, searchParams } = new URL(url);
    const r = reponse(pathname.replace('/gmail/v1/users/me', ''), searchParams);
    if (r instanceof Error) return Promise.reject(r);
    if (r instanceof Response) return Promise.resolve(r);
    if (r === undefined) return Promise.resolve(new Response('{}', { status: 404 }));
    return Promise.resolve(new Response(JSON.stringify(r)));
  };
  return { fetch, appels };
}
const refus = (status: number, message: string) =>
  new Response(JSON.stringify({ error: { message } }), { status });

const simple = (id: string, plus: Record<string, unknown> = {}) => ({
  id,
  threadId: `fil-${id}`,
  internalDate: '1790000000000',
  labelIds: ['INBOX'],
  snippet: `Extrait ${id}`,
  payload: {
    mimeType: 'text/plain',
    headers: [h('From', 'Paul <paul@client.example>'), h('Subject', `Objet ${id}`)],
    body: { data: b64(`Texte ${id}`) },
  },
  ...plus,
});
const unSeul = async (message: unknown): Promise<MessageLu> => {
  const g = fauxGoogle((c) => (c === '/messages/m1' ? message : undefined));
  const { lus } = await sourceGmail(ctx, g).lire(['m1']);
  expect(lus).toHaveLength(1);
  return lus[0]!;
};

describe('Lecteur Gmail', () => {
  it('lit un message complet', async () => {
    const m = await unSeul({
      id: 'm1',
      threadId: 'f1',
      internalDate: '1790000000000',
      labelIds: ['INBOX', 'UNREAD', 'STARRED', 'IMPORTANT', 'CATEGORY_PERSONAL', 'Label_7'],
      snippet: 'L&#39;étude &amp; la suite\u200c \u034f',
      payload: {
        mimeType: 'multipart/mixed',
        headers: [
          h('From', '=?UTF-8?B?w4lsb8Ovc2UgRmljdGl2ZQ==?= <Eloise@Client.example>'),
          h('To', '"Client, Paul" <paul@client.example>, moi@exemple.example'),
          h('Cc', 'undisclosed-recipients:;'),
          h('Reply-To', 'Accueil <accueil@client.example>'),
          h('Subject', 'Étude =?ISO-8859-1?Q?pr=E9vue_jeudi?='),
          h('Message-ID', '<abc@client.example>'),
          h('In-Reply-To', '<avant@exemple.example>'),
          h('References', '<un@exemple.example>\r\n <avant@exemple.example>'),
        ],
        parts: [
          {
            partId: '0',
            mimeType: 'multipart/related',
            parts: [
              {
                partId: '0.0',
                mimeType: 'multipart/alternative',
                parts: [
                  { partId: '0.0.0', mimeType: 'text/plain', body: { data: b64('Bonjour été') } },
                  {
                    partId: '0.0.1',
                    mimeType: 'text/html',
                    body: { data: b64('<p>Bonjour été</p><img src="cid:logo@x">') },
                  },
                ],
              },
              {
                partId: '0.1',
                mimeType: 'image/png',
                filename: 'logo.png',
                headers: [h('Content-ID', '<logo@x>')],
                body: { attachmentId: 'jetable-1', size: 1200 },
              },
            ],
          },
          {
            partId: '1',
            mimeType: 'application/pdf',
            filename: 'Étude.pdf',
            body: { attachmentId: 'jetable-2', size: 54000 },
          },
        ],
      },
    });
    expect(m).toEqual({
      cle: 'm1',
      cleFil: 'f1',
      messageId: '<abc@client.example>',
      enReponseA: '<avant@exemple.example>',
      references: ['<un@exemple.example>', '<avant@exemple.example>'],
      de: { nom: 'Éloïse Fictive', adresse: 'eloise@client.example' },
      a: [
        { nom: 'Client, Paul', adresse: 'paul@client.example' },
        { nom: null, adresse: 'moi@exemple.example' },
      ],
      cc: [],
      repondreA: [{ nom: 'Accueil', adresse: 'accueil@client.example' }],
      objet: 'Étude prévue jeudi',
      recuLe: new Date(1790000000000),
      extrait: "L'étude & la suite",
      texte: 'Bonjour été',
      html: '<p>Bonjour été</p><img src="cid:logo@x">',
      tronque: false,
      automatique: false,
      lu: false,
      suivi: true,
      emplacements: ['boite'],
      libelles: ['Label_7'],
      pieces: [
        { cle: '0.1', nom: 'logo.png', type: 'image/png', taille: 1200, cid: 'logo@x' },
        { cle: '1', nom: 'Étude.pdf', type: 'application/pdf', taille: 54000, cid: null },
      ],
    });
  });

  it('lit un mail bancal : sans objet, expéditeur ni Message-ID', async () => {
    const m = await unSeul({
      id: 'm1',
      threadId: 'f1',
      internalDate: '1790000000000',
      payload: { mimeType: 'multipart/mixed', headers: [h('Subject', '  ')] },
    });
    expect(m).toMatchObject({
      objet: null,
      de: null,
      messageId: null,
      a: [],
      texte: null,
      html: null,
      lu: true,
      emplacements: [],
      recuLe: new Date(1790000000000),
    });
  });

  it('garde le corps en texte quand seul le pied est en HTML', async () => {
    const m = await unSeul(
      simple('m1', {
        payload: {
          mimeType: 'multipart/mixed',
          headers: [],
          parts: [
            { partId: '0', mimeType: 'text/plain', body: { data: b64('Corps <important>') } },
            { partId: '1', mimeType: 'text/html', body: { data: b64('<p>Pied</p>') } },
          ],
        },
      }),
    );
    expect(m.html).toContain('Corps &lt;important&gt;');
    expect(m.html).toContain('<p>Pied</p>');
  });

  it('lit un corps qui n’est pas en UTF-8', async () => {
    const m = await unSeul(
      simple('m1', {
        payload: {
          mimeType: 'text/plain',
          headers: [h('Content-Type', 'text/plain; charset="iso-8859-1"')],
          body: { data: b64(Buffer.from('été', 'latin1')) },
        },
      }),
    );
    expect(m.texte).toBe('été');
  });

  it('va chercher à part un corps très long', async () => {
    const g = fauxGoogle((c) => {
      if (c === '/messages/m1')
        return simple('m1', {
          payload: { mimeType: 'text/plain', headers: [], body: { attachmentId: 'long' } },
        });
      if (c === '/messages/m1/attachments/long') return { data: b64('Un très long texte') };
      return undefined;
    });
    const { lus } = await sourceGmail(ctx, g).lire(['m1']);
    expect(lus[0]?.texte).toBe('Un très long texte');
  });

  it('range chaque étiquette système à sa place', async () => {
    const emplacements = async (labelIds: string[]) =>
      (await unSeul(simple('m1', { labelIds }))).emplacements;
    expect(await emplacements(['SENT', 'INBOX'])).toEqual(['boite', 'envoyes']);
    expect(await emplacements(['DRAFT'])).toEqual(['brouillons']);
    expect(await emplacements(['SPAM'])).toEqual(['spam']);
    expect(await emplacements(['TRASH'])).toEqual(['corbeille']);
  });

  it('reconnaît un envoi automatique', async () => {
    const m = await unSeul(
      simple('m1', {
        payload: {
          mimeType: 'text/plain',
          headers: [
            h('From', 'Lettre <lettre@editeur.example>'),
            h('List-Unsubscribe', '<https://editeur.example/stop>'),
          ],
          body: { data: b64('Nouveautés') },
        },
      }),
    );
    expect(m.automatique).toBe(true);
  });

  it('un message illisible, disparu ou refusé n’arrête pas les autres', async () => {
    const g = fauxGoogle((c) => {
      if (c === '/messages/casse') return { id: 'casse', payload: { headers: 'pas une liste' } };
      if (c === '/messages/refuse') return refus(500, 'Internal error');
      if (c === '/messages/discussion') return simple('discussion', { labelIds: ['CHAT'] });
      if (c === '/messages/disparu') return undefined;
      return simple(c.replace('/messages/', ''));
    });
    const r = await sourceGmail(ctx, g).lire([
      'a',
      'casse',
      'refuse',
      'disparu',
      'discussion',
      'b',
    ]);
    expect(r.lus.map((m) => m.cle)).toEqual(['a', 'b']);
    expect(r.illisibles).toEqual(['casse', 'refuse']);
    expect(r.absents).toEqual(['disparu', 'discussion']);
  });

  it('réessaie une fois un message que Google refuse de servir', async () => {
    let essais = 0;
    const g = fauxGoogle((c) => {
      if (c !== '/messages/m1') return undefined;
      essais += 1;
      return essais === 1 ? refus(500, 'Internal error') : simple('m1');
    });
    const r = await sourceGmail(ctx, g).lire(['m1']);
    expect(r.lus.map((m) => m.cle)).toEqual(['m1']);
  });

  it('ne prend pas une panne de Google pour des messages illisibles', async () => {
    const g = fauxGoogle(() => refus(500, 'Internal error'));
    await expect(sourceGmail(ctx, g).lire(['a', 'b'])).rejects.toBeInstanceOf(SourceIndisponible);
  });

  it('un seul message refusé pour toujours n’est pas une panne de Google', async () => {
    const g = fauxGoogle(() => refus(400, 'Failed precondition'));
    await expect(sourceGmail(ctx, g).lire(['m1'])).resolves.toMatchObject({
      illisibles: ['m1'],
    });
  });

  it('commence par les 30 derniers jours, puis prend tout le reste', async () => {
    const recherches: string[] = [];
    const g = fauxGoogle((c, p) => {
      if (c !== '/messages') return undefined;
      const q = p.get('q') ?? '';
      recherches.push(`${q}|${p.get('pageToken') ?? ''}|${p.get('includeSpamTrash')}`);
      if (q.includes('newer_than'))
        return p.get('pageToken')
          ? { messages: [{ id: 'r2' }] }
          : { messages: [{ id: 'r1' }], nextPageToken: 'p2' };
      return { messages: [{ id: 'r1' }, { id: 'vieux' }] };
    });
    const s = sourceGmail(ctx, g);
    const cles: string[][] = [];
    let curseur: string | null = null;
    do {
      const page = await s.lister(curseur);
      cles.push(page.cles);
      curseur = page.suivant;
    } while (curseur);
    expect(cles).toEqual([['r1'], ['r2'], ['r1', 'vieux']]);
    expect(recherches).toEqual([
      'newer_than:30d -in:chats||true',
      'newer_than:30d -in:chats|p2|true',
      '-in:chats||true',
    ]);
  });

  it('suit l’historique sur plusieurs pages', async () => {
    const g = fauxGoogle((c, p) => {
      if (c !== '/history') return undefined;
      expect(p.get('startHistoryId')).toBe('100');
      if (!p.get('pageToken'))
        return {
          history: [
            { messagesAdded: [{ message: { id: 'neuf' } }, { message: { id: 'ephemere' } }] },
            { labelsAdded: [{ message: { id: 'lu' } }] },
          ],
          nextPageToken: 'p2',
          historyId: '150',
        };
      return {
        history: [
          { labelsRemoved: [{ message: { id: 'lu' } }] },
          { messagesDeleted: [{ message: { id: 'ephemere' } }] },
        ],
        historyId: '200',
      };
    });
    expect(await sourceGmail(ctx, g).changements('100')).toEqual({
      touches: ['neuf', 'lu'],
      supprimes: ['ephemere'],
      repere: '200',
    });
  });

  it('rend null quand le repère a expiré', async () => {
    const g = fauxGoogle(() => refus(404, 'Requested entity was not found.'));
    expect(await sourceGmail(ctx, g).changements('1')).toBeNull();
  });

  it('lit le profil, les libellés avec leur couleur et les alias vérifiés', async () => {
    const g = fauxGoogle((c) => {
      if (c === '/profile')
        return { emailAddress: 'Moi@Exemple.example', messagesTotal: 1234, historyId: '77' };
      if (c === '/labels')
        return {
          labels: [
            { id: 'INBOX', name: 'INBOX', type: 'system' },
            { id: 'Label_1', name: 'Clients/Atelier Fictif', type: 'user' },
            { id: 'Label_2', name: 'Divers', type: 'user' },
          ],
        };
      if (c === '/labels/Label_1')
        return {
          id: 'Label_1',
          name: 'Clients/Atelier Fictif',
          color: { backgroundColor: '#16a765', textColor: '#ffffff' },
        };
      if (c === '/labels/Label_2') return { id: 'Label_2', name: 'Divers' };
      if (c === '/settings/sendAs')
        return {
          sendAs: [
            { sendAsEmail: 'moi@exemple.example', isPrimary: true },
            { sendAsEmail: 'Contact@Exemple.example', verificationStatus: 'accepted' },
            { sendAsEmail: 'attente@exemple.example', verificationStatus: 'pending' },
          ],
        };
      return undefined;
    });
    const s = sourceGmail(ctx, g);
    expect(await s.profil()).toEqual({ adresse: 'moi@exemple.example', total: 1234, repere: '77' });
    expect(await s.libelles()).toEqual([
      { cle: 'Label_1', nom: 'Clients/Atelier Fictif', fond: '#16a765', encre: '#ffffff' },
      { cle: 'Label_2', nom: 'Divers', fond: null, encre: null },
    ]);
    expect(await s.alias()).toEqual(['contact@exemple.example']);
  });

  it('rend une pièce même si son identifiant chez Google a changé', async () => {
    let tour = 0;
    const g = fauxGoogle((c) => {
      if (c === '/messages/m1') {
        tour += 1;
        return simple('m1', {
          payload: {
            mimeType: 'multipart/mixed',
            headers: [],
            parts: [
              {
                partId: '1',
                mimeType: 'application/pdf',
                filename: 'note.pdf',
                body: { attachmentId: `jetable-${tour}`, size: 4 },
              },
              { partId: '2', mimeType: 'text/csv', filename: 'a.csv', body: { data: b64('a;b') } },
            ],
          },
        });
      }
      return c === `/messages/m1/attachments/jetable-${tour}` ? { data: b64('%PDF') } : undefined;
    });
    const s = sourceGmail(ctx, g);
    const { lus } = await s.lire(['m1']);
    expect(lus[0]?.pieces[0]?.cle).toBe('1');
    const avant = g.appels.length;
    const lues = await s.pieces('m1', ['1', '2', '9']);
    expect([...lues].map(([cle, octets]) => [cle, octets.toString()])).toEqual([
      ['1', '%PDF'],
      ['2', 'a;b'],
    ]);
    // Le message ne se relit qu'une fois, quel que soit le nombre de pièces.
    expect(g.appels.length - avant).toBe(2);
    expect((await s.pieces('disparu', ['1'])).size).toBe(0);
  });

  it('lit les mails entiers, un par un, sans s’arrêter à celui qui manque', async () => {
    const g = fauxGoogle((c, params) =>
      ['/messages/m1', '/messages/m2'].includes(c)
        ? { raw: b64(`${params.get('format')} ${c.at(-1)} é`) }
        : undefined,
    );
    const lus: string[] = [];
    await sourceGmail(ctx, g).lireOriginaux!(['m1', 'parti', 'm2'], (cle, octets) =>
      Promise.resolve(void lus.push(`${cle} : ${octets.toString()}`)),
    );
    expect(lus).toEqual(['m1 : raw 1 é', 'm2 : raw 2 é']);
  });

  it('un mail entier que Google refuse ne retient pas les autres ; tous refusés, c’est une panne', async () => {
    const lire = async (cles: string[]) => {
      const lus: string[] = [];
      const g = fauxGoogle((c) =>
        c.endsWith('/refuse') ? refus(500, 'Internal error') : { raw: b64('entier') },
      );
      await sourceGmail(ctx, g).lireOriginaux!(cles, (cle) => Promise.resolve(void lus.push(cle)));
      return lus;
    };
    expect(await lire(['m1', 'refuse', 'm2'])).toEqual(['m1', 'm2']);
    await expect(lire(['refuse'])).rejects.toBeInstanceOf(SourceIndisponible);
  });

  it('ne fait que des lectures', async () => {
    const g = fauxGoogle((c) => {
      if (c === '/profile')
        return { emailAddress: 'a@b.example', messagesTotal: 1, historyId: '1' };
      if (c === '/labels') return { labels: [{ id: 'L', name: 'L', type: 'user' }] };
      if (c === '/labels/L') return { id: 'L', name: 'L' };
      if (c === '/settings/sendAs') return {};
      if (c === '/history') return { historyId: '2' };
      if (c === '/messages') return {};
      return simple('m1');
    });
    const s = sourceGmail(ctx, g);
    await s.profil();
    await s.libelles();
    await s.alias();
    await s.lister(null);
    await s.changements('1');
    await s.lire(['m1']);
    await s.pieces('m1', ['0']);
    await s.lireOriginaux!(['m1'], () => Promise.resolve());
    expect(g.appels.length).toBeGreaterThanOrEqual(8);
    expect(g.appels.every((a) => a.methode === 'GET' && a.url.startsWith(API))).toBe(true);
  });

  it('ne cache que les images placées dans le texte', async () => {
    const jointe = (partId: string, mimeType: string, filename: string, id: string) => ({
      partId,
      mimeType,
      filename,
      headers: [h('Content-ID', `<${id}>`), h('X-Attachment-Id', id)],
      body: { attachmentId: `jetable-${partId}`, size: 9 },
    });
    const { pieces } = await unSeul(
      simple('m1', {
        payload: {
          mimeType: 'multipart/mixed',
          headers: [],
          parts: [
            {
              partId: '0',
              mimeType: 'text/html',
              body: { data: b64('<img src="CID:logo@x"><img src="cid:a%2Bb"><img src="cid:s">') },
            },
            jointe('1', 'image/png', 'logo.png', 'logo@x'),
            jointe('2', 'image/jpeg', 'photo.jpg', 'a+b'),
            // Gmail donne un identifiant à toutes ses pièces jointes.
            jointe('3', 'application/pdf', 'devis.pdf', 'f_abc'),
            jointe('4', 'image/png', 'plan.png', 'f_def'),
            // Jamais affiché dans le texte : il resterait introuvable.
            jointe('5', 'image/svg+xml', 'schema.svg', 's'),
          ],
        },
      }),
    );
    expect(pieces.map((p) => [p.nom, p.cid])).toEqual([
      ['logo.png', 'logo@x'],
      ['photo.jpg', 'a+b'],
      ['devis.pdf', null],
      ['plan.png', null],
      ['schema.svg', null],
    ]);
  });

  it('reprend la tranche quand Google ne reconnaît plus une page', async () => {
    const g = fauxGoogle((c, params) =>
      c !== '/messages'
        ? undefined
        : params.has('pageToken')
          ? refus(400, 'Invalid pageToken')
          : { messages: [{ id: 'm1' }], nextPageToken: 'neuve' },
    );
    const perime = JSON.stringify({ tranche: 1, page: 'perimee' });
    expect(await sourceGmail(ctx, g).lister(perime)).toEqual({
      cles: ['m1'],
      suivant: JSON.stringify({ tranche: 1, page: 'neuve' }),
    });
  });

  it('distingue une panne passagère d’une reconnexion à faire', async () => {
    const echec = async (g: ReturnType<typeof fauxGoogle>) => {
      const e: unknown = await sourceGmail(ctx, g)
        .profil()
        .catch((x: unknown) => x);
      expect(e).toBeInstanceOf(SourceIndisponible);
      return e as SourceIndisponible;
    };
    const passageres = [
      fauxGoogle(() => refus(403, 'User rate limit exceeded paul@client.example')),
      fauxGoogle(() => refus(429, 'Too many requests')),
      fauxGoogle(() => refus(503, 'Backend error')),
      fauxGoogle(() => new TypeError('fetch failed')),
    ];
    for (const g of passageres) {
      const e = await echec(g);
      expect(e.aReconnecter).toBe(false);
      expect(e.message).toBe('Gmail ne répond pas.');
    }
    const aRefaire = [
      fauxGoogle(() => refus(401, 'Invalid Credentials')),
      fauxGoogle(() => refus(403, 'Request had insufficient authentication scopes.')),
      fauxGoogle(
        () => ({}),
        () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }),
      ),
    ];
    for (const g of aRefaire) {
      const e = await echec(g);
      expect(e.aReconnecter).toBe(true);
      expect(e.message).toBe(
        'Google demande de reconnecter votre boîte dans Paramètres > Connexions.',
      );
    }
    const sansCompte = sourceGmail(
      { ...ctx, secrets: {} },
      fauxGoogle(() => ({})),
    );
    await expect(sansCompte.profil()).rejects.toMatchObject({ aReconnecter: true });
  });

  it('ouvre la conversation dans la bonne boîte Gmail', () => {
    expect(lienGmail('moi@exemple.example', 'f1')).toBe(
      'https://mail.google.com/mail/?authuser=moi%40exemple.example#all/f1',
    );
  });
});
