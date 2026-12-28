// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../messages.js', () => ({
  fetchConversation: vi.fn(),
  marquerSansReponse: vi.fn(),
  fetchImagesMail: vi.fn(),
  adressePiece: (slug: string, id: string) => `/api/i/${slug}/mails/pieces/${id}`,
}));

import { ApiError } from '../../api.js';
import { fetchConversation, fetchImagesMail, marquerSansReponse } from '../../messages.js';
import { conversationMail as conversation, libelleMail, ligneMail, messageMail } from './essais.js';
import { Lecture } from './Lecture.js';

type Props = Partial<Parameters<typeof Lecture>[0]>;
const ecran = (p: Props = {}) => (
  <Lecture
    slug="demo"
    id="b"
    ordre={[ligneMail('a'), ligneMail('b'), ligneMail('c')]}
    encore={false}
    libelles={[]}
    moi="moi@exemple.example"
    tour={0}
    retour="#/demo/messages/onglet/mails?vue=suivis"
    onSuivante={() => undefined}
    onChange={() => undefined}
    {...p}
  />
);
const cadres = () => [...document.querySelectorAll('iframe')];
const contenu = () => cadres().map((c) => c.getAttribute('srcdoc') ?? '');

describe('Lecture d’une conversation', () => {
  beforeEach(() => {
    location.hash = '#/demo/messages/mail/b';
    vi.mocked(fetchConversation).mockReset().mockResolvedValue(conversation());
    vi.mocked(marquerSansReponse).mockReset().mockResolvedValue({});
    vi.mocked(fetchImagesMail).mockReset().mockResolvedValue({});
  });
  afterEach(cleanup);

  it('ouvre sur l’objet, avec le retour à la liste d’où l’on vient', async () => {
    render(ecran({ libelles: [libelleMail('l1', 'Clients/Acme')] }));
    const titre = await screen.findByRole('heading', { name: 'Étude du site' });
    expect(document.activeElement).toBe(titre);
    expect(screen.getByRole('link', { name: 'Retour à la liste' }).getAttribute('href')).toBe(
      '#/demo/messages/onglet/mails?vue=suivis',
    );
    expect(document.body.textContent).toContain('Texte m1');
    const repondre = screen.getByRole('link', { name: /Répondre dans Gmail/ });
    expect(repondre.getAttribute('href')).toBe('https://mail.google.com/mail/#all/f1');
    expect(repondre.getAttribute('target')).toBe('_blank');
  });

  it('replie les anciens messages et n’affiche que le contenu du dernier', async () => {
    const messages = Array.from({ length: 12 }, (_, i) =>
      messageMail(`m${i + 1}`, { html: `<p>Contenu ${i + 1}.</p>`, texte: null }),
    );
    vi.mocked(fetchConversation).mockResolvedValue(conversation({ messages }));
    render(ecran());
    await screen.findByRole('heading', { name: 'Étude du site' });
    const entetes = screen.getAllByRole('button', { name: /Paul Fictif/ });
    expect(entetes.map((b) => b.getAttribute('aria-expanded'))).toEqual([
      ...Array<string>(11).fill('false'),
      'true',
    ]);
    expect(contenu()).toHaveLength(1);
    expect(contenu()[0]).toContain('Contenu 12.');
    fireEvent.click(entetes[0]!);
    expect(contenu()).toHaveLength(2);
  });

  it.each([
    [900, 888],
    [300, 0],
  ])('ouvre un long fil sur son dernier message (à %i px)', async (haut, attendu) => {
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(haut);
    render(ecran());
    await screen.findByRole('heading', { name: 'Étude du site' });
    expect(document.querySelector('.mails-defile')?.scrollTop).toBe(attendu);
    vi.restoreAllMocks();
  });

  it('enferme le mail dans un cadre sans script', async () => {
    vi.mocked(fetchConversation).mockResolvedValue(
      conversation({ messages: [messageMail('m1', { html: '<script>x</script><p>Oui</p>' })] }),
    );
    render(ecran());
    await screen.findByRole('heading', { name: 'Étude du site' });
    const droits = cadres()[0]!.getAttribute('sandbox')!.split(' ');
    expect(droits.sort()).toEqual([
      'allow-popups',
      'allow-popups-to-escape-sandbox',
      'allow-same-origin',
    ]);
    expect(contenu()[0]).not.toContain('<script');
  });

  it('n’affiche les images distantes que du message demandé, et ne propose rien sans image', async () => {
    const avec = '<img src="https://images.example/a.png">';
    vi.mocked(fetchConversation).mockResolvedValue(
      conversation({
        messages: [
          messageMail('m1', { html: avec }),
          messageMail('m2', { html: '<p>Sans image</p>' }),
          messageMail('m3', { html: avec }),
        ],
      }),
    );
    render(ecran());
    await screen.findByRole('heading', { name: 'Étude du site' });
    const entetes = screen.getAllByRole('button', { name: /Paul Fictif/ });
    fireEvent.click(entetes[0]!);
    fireEvent.click(entetes[1]!);
    const invitations = screen.getAllByRole('button', { name: 'Afficher les images' });
    expect(invitations).toHaveLength(2);
    expect(contenu().filter((c) => c.includes('images.example'))).toHaveLength(0);
    fireEvent.click(invitations[1]!);
    expect(contenu().map((c) => c.includes('images.example'))).toEqual([false, false, true]);
    expect(screen.getAllByRole('button', { name: 'Afficher les images' })).toHaveLength(1);
  });

  it('place les images jointes au texte, et donne les autres pièces à télécharger', async () => {
    const image = 'data:image/png;base64,AAAA';
    vi.mocked(fetchImagesMail).mockResolvedValue({ photo: image });
    vi.mocked(fetchConversation).mockResolvedValue(
      conversation({
        messages: [
          messageMail('m1', {
            html: '<img src="cid:photo">',
            pieces: [
              { id: 'p1', nom: 'photo.png', type: 'image/png', taille: 900, integree: true },
              {
                id: 'p2',
                nom: 'plan.pdf',
                type: 'application/pdf',
                taille: 2411724,
                integree: false,
              },
            ],
          }),
        ],
      }),
    );
    render(ecran());
    await waitFor(() => expect(contenu()[0]).toContain(image));
    expect(fetchImagesMail).toHaveBeenCalledWith('demo', 'm1');
    expect(screen.queryByText('photo.png')).toBeNull();
    const piece = screen.getByRole('link', { name: /plan\.pdf/ });
    expect(piece.getAttribute('href')).toBe('/api/i/demo/mails/pieces/p2');
    expect(piece.textContent?.replaceAll(/\s/g, ' ')).toContain('2,3 Mo');
  });

  it('replie ce qui est cité dans un mail en texte, et rend les adresses cliquables', async () => {
    vi.mocked(fetchConversation).mockResolvedValue(
      conversation({
        messages: [
          messageMail('m1', {
            texte: 'Voir https://acme.example/page.\n\nLe lundi, Marc a écrit :\n> Avant\n> Encore',
          }),
        ],
      }),
    );
    render(ecran());
    const lien = await screen.findByRole('link', { name: 'https://acme.example/page' });
    expect(lien.getAttribute('rel')).toContain('noreferrer');
    const cite = screen.getByText('Afficher les messages cités').closest('details')!;
    expect(cite.open).toBe(false);
    expect(cite.textContent).toContain('Marc a écrit');
    expect(cite.textContent).toContain('Encore');
  });

  it('dit qu’un mail est coupé, et qui l’a reçu', async () => {
    vi.mocked(fetchConversation).mockResolvedValue(
      conversation({
        messages: [
          messageMail('m1', {
            tronque: true,
            cc: [{ nom: 'Léa Fictive', adresse: 'lea@acme.example' }],
          }),
        ],
      }),
    );
    render(ecran());
    expect(
      await screen.findByText('Ce mail est très long, la fin se lit dans Gmail.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: /Paul Fictif/ }).textContent).toContain(
      'paul@acme.example, à moi, copie à Léa Fictive',
    );
  });

  it('retire de « À répondre », puis annule', async () => {
    const onChange = vi.fn();
    vi.mocked(fetchConversation).mockResolvedValue(conversation({ attendReponse: true }));
    render(ecran({ onChange }));
    fireEvent.click(await screen.findByRole('button', { name: 'Pas de réponse à faire' }));
    await screen.findByText('Retiré de « À répondre ».');
    // La date du dernier mail affiché : celui qui arriverait entre-temps attend encore.
    expect(marquerSansReponse).toHaveBeenLastCalledWith('demo', 'b', '2026-12-01T09:00:00.000Z');
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(await screen.findByRole('button', { name: 'Pas de réponse à faire' })).toBeTruthy();
    expect(marquerSansReponse).toHaveBeenLastCalledWith('demo', 'b', null);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('signale un échec sans rien changer', async () => {
    vi.mocked(fetchConversation).mockResolvedValue(conversation({ attendReponse: true }));
    vi.mocked(marquerSansReponse).mockRejectedValue(new Error('coupure'));
    render(ecran());
    fireEvent.click(await screen.findByRole('button', { name: 'Pas de réponse à faire' }));
    expect((await screen.findByRole('alert')).textContent).toContain('n’a pas été enregistré');
    expect(screen.getByRole('button', { name: 'Pas de réponse à faire' })).toBeTruthy();
  });

  it('passe d’une conversation à l’autre et charge la suite avant la fin', async () => {
    const onSuivante = vi.fn();
    const { rerender } = render(ecran({ encore: true, onSuivante }));
    await screen.findByRole('heading', { name: 'Étude du site' });
    expect(screen.getByText('2 sur plus de 3')).toBeTruthy();
    expect(onSuivante).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Conversation suivante' }));
    expect(location.hash).toBe('#/demo/messages/mail/c');
    fireEvent.click(screen.getByRole('button', { name: 'Conversation précédente' }));
    expect(location.hash).toBe('#/demo/messages/mail/a');
    rerender(ecran({ ordre: [ligneMail('b')] }));
    expect(screen.getByText('1 sur 1')).toBeTruthy();
    const bouton = (nom: string) => screen.getByRole<HTMLButtonElement>('button', { name: nom });
    expect(bouton('Conversation suivante').disabled).toBe(true);
    expect(bouton('Conversation précédente').disabled).toBe(true);
  });

  describe('clavier', () => {
    const touche = (key: string, cible: Element = document.body) => {
      location.hash = '#/demo/messages/mail/b';
      fireEvent.keyDown(cible, { key });
      return location.hash;
    };

    it('j et k passent à la suivante et à la précédente, u et Échap reviennent', async () => {
      render(ecran());
      await screen.findByRole('heading', { name: 'Étude du site' });
      expect(['j', 'k', 'u', 'Escape'].map((t) => touche(t))).toEqual([
        '#/demo/messages/mail/c',
        '#/demo/messages/mail/a',
        '#/demo/messages/onglet/mails?vue=suivis',
        '#/demo/messages/onglet/mails?vue=suivis',
      ]);
    });

    it('au bout de la liste, j reste sur place', async () => {
      render(ecran({ ordre: [ligneMail('a'), ligneMail('b')] }));
      await screen.findByRole('heading', { name: 'Étude du site' });
      expect(touche('j')).toBe('#/demo/messages/mail/b');
    });

    it('agit aussi quand on a cliqué dans le texte du mail', async () => {
      vi.mocked(fetchConversation).mockResolvedValue(
        conversation({ messages: [messageMail('m1', { html: '<p>Oui</p>' })] }),
      );
      render(ecran());
      await screen.findByRole('heading', { name: 'Étude du site' });
      location.hash = '#/demo/messages/mail/b';
      cadres()[0]!.contentDocument!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'j', bubbles: true, cancelable: true }),
      );
      expect(location.hash).toBe('#/demo/messages/mail/c');
    });
  });

  it('dit qu’une conversation a disparu', async () => {
    vi.mocked(fetchConversation).mockRejectedValue(new ApiError('Introuvable', 404, {}));
    render(ecran());
    const titre = await screen.findByRole('heading', {
      name: 'Cette conversation n’est plus dans votre boîte',
    });
    expect(
      within(titre.parentElement!).getByRole('link', { name: 'Revenir à la liste' }),
    ).toBeTruthy();
  });

  it('garde ce qui est affiché quand une actualisation échoue', async () => {
    const { rerender } = render(ecran());
    await screen.findByText('Texte m1');
    vi.mocked(fetchConversation).mockRejectedValue(new Error('coupure'));
    rerender(ecran({ tour: 1 }));
    await waitFor(() => expect(fetchConversation).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Texte m1')).toBeTruthy();
  });

  it('ouvre le message arrivé pendant la lecture', async () => {
    const { rerender } = render(ecran());
    await screen.findByText('Texte m1');
    vi.mocked(fetchConversation).mockResolvedValue(
      conversation({ messages: [messageMail('m1'), messageMail('m2')] }),
    );
    rerender(ecran({ tour: 1 }));
    expect(await screen.findByText('Texte m2')).toBeTruthy();
    expect(screen.getByText('Texte m1')).toBeTruthy();
  });
});
