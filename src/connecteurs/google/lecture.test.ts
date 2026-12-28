import { describe, expect, it } from 'vitest';
import type { Instance } from '../../instances/schema.js';
import {
  brouillons,
  compteAgenda,
  compteGmail,
  evenements,
  filsRecents,
  lireMessage,
  texteDuFil,
} from './google.js';

const ctx = {
  instance: { nom: 'Mandat fictif' } as Instance,
  secrets: { GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 's', GOOGLE_REFRESH_TOKEN: 'rt' },
};
const h = (name: string, value: string) => ({ name, value });

// Fictive Google answering the read calls of the Inbox routine.
function fakeGoogle() {
  const urls: string[] = [];
  const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
  const fetch = (url: string) => {
    urls.push(url);
    if (url.startsWith('https://oauth2.googleapis.com/token')) return json({ access_token: 'at' });
    if (url.endsWith('/profile')) return json({ emailAddress: 'Pilote@Exemple.fr' });
    if (url.includes('/threads?')) return json({ threads: [{ id: 't1' }] });
    if (url.includes('/threads/t1')) {
      return json({
        id: 't1',
        messages: [
          { id: 'a', snippet: 'premier', payload: { headers: [h('From', 'x@client.example')] } },
          {
            id: 'b',
            snippet: 'Pouvez-vous me rappeler ?',
            payload: {
              headers: [
                h('From', 'Paul Client <paul@client.example>'),
                h('To', 'Pilote <pilote@exemple.fr>, Léa <lea@client.example>'),
                h('Subject', 'Rappel'),
                h('Date', 'Mon, 5 Oct 2026 09:00:00 +0200'),
              ],
            },
          },
        ],
      });
    }
    if (url.includes('/drafts?')) return json({ drafts: [{ id: 'd1' }] });
    if (url.includes('/drafts/d1')) {
      return json({
        id: 'd1',
        message: {
          payload: {
            headers: [
              h('Subject', 'Relance'),
              h('To', 'paul@client.example'),
              h('Date', 'Thu, 1 Oct 2026 10:00:00 +0200'),
            ],
          },
        },
      });
    }
    if (url.endsWith('/calendars/primary')) return json({ id: 'pilote@exemple.fr' });
    if (url.includes('/events?')) {
      return json({
        items: [
          {
            id: 'e1',
            summary: 'Point fictif',
            htmlLink: 'https://calendar.google.com/event?eid=e1',
            attendees: [{ email: 'paul@client.example' }],
            start: { dateTime: '2026-10-05T09:00:00+02:00' },
            end: { dateTime: '2026-10-05T10:00:00+02:00' },
          },
        ],
      });
    }
    return Promise.resolve(new Response('{}', { status: 404 }));
  };
  return { urls, fetch };
}

describe('Google : lectures de la routine Inbox', () => {
  it('reads the Gmail account', async () => {
    const g = fakeGoogle();
    expect(await compteGmail(ctx, g)).toBe('pilote@exemple.fr');
  });

  it('keeps the last message of each recent thread', async () => {
    const g = fakeGoogle();
    expect(await filsRecents(ctx, 14, g)).toEqual([
      {
        threadId: 't1',
        de: 'Paul Client <paul@client.example>',
        date: 'Mon, 5 Oct 2026 09:00:00 +0200',
        objet: 'Rappel',
        extrait: 'Pouvez-vous me rappeler ?',
        a: ['pilote@exemple.fr', 'lea@client.example'],
        automatique: false,
      },
    ]);
    expect(g.urls.find((u) => u.includes('/threads?'))).toContain(
      encodeURIComponent('in:inbox newer_than:14d').replace(/%20/g, '+'),
    );
  });

  it('reads many threads in parallel, bounded, keeping the order', async () => {
    let enCours = 0;
    let max = 0;
    const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
    const fetch = async (url: string) => {
      if (url.startsWith('https://oauth2.googleapis.com/token'))
        return json({ access_token: 'at' });
      if (url.includes('/threads?')) {
        return json({ threads: Array.from({ length: 40 }, (_, i) => ({ id: `t${i}` })) });
      }
      const id = /threads\/(t\d+)/.exec(url)?.[1];
      enCours += 1;
      max = Math.max(max, enCours);
      await new Promise((r) => setTimeout(r, 5));
      enCours -= 1;
      return json({ messages: [{ snippet: id, payload: { headers: [h('Subject', id ?? '')] } }] });
    };
    const fils = await filsRecents(ctx, 14, { fetch });
    expect(fils.map((f) => f.threadId)).toEqual(Array.from({ length: 40 }, (_, i) => `t${i}`));
    expect(max).toBeGreaterThan(1);
    expect(max).toBeLessThanOrEqual(8);
  });

  it('lists drafts with subject, recipient and date', async () => {
    const g = fakeGoogle();
    expect(await brouillons(ctx, g)).toEqual([
      {
        draftId: 'd1',
        objet: 'Relance',
        a: 'paul@client.example',
        date: 'Thu, 1 Oct 2026 10:00:00 +0200',
      },
    ]);
  });

  it('gives the link of a meeting and the agenda account', async () => {
    const g = fakeGoogle();
    const [e] = await evenements(
      ctx,
      new Date('2026-10-01'),
      new Date('2026-10-10'),
      ['primary'],
      g,
    );
    expect(e?.lien).toBe('https://calendar.google.com/event?eid=e1');
    expect(await compteAgenda(ctx, g)).toBe('pilote@exemple.fr');
  });
});

describe('Lecture HTML d’un message Gmail', () => {
  it('lit les parties MIME imbriquées sans prendre le HTML d’une pièce jointe', async () => {
    const encode = (s: string) => Buffer.from(s).toString('base64url');
    const fetch = (url: string) =>
      Promise.resolve(
        new Response(
          JSON.stringify(
            url.includes('oauth2')
              ? { access_token: 'test' }
              : {
                  id: 'm1',
                  threadId: 't1',
                  payload: {
                    mimeType: 'multipart/mixed',
                    headers: [
                      h('In-Reply-To', '<original@exemple.test>'),
                      h('Cc', 'copie@exemple.test'),
                    ],
                    parts: [
                      {
                        mimeType: 'text/html',
                        filename: 'piece.html',
                        body: { data: encode('Pièce jointe') },
                      },
                      {
                        mimeType: 'multipart/alternative',
                        parts: [
                          { mimeType: 'text/plain', body: { data: encode('Bonjour') } },
                          {
                            mimeType: 'text/html',
                            body: { data: encode('<p>Bonjour <b>à tous</b></p>') },
                          },
                        ],
                      },
                    ],
                  },
                },
          ),
        ),
      );
    expect(await lireMessage(ctx, 'm1', true, { fetch })).toMatchObject({
      threadId: 't1',
      corps: 'Bonjour',
      html: '<p>Bonjour <b>à tous</b></p>',
      cc: 'copie@exemple.test',
      inReplyTo: '<original@exemple.test>',
    });
  });
});

describe('texteDuFil', () => {
  const encode = (t: string) => Buffer.from(t).toString('base64url');
  const fil =
    (
      parts: { mimeType: string; body: { data: string } }[],
      messages = [{ id: 'a' }, { id: 'b' }],
    ) =>
    (url: string) => {
      const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));
      if (url.startsWith('https://oauth2.googleapis.com/token'))
        return json({ access_token: 'at' });
      if (url.includes('/threads/t9')) return json({ id: 't9', messages });
      if (url.includes('/messages/b')) return json({ id: 'b', payload: { headers: [], parts } });
      return Promise.resolve(new Response('{}', { status: 404 }));
    };

  it('rend le texte entier du dernier message du fil', async () => {
    const fetch = fil([
      {
        mimeType: 'text/plain',
        body: { data: encode('Bonjour,\r\n\r\n\r\n\r\nÀ jeudi.  \nCamille\n') },
      },
      { mimeType: 'text/html', body: { data: encode('<p>ignoré</p>') } },
    ]);
    expect(await texteDuFil(ctx, 't9', { fetch })).toBe('Bonjour,\n\nÀ jeudi.\nCamille');
  });

  it('retombe sur le HTML sans ses balises, et sur rien quand le fil est vide', async () => {
    const html = '<style>p{}</style><p>Bonjour &amp; merci</p><div>À jeudi&nbsp;!<br>Camille</div>';
    const fetch = fil([{ mimeType: 'text/html', body: { data: encode(html) } }]);
    expect(await texteDuFil(ctx, 't9', { fetch })).toBe('Bonjour & merci\nÀ jeudi !\nCamille');
    expect(await texteDuFil(ctx, 't9', { fetch: fil([], []) })).toBeNull();
  });
});
