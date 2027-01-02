// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../messages.js', () => ({
  modifierRedaction: vi.fn(),
  retirerSiVide: vi.fn(),
  fetchRedaction: vi.fn(),
  envoyerRedaction: vi.fn(),
  creerRedaction: vi.fn(),
  deplacerRedaction: vi.fn(),
  joindrePiece: vi.fn(),
  retirerPiece: vi.fn(),
  chercherPersonnes: vi.fn(),
}));

import { ApiError } from '../../../api.js';
import {
  chercherPersonnes,
  creerRedaction,
  deplacerRedaction,
  envoyerRedaction,
  fetchRedaction,
  joindrePiece,
  modifierRedaction,
  retirerPiece,
  retirerSiVide,
  type RedactionMail,
} from '../../../messages.js';
import { redactionMail, signatureMail } from '../essais.js';
import { Redaction } from './Redaction.js';

const modifier = vi.mocked(modifierRedaction);
const envoyer = vi.mocked(envoyerRedaction);
const onPartie = vi.fn();
const onJeter = vi.fn();
const onFermer = vi.fn();
const commande = vi.fn();
let n = 0;
// La version des mails d'essai.
const VU = redactionMail().modifieLe;

type Props = Partial<Parameters<typeof Redaction>[0]>;
const ouvrir = (r: Partial<RedactionMail> = {}, p: Props = {}) =>
  render(
    <Redaction
      slug="demo"
      depart={redactionMail({ id: `r${++n}`, ...r })}
      forme="reponse"
      moi="moi@exemple.example"
      signatures={[]}
      onPartie={onPartie}
      onJeter={onJeter}
      onFermer={onFermer}
      {...p}
    />,
  );
const nouveau = (r: Partial<RedactionMail> = {}, p: Props = {}) =>
  ouvrir(
    { mode: 'nouveau', a: [], objet: '', citation: '', conversation: null, source: null, ...r },
    { forme: 'fenetre', ...p },
  );
const texte = () => screen.getByRole('textbox', { name: 'Texte du mail' });
const ecrire = (html: string) => {
  texte().innerHTML = html;
  fireEvent.input(texte());
};
const champ = (nom: string) => screen.getByRole<HTMLInputElement>('combobox', { name: nom });
const taper = (nom: string, valeur: string) =>
  fireEvent.change(champ(nom), { target: { value: valeur } });
const bouton = (nom: string | RegExp) => screen.getByRole('button', { name: nom });
const dernieresAdresses = () => modifier.mock.calls.at(-1)?.[2].a?.map((x) => x.adresse);

beforeEach(() => {
  modifier.mockReset().mockResolvedValue(redactionMail());
  envoyer.mockReset().mockResolvedValue(redactionMail({ etat: 'a_envoyer' }));
  vi.mocked(chercherPersonnes).mockReset().mockResolvedValue([]);
  vi.mocked(retirerSiVide).mockReset().mockResolvedValue({});
  vi.mocked(fetchRedaction).mockReset();
  for (const f of [onPartie, onJeter, onFermer, commande]) f.mockReset();
  // jsdom n'a pas l'édition de texte du navigateur.
  document.execCommand = commande;
});
afterEach(cleanup);

describe('Répondre', () => {
  it('avec plusieurs boîtes, dit pour qui l’on écrit, avant et sur le bouton', async () => {
    envoyer.mockResolvedValue(redactionMail({ etat: 'a_envoyer' }));
    ouvrir(
      {},
      { slug: 'acme', moi: 'moi@acme.example', pour: { nom: 'Acme', couleur: '#7a4fbf' } },
    );
    expect(screen.getByText(/Vous écrivez pour/).textContent).toContain('Acme moi@acme.example');
    expect(screen.getByRole('group').style.getPropertyValue('--boite')).toBe('#7a4fbf');
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer pour Acme' }));
    await waitFor(() => expect(envoyer.mock.lastCall?.[0]).toBe('acme'));
    cleanup();
    ouvrir();
    expect(screen.queryByText(/Vous écrivez pour/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Envoyer' })).toBeTruthy();
  });

  describe('choisir la boîte d’envoi', () => {
    const onPassee = vi.fn();
    const choix = {
      pour: { nom: 'Siège', couleur: '#41a594' },
      passage: {
        ici: 'demo',
        boites: [
          { slug: 'demo', nom: 'Siège' },
          { slug: 'acme', nom: 'Acme' },
        ],
        onPassee,
      },
    };
    const boite = () => screen.getByLabelText<HTMLSelectElement>('Vous écrivez pour');

    it('garde d’abord ce qui vient d’être écrit, puis passe le mail dans l’autre boîte', async () => {
      modifier
        .mockReset()
        .mockResolvedValue(redactionMail({ modifieLe: '2026-12-01T10:05:00.000Z' }));
      const passe = redactionMail({ id: 'neuf', mode: 'nouveau', boite: 'acme' });
      vi.mocked(deplacerRedaction).mockReset().mockResolvedValue(passe);
      nouveau({}, choix);
      expect([...boite().options].map((o) => o.text)).toEqual(['Siège', 'Acme']);
      fireEvent.change(screen.getByLabelText('Objet'), { target: { value: 'Point du mois' } });
      fireEvent.change(boite(), { target: { value: 'acme' } });
      await waitFor(() => expect(onPassee).toHaveBeenCalledWith(passe));
      expect(modifier).toHaveBeenCalledWith('demo', `r${n}`, { objet: 'Point du mois' }, VU);
      expect(deplacerRedaction).toHaveBeenCalledExactlyOnceWith(
        'demo',
        `r${n}`,
        { de: 'demo', vers: 'acme' },
        '2026-12-01T10:05:00.000Z',
      );
      expect(modifier.mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(deplacerRedaction).mock.invocationCallOrder[0]!,
      );
    });

    it('un refus se dit, et le mail reste écrit pour la même boîte', async () => {
      onPassee.mockReset();
      vi.mocked(deplacerRedaction)
        .mockReset()
        .mockRejectedValue(new ApiError('Cet espace n’a pas de boîte copiée dans l’OS.', 409, {}));
      nouveau({ objet: 'Point du mois' }, choix);
      fireEvent.change(boite(), { target: { value: 'acme' } });
      expect((await screen.findByRole('alert')).textContent).toContain('pas de boîte copiée');
      expect(boite().value).toBe('demo');
      await waitFor(() => expect(document.activeElement).toBe(boite()));
      expect(screen.getByLabelText<HTMLInputElement>('Objet').value).toBe('Point du mois');
      expect(onPassee).not.toHaveBeenCalled();
    });

    it.each([
      ['coupé en route', new Error('coupure')],
      ['déjà passé', new ApiError('Ce mail n’existe plus.', 404, {})],
    ])('%s, il dit dans quels brouillons regarder', async (_, erreur) => {
      vi.mocked(deplacerRedaction).mockReset().mockRejectedValue(erreur);
      nouveau({ objet: 'Point du mois' }, choix);
      fireEvent.change(boite(), { target: { value: 'acme' } });
      expect((await screen.findByRole('alert')).textContent).toContain(
        'peut-être déjà dans les brouillons de la boîte Acme',
      );
    });

    it('un texte pas encore gardé ne change pas de boîte', async () => {
      modifier.mockReset().mockRejectedValue(new Error('coupure'));
      vi.mocked(deplacerRedaction).mockReset();
      nouveau({}, choix);
      fireEvent.change(screen.getByLabelText('Objet'), { target: { value: 'Point du mois' } });
      fireEvent.change(boite(), { target: { value: 'acme' } });
      expect((await screen.findByRole('alert')).textContent).toContain('Votre texte est là');
      expect(deplacerRedaction).not.toHaveBeenCalled();
    });

    it('une réponse part de la boîte qui a reçu le mail : rien à choisir', () => {
      ouvrir({}, choix);
      expect(screen.getByText(/Vous écrivez pour/)).toBeTruthy();
      expect(screen.queryByRole('combobox', { name: 'Vous écrivez pour' })).toBeNull();
    });
  });

  it('ouvre sur le texte, avec le nom de la personne et le mail cité replié', () => {
    ouvrir();
    expect(document.activeElement).toBe(texte());
    expect(bouton(/Réponse à Paul Fictif/)).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(document.querySelector('iframe')).toBeNull();
    fireEvent.click(bouton('Voir le mail cité'));
    expect(document.querySelector('iframe')?.getAttribute('srcdoc')).toContain('Texte cité');
    fireEvent.click(bouton('Retirer la citation'));
    expect(screen.queryByRole('button', { name: 'Voir le mail cité' })).toBeNull();
  });

  it('garde le texte, puis l’envoie avec ⌘ Entrée', async () => {
    ouvrir();
    ecrire('<div>Bonjour Paul</div>');
    expect(modifier).not.toHaveBeenCalled();
    fireEvent.keyDown(texte(), { key: 'Enter', metaKey: true });
    await waitFor(() => expect(onPartie).toHaveBeenCalledTimes(1));
    expect(modifier.mock.calls[0]?.[2]).toEqual({ corps: '<div>Bonjour Paul</div>' });
    expect(envoyer.mock.calls[0]?.slice(1)).toEqual([`r${n}`, {}, VU]);
  });

  it('dit avant l’envoi que les envois réels sont coupés', () => {
    const { unmount } = ouvrir();
    expect(screen.queryByText(/envois réels/)).toBeNull();
    unmount();
    ouvrir({}, { envoisReels: false });
    expect(
      screen.getByText(
        'Les envois réels sont coupés pour cet espace : ce mail ne partira pas, il restera en brouillon.',
      ),
    ).toBeTruthy();
  });

  it('n’envoie rien tant que le texte n’est pas gardé', async () => {
    modifier.mockRejectedValue(new Error('coupé'));
    ouvrir();
    ecrire('Bonjour');
    fireEvent.click(bouton('Envoyer'));
    expect((await screen.findByRole('alert')).textContent).toContain('Votre texte est là');
    expect(envoyer).not.toHaveBeenCalled();
    expect(texte().textContent).toBe('Bonjour');
    expect(screen.getByText('Pas encore gardé, nouvel essai…')).toBeTruthy();
  });

  it('dit qu’un autre écran a écrit, et montre la dernière version', async () => {
    modifier.mockRejectedValue(new ApiError('Modifié ailleurs.', 409, { ailleurs: true }));
    ouvrir({ corps: 'Bonjour' });
    ecrire('Bonjour Paul');
    fireEvent.click(bouton('Envoyer'));
    expect((await screen.findByRole('alert')).textContent).toContain('sur un autre écran');
    expect(envoyer).not.toHaveBeenCalled();
    // Le texte reste, à copier au besoin.
    expect(texte().textContent).toBe('Bonjour Paul');
    expect(bouton('Envoyer')).toHaveProperty('disabled', true);
    const autre = { id: `r${n}`, corps: 'Bonjour Léa', modifieLe: '2026-12-02T08:00:00.000Z' };
    vi.mocked(fetchRedaction).mockResolvedValue(redactionMail(autre));
    modifier.mockReset().mockResolvedValue(redactionMail(autre));
    fireEvent.click(bouton('Voir la dernière version'));
    await waitFor(() => expect(texte().textContent).toBe('Bonjour Léa'));
    expect(screen.queryByRole('alert')).toBeNull();
    ecrire('Bonjour Léa, merci');
    fireEvent.click(bouton('Envoyer'));
    await waitFor(() => expect(onPartie).toHaveBeenCalledTimes(1));
    expect(modifier.mock.calls[0]?.slice(2)).toEqual([
      { corps: 'Bonjour Léa, merci' },
      autre.modifieLe,
    ]);
  });

  it('n’envoie pas un texte que cet écran n’a pas montré', async () => {
    envoyer.mockRejectedValue(new ApiError('Modifié ailleurs.', 409, { ailleurs: true }));
    ouvrir({ corps: 'Bonjour' });
    fireEvent.click(bouton('Envoyer'));
    expect(await screen.findByRole('button', { name: 'Voir la dernière version' })).toBeTruthy();
    vi.mocked(fetchRedaction).mockResolvedValue(redactionMail({ etat: 'envoye' }));
    fireEvent.click(bouton('Voir la dernière version'));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('Ce mail est déjà parti'),
    );
  });

  it('demande confirmation pour un oubli, et oublie l’avertissement dès qu’on corrige', async () => {
    const oubli = 'Vous annoncez une pièce jointe, mais il n’y en a pas.';
    envoyer.mockRejectedValue(new ApiError(oubli, 409, { aConfirmer: [oubli] }));
    ouvrir();
    ecrire('Ci-joint le devis');
    fireEvent.click(bouton('Envoyer'));
    expect((await screen.findByRole('alert')).textContent).toBe(oubli);
    ecrire('Voici le devis');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(bouton('Envoyer'));
    fireEvent.click(await screen.findByRole('button', { name: 'Envoyer quand même' }));
    await waitFor(() => expect(envoyer).toHaveBeenCalledTimes(3));
    expect(envoyer.mock.calls.map((c) => c[2])).toEqual([{}, {}, { malgre: true }]);
  });

  it('montre pourquoi le serveur refuse', async () => {
    envoyer.mockRejectedValue(new ApiError('Une adresse est incomplète.', 409, {}));
    ouvrir({ corps: 'Bonjour' });
    fireEvent.click(bouton('Envoyer'));
    expect((await screen.findByRole('alert')).textContent).toBe('Une adresse est incomplète.');
  });

  it('passe à tous les destinataires d’un clic', async () => {
    const lea = { nom: 'Léa Essai', adresse: 'lea@acme.example' };
    vi.mocked(creerRedaction).mockResolvedValue(redactionMail({ mode: 'tous', cc: [lea] }));
    ouvrir({}, { plusieurs: true });
    fireEvent.click(bouton('Répondre à tous'));
    expect(
      await screen.findByRole('button', { name: /Réponse à Paul Fictif, Léa Essai/ }),
    ).toBeTruthy();
    expect(creerRedaction).toHaveBeenCalledWith('demo', 'tous', 'm1');
  });

  it('retire le brouillon resté vide, garde celui qui est commencé', async () => {
    ouvrir().unmount();
    const vide = `r${n}`;
    ouvrir({ corps: '<div>Bonjour</div>' }).unmount();
    await waitFor(() => expect(retirerSiVide).toHaveBeenCalledWith('demo', vide));
    expect(retirerSiVide).not.toHaveBeenCalledWith('demo', `r${n}`);
  });

  it('Échap ferme, la corbeille jette', () => {
    ouvrir({ corps: 'Bonjour' });
    fireEvent.keyDown(texte(), { key: 'Escape' });
    expect(onFermer.mock.calls[0]?.[0]).toMatchObject({ corps: 'Bonjour' });
    fireEvent.click(bouton('Supprimer le brouillon'));
    expect(onJeter.mock.calls[0]?.[0]).toMatchObject({ id: `r${n}`, corps: 'Bonjour' });
  });
});

describe('Destinataires', () => {
  it('change en pastilles ce qui se tape ou se colle', async () => {
    nouveau();
    expect(document.activeElement).toBe(champ('À'));
    taper('À', 'paul@acme.example');
    fireEvent.keyDown(champ('À'), { key: ',' });
    taper('À', 'zoe@bati.example');
    fireEvent.keyDown(champ('À'), { key: 'Enter' });
    fireEvent.paste(champ('À'), {
      clipboardData: { getData: () => 'Léa <lea@acme.example>; paul@acme.example' },
    });
    expect(bouton('Corriger Léa')).toBeTruthy();
    fireEvent.blur(champ('À'));
    await waitFor(() => expect(modifier).toHaveBeenCalled(), { timeout: 2_000 });
    expect(dernieresAdresses()).toEqual([
      'paul@acme.example',
      'zoe@bati.example',
      'lea@acme.example',
    ]);
    fireEvent.click(bouton('Retirer Léa'));
    fireEvent.keyDown(champ('À'), { key: 'Backspace' });
    expect(screen.queryByRole('button', { name: 'Corriger zoe@bati.example' })).toBeNull();
    expect(bouton('Corriger paul@acme.example')).toBeTruthy();
  });

  it('signale une adresse incomplète, et la rend pour la corriger', () => {
    nouveau();
    taper('À', 'paul@acme');
    fireEvent.blur(champ('À'));
    fireEvent.click(bouton('Corriger paul@acme, adresse incomplète'));
    expect(champ('À').value).toBe('paul@acme');
  });

  it('propose les personnes de la base, au clavier', async () => {
    vi.mocked(chercherPersonnes).mockResolvedValue([
      { nom: 'Paul Fictif', adresse: 'paul@acme.example', entreprise: 'Acme' },
      { nom: 'Pauline Essai', adresse: 'pauline@bati.example', entreprise: null },
    ]);
    nouveau();
    taper('À', 'pau');
    const liste = await screen.findByRole('listbox');
    await waitFor(() => expect(within(liste).getAllByRole('option')).toHaveLength(2));
    expect(within(liste).getAllByRole('option')[0]?.textContent).toContain('Acme');
    fireEvent.keyDown(champ('À'), { key: 'ArrowDown' });
    expect(within(liste).getAllByRole('option')[1]?.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(champ('À'), { key: 'Enter' });
    expect(bouton('Corriger Pauline Essai')).toBeTruthy();
    expect(champ('À').value).toBe('');
  });

  it('ouvre les copies à la demande', () => {
    nouveau();
    expect(screen.queryByRole('combobox', { name: 'Copie' })).toBeNull();
    fireEvent.click(bouton('Copie'));
    expect(document.activeElement).toBe(champ('Copie'));
    fireEvent.click(bouton('Copie cachée'));
    expect(champ('Copie cachée')).toBeTruthy();
  });

  it('envoie aussi l’adresse encore dans le champ', async () => {
    nouveau({ corps: 'Bonjour', objet: 'Point' });
    taper('À', 'paul@acme.example');
    fireEvent.keyDown(champ('À'), { key: 'Enter', metaKey: true });
    await waitFor(() => expect(envoyer).toHaveBeenCalled());
    expect(dernieresAdresses()).toEqual(['paul@acme.example']);
  });
});

describe('Texte, pièces et signature', () => {
  it('nettoie ce qui est collé', () => {
    ouvrir();
    const coller = (contenu: Record<string, string>, files: File[] = []) =>
      fireEvent.paste(texte(), {
        clipboardData: { files, getData: (type: string) => contenu[type] ?? '' },
      });
    coller({ 'text/html': '<p style="color:red">Un <b>texte</b></p>', 'text/plain': 'Un texte' });
    expect(commande).toHaveBeenLastCalledWith('insertHTML', false, '<p>Un <b>texte</b></p>');
    coller({ 'text/plain': 'Un <b>' });
    expect(commande).toHaveBeenLastCalledWith('insertText', false, 'Un <b>');
  });

  it('met en gras, en liste, et ajoute un lien', () => {
    ouvrir();
    fireEvent.click(bouton('Mise en forme'));
    fireEvent.click(bouton('Gras'));
    expect(commande).toHaveBeenLastCalledWith('bold', false, undefined);
    fireEvent.click(bouton('Liste'));
    expect(commande).toHaveBeenLastCalledWith('insertUnorderedList', false, undefined);
    fireEvent.click(bouton('Lien'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Adresse du lien' }), {
      target: { value: 'exemple.example' },
    });
    fireEvent.submit(screen.getByRole('textbox', { name: 'Adresse du lien' }).closest('form')!);
    expect(commande).toHaveBeenLastCalledWith(
      'insertHTML',
      false,
      '<a href="https://exemple.example">exemple.example</a>&nbsp;',
    );
  });

  it('joint un fichier déposé, le retire, et refuse ce qui est trop lourd', async () => {
    const piece = { id: 'p1', nom: 'devis.pdf', type: 'application/pdf', taille: 2_048 };
    vi.mocked(joindrePiece).mockResolvedValue(redactionMail({ pieces: [piece] }));
    vi.mocked(retirerPiece).mockResolvedValue(redactionMail());
    ouvrir({ corps: 'Bonjour' });
    const deposer = (f: File) =>
      fireEvent.drop(texte(), { dataTransfer: { files: [f], types: ['Files'] } });
    deposer(new File(['x'], 'devis.pdf', { type: 'application/pdf' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Retirer devis.pdf' }));
    await waitFor(() => expect(screen.queryByText('devis.pdf')).toBeNull());
    const lourd = new File(['x'], 'film.mov');
    Object.defineProperty(lourd, 'size', { value: 21 * 1024 * 1024 });
    deposer(lourd);
    expect((await screen.findByRole('alert')).textContent).toContain('dépassent 20 Mo');
    expect(joindrePiece).toHaveBeenCalledTimes(1);
  });

  it('montre la signature et en change', async () => {
    const signatures = [
      signatureMail('s1', 'Principale', { alt: 'Mes coordonnées' }),
      signatureMail('s2', 'Courte'),
    ];
    ouvrir({ corps: 'Bonjour', signature: 's1' }, { signatures });
    expect(screen.getByRole('img', { name: 'Mes coordonnées' }).getAttribute('width')).toBe('420');
    fireEvent.click(bouton('Changer de signature'));
    fireEvent.click(bouton('Sans signature'));
    expect(screen.queryByRole('img', { name: 'Mes coordonnées' })).toBeNull();
    await waitFor(() => expect(modifier.mock.calls.at(-1)?.[2]).toEqual({ signature: null }), {
      timeout: 2_000,
    });
  });

  it('programme un envoi', async () => {
    ouvrir({ corps: 'Bonjour' });
    fireEvent.click(bouton('Envoyer plus tard'));
    fireEvent.click(bouton(/Demain matin/));
    await waitFor(() => expect(onPartie).toHaveBeenCalled());
    const demain = new Date();
    demain.setDate(demain.getDate() + 1);
    demain.setHours(8, 0, 0, 0);
    expect(envoyer.mock.calls[0]?.[2]).toEqual({ le: demain.toISOString() });
  });

  it('dit pourquoi un mail n’est pas parti', () => {
    ouvrir({ corps: 'Bonjour', etat: 'echec', erreur: 'Gmail a refusé cette adresse.' });
    expect(screen.getByRole('alert').textContent).toBe('Gmail a refusé cette adresse.');
    ecrire('Bonjour Paul');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
