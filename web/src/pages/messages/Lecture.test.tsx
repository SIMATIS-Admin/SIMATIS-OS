// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../messages.js', () => ({
  GESTES_MAX: 200,
  fetchConversation: vi.fn(),
  marquerSansReponse: vi.fn(),
  fetchImagesMail: vi.fn(),
  creerRedaction: vi.fn(),
  modifierRedaction: vi.fn(),
  supprimerRedaction: vi.fn(() => Promise.resolve({})),
  retirerSiVide: vi.fn(() => Promise.resolve({})),
  envoyerRedaction: vi.fn(),
  trancherEnvoi: vi.fn(),
  chercherPersonnes: vi.fn(() => Promise.resolve([])),
  adressePiece: (slug: string, id: string) => `/api/i/${slug}/mails/pieces/${id}`,
}));

vi.mock('./InvitationRecue.js', () => ({
  InvitationRecue: ({ messageId }: { messageId: string }) => <p>Invitation de {messageId}</p>,
}));

import { ApiError } from '../../api.js';
import {
  creerRedaction,
  envoyerRedaction,
  fetchConversation,
  fetchImagesMail,
  marquerSansReponse,
  modifierRedaction,
  trancherEnvoi,
} from '../../messages.js';
import {
  conversationMail as conversation,
  envoisMail,
  gestesMail,
  libelleMail,
  ligneMail,
  messageMail,
  redactionMail,
} from './essais.js';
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
    envoisReels
    tour={0}
    retour="#/demo/messages/onglet/mails?vue=suivis"
    envois={envoisMail()}
    gestes={gestesMail()}
    possible
    onAide={() => undefined}
    onFiltrer={() => undefined}
    onSuivante={() => undefined}
    onChange={() => undefined}
    onInviter={() => undefined}
    invite={false}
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

  it('dans la boîte d’un client, lit et classe chez lui sans quitter l’espace affiché', async () => {
    const faire = vi.fn(() => Promise.resolve(true));
    vi.mocked(fetchConversation).mockResolvedValue(
      conversation({ ligne: ligneMail('b', { boite: 'acme' }) }),
    );
    render(
      ecran({
        slug: 'acme',
        ici: 'siege',
        marque: { nom: 'Acme', couleur: '#7a4fbf' },
        moi: 'moi@acme.example',
        ordre: [
          ligneMail('a', { boite: 'siege' }),
          ligneMail('b', { boite: 'acme' }),
          ligneMail('c', { boite: 'acme' }),
        ],
        gestes: gestesMail({ faire }),
      }),
    );
    await screen.findByRole('heading', { name: 'Objet b' });
    expect(fetchConversation).toHaveBeenCalledWith('acme', 'b');
    expect(document.querySelector('.mails-recu')!.textContent).toBe('Boîte Acme moi@acme.example');
    fireEvent.click(screen.getByRole('button', { name: 'Conversation suivante' }));
    expect(location.hash).toBe('#/siege/messages/mail/c?boite=acme');
    fireEvent.click(screen.getByRole('button', { name: 'Conversation précédente' }));
    expect(location.hash).toBe('#/siege/messages/mail/a');
    fireEvent.click(screen.getByRole('button', { name: 'Archiver' }));
    expect(faire).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 'b', boite: 'acme' })],
      { geste: 'archiver' },
      undefined,
    );
  });

  it('ouvre sur l’objet, avec le retour à la liste d’où l’on vient', async () => {
    render(ecran({ libelles: [libelleMail('l1', 'Clients/Acme')] }));
    const titre = await screen.findByRole('heading', { name: 'Étude du site' });
    expect(document.activeElement).toBe(titre);
    expect(screen.getByRole('link', { name: 'Retour à la liste' }).getAttribute('href')).toBe(
      '#/demo/messages/onglet/mails?vue=suivis',
    );
    expect(document.body.textContent).toContain('Texte m1');
    expect(screen.getByRole('button', { name: 'Répondre' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Gmail/ })).toBeNull();
  });

  it('une pièce d’agenda reçue s’ouvre en invitation, pas celle que Marc a envoyée', async () => {
    const piece = (nom: string, type: string) => ({
      id: `p-${nom}`,
      nom,
      type,
      taille: 900,
      integree: false,
    });
    vi.mocked(fetchConversation).mockResolvedValue(
      conversation({
        messages: [
          messageMail('m1', { pieces: [piece('devis.pdf', 'application/pdf')] }),
          messageMail('m2', { deMoi: true, pieces: [piece('invitation.ics', 'text/calendar')] }),
          messageMail('m3', {
            pieces: [piece('a', 'text/calendar'), piece('invite.ics', 'application/ics')],
          }),
        ],
      }),
    );
    render(ecran());
    await screen.findByText('Invitation de m3');
    for (const b of screen.getAllByRole('button', { expanded: false })) fireEvent.click(b);
    expect(screen.getAllByText(/^Invitation de/).map((p) => p.textContent)).toEqual([
      'Invitation de m3',
    ]);
  });

  describe('une heure confirmée', () => {
    const confirme = {
      debut: '2027-01-07T09:00:00.000Z',
      qui: 'Inès',
      pris: null,
      libre: true,
      cree: null,
    };
    const bandeau = async () =>
      (await screen.findByRole('group', { name: 'Rendez-vous confirmé' })).textContent.replace(
        /\s/g,
        ' ',
      );
    const montrer = (plus: object, p: Props = {}) => {
      vi.mocked(fetchConversation).mockResolvedValue(
        conversation({
          attendReponse: true,
          contact: { etat: 'connu', id: 'c1', nom: 'Inès Fictive', choisi: false },
          confirme: { ...confirme, ...plus },
        }),
      );
      return render(ecran(p));
    };

    it('se lit sous les messages, avec la visio à créer', async () => {
      const onInviter = vi.fn();
      montrer({}, { onInviter });
      expect(await bandeau()).toBe(
        'Inès confirme jeudi 7 janvier à 10 h. Vous êtes libre. L’invitation contient le lien et lui sert de réponse.Créer la visio',
      );
      fireEvent.click(screen.getByRole('button', { name: 'Créer la visio' }));
      expect(onInviter).toHaveBeenCalledOnce();
      // Une seule action mise en avant.
      expect(document.querySelectorAll('.btn.primary')).toHaveLength(1);
    });

    it('dit ce que Marc a déjà à cette heure-là', async () => {
      montrer({ pris: 'Déjeuner fictif', libre: false });
      expect(await bandeau()).toContain('Attention, vous avez déjà « Déjeuner fictif ».');
    });

    it.each([
      ['envoye', 'Le lien est parti dans cette conversation.'],
      ['part', 'Le lien part dans cette conversation.'],
      ['non', 'Le lien n’a pas été envoyé dans cette conversation.'],
    ])('créée, le lien %s', async (lien, phrase) => {
      montrer({ cree: { debut: confirme.debut, visio: true, lien } });
      expect(await bandeau()).toBe(
        `Visio créée : jeudi 7 janvier à 10 h. ${phrase}Voir dans l’agenda`,
      );
      expect(screen.getByRole('link', { name: 'Voir dans l’agenda' }).getAttribute('href')).toBe(
        '#/demo/agenda/ouvrir/jour-2027-01-07',
      );
    });

    it('sans lien, c’est un rendez-vous', async () => {
      montrer({ cree: { debut: confirme.debut, visio: false, lien: 'non' } });
      expect(await bandeau()).toBe(
        'Rendez-vous dans l’agenda : jeudi 7 janvier à 10 h.Voir dans l’agenda',
      );
    });

    it('le bouton Visio invite depuis n’importe quel mail d’une personne', async () => {
      const onInviter = vi.fn();
      vi.mocked(fetchConversation).mockResolvedValue(
        conversation({ contact: { etat: 'connu', id: 'c1', nom: 'Paul', choisi: false } }),
      );
      const { rerender } = render(ecran({ onInviter }));
      fireEvent.click(await screen.findByRole('button', { name: 'Visio' }));
      expect(onInviter).toHaveBeenCalledOnce();
      rerender(ecran({ onInviter, invite: true }));
      // `disabled` lui ferait perdre le focus, que la fenêtre rend en se fermant.
      const bouton = screen.getByRole<HTMLButtonElement>('button', { name: 'Ouverture…' });
      expect([bouton.disabled, bouton.ariaDisabled]).toEqual([false, 'true']);
    });

    it('un mail automatique n’a personne à inviter', async () => {
      render(ecran());
      await screen.findByRole('button', { name: 'Répondre' });
      expect(screen.queryByRole('button', { name: 'Visio' })).toBeNull();
    });
  });

  describe('répondre', () => {
    const zone = () => screen.findByRole('textbox', { name: 'Texte du mail' });
    const deux = () =>
      conversation({
        attendReponse: true,
        messages: [messageMail('m1', { cc: [{ nom: 'Léa Essai', adresse: 'lea@acme.example' }] })],
      });
    beforeEach(() => {
      vi.mocked(creerRedaction).mockReset().mockResolvedValue(redactionMail());
      vi.mocked(modifierRedaction).mockReset().mockResolvedValue(redactionMail());
      vi.mocked(envoyerRedaction).mockReset();
      vi.mocked(trancherEnvoi).mockReset();
    });

    it('s’ouvre sous le mail, et part', async () => {
      const partie = vi.fn();
      const envoyee = redactionMail({ etat: 'a_envoyer', corps: 'Bonjour' });
      vi.mocked(envoyerRedaction).mockResolvedValue(envoyee);
      render(ecran({ envois: envoisMail({ partie }) }));
      fireEvent.click(await screen.findByRole('button', { name: 'Répondre' }));
      const texte = await zone();
      await waitFor(() => expect(document.activeElement).toBe(texte));
      expect(creerRedaction).toHaveBeenCalledWith('demo', 'repondre', 'm1');
      expect(screen.queryByRole('button', { name: 'Répondre' })).toBeNull();
      (await zone()).innerHTML = 'Bonjour';
      fireEvent.input(await zone());
      fireEvent.click(screen.getByRole('button', { name: 'Envoyer' }));
      await waitFor(() => expect(partie).toHaveBeenCalledWith(envoyee));
      expect(screen.queryByRole('textbox', { name: 'Texte du mail' })).toBeNull();
      expect(screen.getByText('Envoi en cours')).toBeTruthy();
    });

    it('à tous seulement s’il y a quelqu’un d’autre, aussi au clavier', async () => {
      const { unmount } = render(ecran());
      await screen.findByRole('button', { name: 'Répondre' });
      expect(screen.queryByRole('button', { name: 'Répondre à tous' })).toBeNull();
      unmount();
      vi.mocked(fetchConversation).mockResolvedValue(deux());
      render(ecran());
      await screen.findByRole('button', { name: 'Répondre à tous' });
      fireEvent.keyDown(document.body, { key: 'a' });
      await zone();
      expect(creerRedaction).toHaveBeenLastCalledWith('demo', 'tous', 'm1');
      // Une réponse est ouverte : la touche ne la remplace pas.
      fireEvent.keyDown(document.body, { key: 'f' });
      expect(creerRedaction).toHaveBeenCalledTimes(1);
    });

    it('retrouve une réponse commencée, et la laisse refermée si on la referme', async () => {
      vi.mocked(fetchConversation).mockResolvedValue(
        conversation({ redactions: [redactionMail({ corps: 'Déjà écrit' })] }),
      );
      const { rerender } = render(ecran());
      expect((await zone()).textContent).toBe('Déjà écrit');
      expect(document.activeElement).not.toBe(await zone());
      fireEvent.keyDown(await zone(), { key: 'Escape' });
      expect(screen.queryByRole('textbox', { name: 'Texte du mail' })).toBeNull();
      rerender(ecran({ tour: 1 }));
      await waitFor(() => expect(fetchConversation).toHaveBeenCalledTimes(2));
      fireEvent.click(await screen.findByRole('button', { name: 'Reprendre ma réponse' }));
      expect((await zone()).textContent).toBe('Déjà écrit');
    });

    it('ne perd pas ce qui s’écrit quand la conversation se relit', async () => {
      const { rerender } = render(ecran());
      fireEvent.click(await screen.findByRole('button', { name: 'Répondre' }));
      (await zone()).innerHTML = 'En train d’écrire';
      fireEvent.input(await zone());
      vi.mocked(fetchConversation).mockResolvedValue(
        conversation({ redactions: [redactionMail({ corps: '' })] }),
      );
      rerender(ecran({ tour: 1 }));
      await waitFor(() => expect(fetchConversation).toHaveBeenCalledTimes(2));
      expect((await zone()).textContent).toBe('En train d’écrire');
    });

    it('montre un envoi programmé, à modifier avant qu’il parte', async () => {
      const annuler = vi.fn(() => Promise.resolve());
      const r = redactionMail({
        etat: 'a_envoyer',
        corps: 'Bonjour',
        envoyerLe: new Date(Date.now() + 86_400_000).toISOString(),
      });
      vi.mocked(fetchConversation).mockResolvedValue(conversation({ redactions: [r] }));
      render(ecran({ envois: envoisMail({ annuler }) }));
      expect(await screen.findByText(/^Partira demain à/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Modifier avant l’envoi' }));
      expect(annuler).toHaveBeenCalledWith(r);
    });

    it('après une coupure, demande si le mail est parti', async () => {
      const r = redactionMail({ etat: 'a_verifier', erreur: 'La connexion a été coupée.' });
      vi.mocked(fetchConversation).mockResolvedValue(conversation({ redactions: [r] }));
      vi.mocked(trancherEnvoi).mockResolvedValue(redactionMail({ corps: 'À renvoyer' }));
      render(ecran());
      expect((await screen.findByRole('alert')).textContent).toContain(
        'La connexion a été coupée.',
      );
      fireEvent.click(screen.getByRole('button', { name: 'Il n’est pas parti, le reprendre' }));
      expect((await zone()).textContent).toBe('À renvoyer');
      expect(trancherEnvoi).toHaveBeenCalledWith('demo', 'r1', false);
    });

    it('dit à qui le mail n’est pas arrivé, jusqu’à ce que ce soit lu', async () => {
      const erreur = 'Parti, sauf pour lea@acme.example : adresse refusée.';
      const r = redactionMail({ etat: 'envoye', erreur });
      vi.mocked(fetchConversation).mockResolvedValue(conversation({ redactions: [r] }));
      vi.mocked(trancherEnvoi).mockResolvedValue({ ...r, erreur: null });
      render(ecran());
      expect((await screen.findByRole('alert')).textContent).toContain(erreur);
      fireEvent.click(screen.getByRole('button', { name: 'Compris' }));
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
      expect(trancherEnvoi).toHaveBeenCalledWith('demo', 'r1', true);
    });

    it('rouvre la réponse dont l’envoi vient d’être annulé', async () => {
      const repris = vi.fn();
      const reprise = redactionMail({ id: 'r9', corps: 'Annulé' });
      render(ecran({ envois: envoisMail({ reprise, repris }) }));
      expect((await zone()).textContent).toBe('Annulé');
      expect(repris).toHaveBeenCalled();
    });

    it('dit que la réponse ne s’ouvre pas', async () => {
      vi.mocked(creerRedaction).mockRejectedValue(new Error('coupé'));
      render(ecran());
      fireEvent.click(await screen.findByRole('button', { name: 'Répondre' }));
      expect((await screen.findByRole('alert')).textContent).toContain('ne s’ouvre pas');
    });

    it('un brouillon de Gmail se finit dans Gmail', async () => {
      vi.mocked(fetchConversation).mockResolvedValue(
        conversation({ messages: [messageMail('m1'), messageMail('m2', { brouillon: true })] }),
      );
      render(ecran());
      const lien = await screen.findByRole('link', { name: /Finir le brouillon dans Gmail/ });
      expect(lien.getAttribute('href')).toBe('https://mail.google.com/mail/#all/f1');
      fireEvent.click(screen.getByRole('button', { name: 'Répondre' }));
      await zone();
      expect(creerRedaction).toHaveBeenCalledWith('demo', 'repondre', 'm1');
    });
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
      await screen.findByText('Ce mail est très long : la fin n’est pas copiée ici.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: /Paul Fictif/ }).textContent).toContain(
      'paul@acme.example, à moi, copie à Léa Fictive',
    );
  });

  describe('classer', () => {
    const faire = vi.fn(() => Promise.resolve(true));
    const gestes = gestesMail({ faire });
    const b = ligneMail('b', { objet: 'Étude du site' });
    const barre = () => within(document.querySelector<HTMLElement>('.mails-outils')!);
    const presser = (nom: string) => fireEvent.click(barre().getByRole('button', { name: nom }));
    const demandes = () =>
      vi
        .mocked(faire)
        .mock.calls.map((x: unknown[]) => [
          (x[0] as { id: string }[]).map((l) => l.id),
          x[1],
          x[2],
        ]);
    const ouvrir = async (p: Props = {}) => {
      const rendu = render(ecran({ gestes, ...p }));
      await screen.findByRole('heading', { name: 'Étude du site' });
      return rendu;
    };
    beforeEach(() => faire.mockClear().mockResolvedValue(true));

    it('ouvrir un mail le marque lu, une seule fois et sans rien dire', async () => {
      vi.mocked(fetchConversation).mockResolvedValue(
        conversation({ ligne: { ...b, nonLu: true } }),
      );
      const { rerender } = await ouvrir();
      expect(demandes()).toEqual([[['b'], { geste: 'lu' }, true]]);
      // Relue avant que le serveur ne l'ait noté : on ne redemande pas.
      rerender(ecran({ gestes, tour: 1 }));
      await waitFor(() => expect(fetchConversation).toHaveBeenCalledTimes(2));
      expect(faire).toHaveBeenCalledTimes(1);
      // Un nouveau mail arrive sous les yeux : lui aussi est lu.
      vi.mocked(fetchConversation).mockResolvedValue(
        conversation({ ligne: { ...b, nonLu: true, dernierLe: '2026-12-02T09:00:00.000Z' } }),
      );
      rerender(ecran({ gestes, tour: 2 }));
      await waitFor(() => expect(faire).toHaveBeenCalledTimes(2));
    });

    it('sur Gmail, ne marque rien et n’offre que l’attente', async () => {
      vi.mocked(fetchConversation).mockResolvedValue(
        conversation({ ligne: { ...b, nonLu: true, suivi: true } }),
      );
      await ouvrir({ possible: false });
      expect(faire).not.toHaveBeenCalled();
      expect(barre().queryByRole('button', { name: 'Archiver' })).toBeNull();
      expect(barre().getByRole('button', { name: 'Mettre en attente' })).toBeTruthy();
      expect(screen.getByText('Suivi')).toBeTruthy();
    });

    it.each([
      ['Archiver', { geste: 'archiver' }],
      ['Mettre à la corbeille', { geste: 'corbeille' }],
    ])('%s passe à la conversation suivante', async (nom, geste) => {
      await ouvrir();
      presser(nom);
      expect(demandes()).toEqual([[['b'], geste, undefined]]);
      expect(location.hash).toBe('#/demo/messages/mail/c');
    });

    it('mène à un filtre sur la personne qui écrit, jamais sur soi', async () => {
      const onFiltrer = vi.fn();
      vi.mocked(fetchConversation).mockResolvedValue(
        conversation({
          messages: [
            messageMail('m1'),
            messageMail('m2', { deMoi: true, de: { nom: 'Moi', adresse: 'moi@exemple.example' } }),
          ],
        }),
      );
      const { unmount } = await ouvrir({ onFiltrer });
      presser('Autres actions');
      fireEvent.click(screen.getByRole('button', { name: /^Filtrer les mails de Paul Fictif/ }));
      expect(onFiltrer).toHaveBeenCalledWith('paul@acme.example');
      unmount();
      await ouvrir({ onFiltrer, possible: false });
      presser('Autres actions');
      expect(screen.queryByRole('button', { name: /^Filtrer/ })).toBeNull();
    });

    it('la dernière rangée ramène à la liste, comme « non lu »', async () => {
      const { unmount } = await ouvrir({ ordre: [ligneMail('a'), ligneMail('b')] });
      fireEvent.keyDown(document.body, { key: 'e' });
      expect(location.hash).toBe('#/demo/messages/onglet/mails?vue=suivis');
      unmount();
      location.hash = '#/demo/messages/mail/b';
      await ouvrir();
      fireEvent.keyDown(document.body, { key: 'U', shiftKey: true });
      expect(demandes().at(-1)).toEqual([['b'], { geste: 'non_lu' }, undefined]);
      expect(location.hash).toBe('#/demo/messages/onglet/mails?vue=suivis');
    });

    it('suit et pose un libellé sans quitter la conversation, et se corrige si c’est refusé', async () => {
      const libelles = [libelleMail('l1', 'Banque')];
      await ouvrir({ libelles });
      fireEvent.click(screen.getByRole('button', { name: 'Suivre' }));
      expect(screen.getByRole('button', { name: 'Ne plus suivre' })).toBeTruthy();
      fireEvent.keyDown(document.body, { key: 'l' });
      faire.mockResolvedValue(false);
      fireEvent.click(screen.getByRole('checkbox', { name: 'Banque' }));
      fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));
      expect(document.querySelector('.mails-fil .mails-etiquette')?.textContent).toBe('Banque');
      expect(location.hash).toBe('#/demo/messages/mail/b');
      await waitFor(() => expect(document.querySelector('.mails-fil .mails-etiquette')).toBeNull());
    });

    it('sortie de la liste par sa lecture, elle garde sa place entre ses voisines', async () => {
      const { rerender } = await ouvrir();
      rerender(ecran({ gestes, ordre: [ligneMail('a'), ligneMail('c')] }));
      fireEvent.keyDown(document.body, { key: 'j' });
      expect(location.hash).toBe('#/demo/messages/mail/c');
      fireEvent.click(screen.getByRole('button', { name: 'Conversation précédente' }));
      expect(location.hash).toBe('#/demo/messages/mail/a');
    });

    it('dit quand revient une conversation en attente', async () => {
      const attente = new Date(Date.now() + 86_400_000).toISOString();
      vi.mocked(fetchConversation).mockResolvedValue(conversation({ ligne: { ...b, attente } }));
      await ouvrir();
      expect(screen.getByText(/^En attente, revient demain/)).toBeTruthy();
      presser('Remettre dans la boîte de réception');
      expect(demandes()).toEqual([[['b'], { geste: 'boite' }, undefined]]);
      expect(screen.queryByText(/^En attente/)).toBeNull();
    });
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
