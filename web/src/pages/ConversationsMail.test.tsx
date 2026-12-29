// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConversationMail, documentMail, regrouperMails, texteMail } from './ConversationsMail.js';
import type { Evenement } from '../api.js';

const messages: Evenement[] = [
  {
    id: 'a',
    type: 'email',
    titre: 'Envoyé · Projet fictif',
    texte: 'Extrait',
    at: '2026-10-01T09:00:00Z',
    origine: 'os',
    mail: {
      fil: 'boite:fil',
      objet: 'Projet fictif',
      de: 'pilote@exemple.test',
      a: 'contact@exemple.test',
      sens: 'envoye',
      reponse: false,
    },
  },
  {
    id: 'b',
    type: 'email',
    titre: 'Reçu · Re: Projet fictif',
    texte: 'Extrait',
    at: '2026-10-01T10:00:00Z',
    origine: 'os',
    mail: {
      fil: 'boite:fil',
      objet: 'Re: Projet fictif',
      de: 'contact@exemple.test',
      a: 'pilote@exemple.test',
      sens: 'recu',
      reponse: true,
      lien: 'https://mail.google.com/',
    },
  },
];
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Conversations mail', () => {
  it('regroupe par identifiant et conserve deux fils distincts malgré leur objet identique', () => {
    expect(
      regrouperMails([
        ...messages,
        { ...messages[0]!, id: 'c', mail: { ...messages[0]!.mail!, fil: 'autre:fil' } },
      ]).size,
    ).toBe(2);
  });
  it('ouvre un mail de l’OS sur place, et celui d’une messagerie dans un nouvel onglet', async () => {
    const lienDe = async (lien: string) => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('hors ligne')));
      const dernier = { ...messages[1]!, mail: { ...messages[1]!.mail!, lien } };
      const { container } = render(
        <ConversationMail
          messages={[messages[0]!, dernier]}
          contexte={{ slug: 'demo', kind: 'contact', id: 'c' }}
        />,
      );
      container.querySelector('details')!.open = true;
      fireEvent(container.querySelector('details')!, new Event('toggle'));
      return screen.findByRole('link', { name: /^Ouvrir dans/ });
    };
    const ici = await lienDe('#/demo/messages/fil/f1');
    expect(ici.textContent).toBe('Ouvrir dans Mails');
    expect(ici.getAttribute('target')).toBeNull();
    cleanup();
    const ailleurs = await lienDe('https://mail.google.com/');
    expect(ailleurs.textContent).toBe('Ouvrir dans la messagerie ↗');
    expect(ailleurs.getAttribute('target')).toBe('_blank');
  });
  it('décode les entités sans interpréter du HTML', () => {
    expect(texteMail('L&#39;échange &amp; <img src=x>')).toBe(
      'L’échange & <img src=x>'.replace('’', "'"),
    );
  });
  it('isole le HTML, retire les scripts, formulaires et images distantes et replie les citations', () => {
    const doc = new DOMParser().parseFromString(
      documentMail(
        '<script>alert(1)</script><meta http-equiv="refresh" content="0;url=https://exemple.test"><p onclick="alert(1)">Bonjour <b>ici</b></p><form><input></form><a href="javascript:alert(1)">Danger</a><img src="https://exemple.test/pixel"><blockquote>Ancien message</blockquote><div class="gmail_signature">Signature</div>',
      ),
      'text/html',
    );
    expect(doc.querySelector('script,form,input,[onclick],img[src]')).toBeNull();
    expect(doc.querySelector('a')?.hasAttribute('href')).toBe(false);
    expect(doc.querySelector('p b')?.textContent).toBe('ici');
    expect(doc.querySelectorAll('details:not([open])').length).toBe(2);
    expect(
      doc.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content'),
    ).toContain("default-src 'none'");
    expect(doc.querySelector('meta[http-equiv="refresh"]')).toBeNull();
  });
  it('replie aussi la signature et tout l’historique cité par Outlook', () => {
    const doc = new DOMParser().parseFromString(
      documentMail(
        '<p>Message actuel</p><div id="Signature">Signature fictive</div><hr><div id="divRplyFwdMsg">En-tête précédent</div><div>Ancien contenu</div>',
      ),
      'text/html',
    );
    expect(doc.querySelector('details #Signature')?.textContent).toBe('Signature fictive');
    expect(doc.querySelector('details #divRplyFwdMsg')?.parentElement?.textContent).toContain(
      'Ancien contenu',
    );
    expect(doc.querySelectorAll('details:not([open])').length).toBe(2);
    expect(doc.querySelector('body > p')?.textContent).toBe('Message actuel');
  });

  it('reste sur une ligne puis charge uniquement le dernier message à l’ouverture, et permet de replier', async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          mails: [
            {
              ...messages[1],
              mail: {
                ...messages[1]!.mail,
                html: '<p>Réponse <b>complète</b></p>',
                charge: true,
              },
            },
          ],
          adresses: 1,
        }),
      ),
    );
    vi.stubGlobal('fetch', fetch);
    const { container } = render(
      <ConversationMail
        messages={messages}
        contexte={{ slug: 'fictif', kind: 'affaire', id: '1' }}
      />,
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByText('2 messages')).toBeTruthy();
    const thread = container.querySelector('details')!;
    thread.open = true;
    fireEvent(thread, new Event('toggle'));
    const iframe = await screen.findByTitle('Contenu du mail : Re: Projet fictif');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[0]).toContain('?message=b');
    expect(iframe.getAttribute('sandbox')).not.toContain('allow-scripts');
    expect(iframe.getAttribute('srcdoc')).toContain('complète');
    expect(screen.getByText('Réponse dans ce fil')).toBeTruthy();
    thread.open = false;
    fireEvent(thread, new Event('toggle'));
    await waitFor(() => expect(container.querySelector('iframe')).toBeNull());
  });
  it('affiche une erreur et permet de réessayer sans perdre le fil', async () => {
    const fetch = vi.fn().mockRejectedValue(new Error('injoignable'));
    vi.stubGlobal('fetch', fetch);
    const { container } = render(
      <ConversationMail
        messages={messages}
        contexte={{ slug: 'fictif', kind: 'affaire', id: '1' }}
      />,
    );
    container.querySelector('details')!.open = true;
    fireEvent(container.querySelector('details')!, new Event('toggle'));
    expect(await screen.findByRole('alert')).toBeTruthy();
    fetch.mockResolvedValue(
      new Response(
        JSON.stringify({
          mails: [
            {
              ...messages[1],
              mail: { ...messages[1]!.mail, corps: 'Texte complet', charge: true },
            },
          ],
          adresses: 1,
        }),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('Texte complet')).toBeTruthy();
  });
});

describe('Document d’un mail', () => {
  const analyser = (html: string) => new DOMParser().parseFromString(html, 'text/html');
  const politique = (html: string) =>
    analyser(html).querySelector('meta[http-equiv]')?.getAttribute('content') ?? '';
  const PIEGE = `<html><head><meta http-equiv="refresh" content="0;url=https://piege.example/">
    <base href="https://piege.example/"><link rel="stylesheet" href="https://piege.example/a.css"></head>
    <body onload="alert(1)"><script>alert(1)</script><img src="x" onerror="alert(1)">
    <img src="https://piege.example/pixel.gif" alt="Photo"><iframe src="https://piege.example/"></iframe>
    <form action="https://piege.example/"><input name="mdp"><button>Valider</button></form>
    <div style="background:url(https://piege.example/fond.png)">Texte du mail</div>
    <a href="javascript:alert(1)">Annuler</a></body></html>`;

  it.each([undefined, {}])('ne laisse rien d’actif ni de distant (options : %o)', (options) => {
    const rendu = documentMail(PIEGE, options);
    const doc = analyser(rendu);
    expect(doc.querySelectorAll('script,iframe,form,input,button,base,link').length).toBe(0);
    expect(doc.querySelectorAll('meta[http-equiv]').length).toBe(1);
    expect(rendu).not.toMatch(/onerror|onload|javascript:|http-equiv="refresh"/i);
    expect([...doc.images].some((i) => i.hasAttribute('src'))).toBe(false);
    expect(doc.body.textContent).toContain('Texte du mail');
    // Un fond en CSS reste écrit, mais la politique du document interdit de le charger.
    expect(politique(rendu)).toContain("default-src 'none'");
    expect(politique(rendu)).toMatch(/img-src data:;/);
  });

  it('affiche les images distantes seulement si on le demande', () => {
    const rendu = documentMail(PIEGE, { distantes: true });
    expect(analyser(rendu).querySelector('img[alt="Photo"]')?.getAttribute('src')).toBe(
      'https://piege.example/pixel.gif',
    );
    expect(politique(rendu)).toMatch(/img-src data: https:;/);
    expect(politique(rendu)).toContain("default-src 'none'");
  });

  it('met les images du mail à leur place', () => {
    const image = 'data:image/png;base64,AAAA';
    const rendu = documentMail(
      '<img src="cid:photo%401"><img src="cid:absente" alt="Plan"><img src="https://a.example/x.png">',
      { integrees: { 'photo@1': image } },
    );
    const images = [...analyser(rendu).images];
    expect(images.map((i) => i.getAttribute('src'))).toEqual([image, null, null]);
    // Une image masquée sans texte ne laisse pas de phrase au milieu du mail.
    expect(images.map((i) => i.getAttribute('alt'))).toEqual(['', 'Plan', '']);
  });

  it('dit où mène un lien trompeur', () => {
    const rendu = documentMail(
      `<a href="https://piege.example/x">https://banque.example</a>
       <a href="https://www.acme.example/page">acme.example/page</a>
       <a href="https://suivi.example/z">Lire la suite</a>`,
      {},
    );
    const liens = [...analyser(rendu).querySelectorAll('a')];
    expect(liens.map((a) => a.textContent)).toEqual([
      'https://banque.example (piege.example)',
      'acme.example/page',
      'Lire la suite',
    ]);
    expect(liens[2]?.getAttribute('title')).toBe('https://suivi.example/z');
  });

  it('montre un mail transféré, dont tout le texte est cité', () => {
    const cite = '<div class="gmail_quote">Message transféré, à lire</div>';
    const replie = (html: string) =>
      analyser(documentMail(html, {})).querySelector('details')?.hasAttribute('open');
    expect(replie(cite)).toBe(true);
    expect(replie(`<p>Ma réponse</p>${cite}`)).toBe(false);
  });
});
