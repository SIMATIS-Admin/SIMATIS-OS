// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../messages.js', () => ({
  fetchEtatBoite: vi.fn(),
  fetchColonneMails: vi.fn(),
  fetchPageMails: vi.fn(),
  actualiserBoite: vi.fn(() => Promise.resolve({})),
  creerRedaction: vi.fn(),
  modifierRedaction: vi.fn(),
  supprimerRedaction: vi.fn(),
  retirerSiVide: vi.fn(),
  envoyerRedaction: vi.fn(),
  annulerEnvoi: vi.fn(),
  fetchRedaction: vi.fn(),
  fetchRedactions: vi.fn(),
  chercherPersonnes: vi.fn(() => Promise.resolve([])),
}));
vi.mock('../../../api.js', async (reel) => ({
  ...(await reel<typeof import('../../../api.js')>()),
  fetchSignatures: vi.fn(() => Promise.resolve([])),
}));
vi.mock('../Lecture.js', () => ({ Lecture: ({ id }: { id: string }) => <p>Lecture de {id}</p> }));

import { ApiError, fetchSignatures } from '../../../api.js';
import {
  annulerEnvoi,
  creerRedaction,
  envoyerRedaction,
  fetchColonneMails,
  fetchEtatBoite,
  fetchPageMails,
  fetchRedaction,
  fetchRedactions,
  modifierRedaction,
  retirerSiVide,
  supprimerRedaction,
  type RedactionMail,
} from '../../../messages.js';
import { boiteCopiee, colonneMails, ligneMail, redactionMail, signatureMail } from '../essais.js';
import { Mails } from '../Mails.js';
import { useBoite } from '../useBoite.js';

let n = 0;
const neuve = (plus: Partial<RedactionMail> = {}) =>
  redactionMail({
    id: `n${++n}`,
    mode: 'nouveau',
    conversation: null,
    source: null,
    a: [],
    objet: '',
    citation: '',
    ...plus,
  });
const paul = { nom: 'Paul Fictif', adresse: 'paul@acme.example' };
const dans = (ms: number) => new Date(Date.now() + ms).toISOString();
type Props = Partial<Omit<Parameters<typeof Mails>[0], 'boite'>>;
function Ecran(p: Props) {
  const boite = useBoite('demo', true);
  return <Mails slug="demo" vue="boite" q="" {...p} boite={boite} />;
}
const passer = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const ouvrir = async (p: Props = {}) => {
  const rendu = render(<Ecran {...p} />);
  await passer(0);
  await passer(0);
  return rendu;
};
const bouton = (nom: string | RegExp) => screen.getByRole('button', { name: nom });
const annonce = () => document.querySelector('.mails-annonces')?.textContent;
const fenetre = () => screen.queryByRole('region', { name: 'Nouveau mail' });

describe('Écrire depuis les Mails', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.setItem('simatis.mails.classer-dans-gmail', 'vu');
    location.hash = '#/demo/messages/onglet/mails';
    vi.mocked(fetchEtatBoite).mockReset().mockResolvedValue(boiteCopiee());
    vi.mocked(fetchColonneMails).mockReset().mockResolvedValue(colonneMails());
    vi.mocked(fetchPageMails)
      .mockReset()
      .mockResolvedValue({
        revenues: [],
        aRepondre: [],
        lignes: ['b', 'c'].map((id) => ligneMail(id)),
        suite: null,
      });
    vi.mocked(fetchRedactions).mockReset().mockResolvedValue([]);
    vi.mocked(fetchRedaction).mockReset();
    vi.mocked(annulerEnvoi).mockReset();
    vi.mocked(envoyerRedaction).mockReset();
    vi.mocked(modifierRedaction).mockReset().mockResolvedValue(redactionMail());
    vi.mocked(supprimerRedaction).mockReset().mockResolvedValue({});
    vi.mocked(retirerSiVide).mockReset().mockResolvedValue({});
    vi.mocked(creerRedaction).mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const partir = async (envoyee: RedactionMail) => {
    vi.mocked(creerRedaction).mockResolvedValue(
      neuve({ id: envoyee.id, a: [paul], objet: 'Point', corps: 'Bonjour' }),
    );
    vi.mocked(envoyerRedaction).mockResolvedValue(envoyee);
    await ouvrir();
    fireEvent.keyDown(document.body, { key: 'c' });
    await passer(0);
    expect(fenetre()).not.toBeNull();
    fireEvent.click(bouton('Envoyer'));
    await passer(0);
    expect(fenetre()).toBeNull();
  };

  it('compte dix secondes pour annuler, puis dit que le mail est parti', async () => {
    const r = neuve({ etat: 'a_envoyer', a: [paul], envoyerLe: dans(10_000) });
    await partir(r);
    expect(annonce()).toContain('Envoi dans 10 s');
    await passer(3_000);
    expect(annonce()).toContain('Envoi dans 7 s');
    expect(fetchRedaction).not.toHaveBeenCalled();
    vi.mocked(fetchRedaction).mockResolvedValue({ ...r, etat: 'envoi' });
    await passer(8_000);
    expect(annonce()).toContain('Envoi en cours');
    expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
    vi.mocked(fetchRedaction).mockRejectedValue(new ApiError('Introuvable', 404, {}));
    await passer(1_000);
    expect(annonce()).toContain('Mail envoyé');
    await passer(10_000);
    expect(annonce()).toBe('');
  });

  it('annule l’envoi et rouvre le mail', async () => {
    const r = neuve({ etat: 'a_envoyer', a: [paul], envoyerLe: dans(10_000) });
    await partir(r);
    vi.mocked(annulerEnvoi).mockResolvedValue({ ...r, etat: 'brouillon', corps: 'Bonjour' });
    fireEvent.keyDown(document.body, { key: 'z' });
    await passer(0);
    expect(within(fenetre()!).getByRole('textbox', { name: 'Texte du mail' }).textContent).toBe(
      'Bonjour',
    );
    await passer(20_000);
    expect(fetchRedaction).not.toHaveBeenCalled();
  });

  it('dit qu’il est trop tard pour annuler', async () => {
    await partir(neuve({ etat: 'a_envoyer', a: [paul], envoyerLe: dans(10_000) }));
    vi.mocked(annulerEnvoi).mockRejectedValue(
      new ApiError('Trop tard : ce mail est déjà parti.', 409, {}),
    );
    fireEvent.click(bouton('Annuler'));
    await passer(0);
    expect(screen.getByRole('alert').textContent).toBe('Trop tard : ce mail est déjà parti.');
  });

  it('garde à l’écran un mail qui n’est pas parti', async () => {
    const r = neuve({ etat: 'a_envoyer', a: [paul], envoyerLe: dans(1_000) });
    vi.mocked(fetchRedaction).mockResolvedValue({
      ...r,
      etat: 'echec',
      erreur: 'Le serveur a refusé cette adresse.',
    });
    await partir(r);
    await passer(3_000);
    expect(screen.getByRole('alert').textContent).toBe(
      'Votre mail à Paul Fictif n’est pas parti. Le serveur a refusé cette adresse.',
    );
    await passer(60_000);
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it.each([
    [
      'brouillon',
      'Les envois réels sont coupés.',
      'n’est pas parti. Les envois réels sont coupés.',
    ],
    ['envoye', 'Parti, sauf pour a@b.example.', 'Parti, sauf pour a@b.example.'],
  ] as const)(
    'ne laisse pas passer un envoi « %s » avec une réserve',
    async (etat, erreur, dit) => {
      const r = neuve({ etat: 'a_envoyer', a: [paul], envoyerLe: dans(1_000) });
      vi.mocked(fetchRedaction).mockResolvedValue({ ...r, etat, erreur });
      await partir(r);
      await passer(3_000);
      expect(screen.getByRole('alert').textContent).toContain(dit);
    },
  );

  it('annonce un envoi programmé sans le suivre', async () => {
    await partir(neuve({ etat: 'a_envoyer', a: [paul], envoyerLe: dans(86_400_000) }));
    expect(annonce()).toContain('Partira demain');
    await passer(5_000);
    expect(fetchRedaction).not.toHaveBeenCalled();
  });

  it('ne supprime un brouillon qu’à la fin de l’annonce', async () => {
    const r = neuve({ a: [paul], corps: 'Bonjour' });
    vi.mocked(creerRedaction).mockResolvedValue(r);
    await ouvrir();
    fireEvent.click(screen.getAllByRole('button', { name: 'Nouveau mail' })[0]!);
    await passer(0);
    fireEvent.click(bouton('Supprimer le brouillon'));
    expect(fenetre()).toBeNull();
    await passer(3_000);
    expect(supprimerRedaction).not.toHaveBeenCalled();
    fireEvent.click(bouton('Annuler'));
    await passer(0);
    expect(within(fenetre()!).getByRole('textbox', { name: 'Texte du mail' }).textContent).toBe(
      'Bonjour',
    );
    await passer(20_000);
    expect(supprimerRedaction).not.toHaveBeenCalled();
    fireEvent.click(bouton('Supprimer le brouillon'));
    await passer(10_000);
    expect(vi.mocked(supprimerRedaction).mock.calls).toEqual([['demo', r.id]]);
  });

  it('remontre un brouillon fermé vide ici, mais écrit sur un autre écran', async () => {
    const r = neuve();
    vi.mocked(creerRedaction).mockResolvedValue(r);
    await ouvrir({ vue: 'brouillons' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Nouveau mail' })[0]!);
    await passer(0);
    vi.mocked(retirerSiVide).mockRejectedValue(
      new ApiError('Modifié ailleurs.', 409, { ailleurs: true }),
    );
    vi.mocked(fetchRedactions).mockResolvedValue([
      { ...r, a: [paul], objet: 'Écrit au téléphone', corps: 'Bonjour' },
    ]);
    fireEvent.click(bouton('Garder et fermer'));
    await passer(1_000);
    expect(vi.mocked(retirerSiVide).mock.calls).toEqual([['demo', r.id]]);
    expect(supprimerRedaction).not.toHaveBeenCalled();
    expect(bouton(/Écrit au téléphone/)).toBeTruthy();
  });

  it('range à part ce qui est à finir et ce qui est programmé', async () => {
    const finir = neuve({ a: [paul], objet: 'À finir', corps: '<p>Bonjour <b>Paul</b></p>' });
    const plusTard = neuve({
      a: [paul],
      objet: 'Plus tard',
      etat: 'a_envoyer',
      envoyerLe: dans(86_400_000),
    });
    const reponse = redactionMail({ id: 'x1', conversation: 'b', corps: 'Réponse' });
    const prete = redactionMail({ id: 'x2', conversation: 'c', corps: 'Prête', claude: true });
    vi.mocked(fetchRedactions).mockResolvedValue([finir, plusTard, reponse, prete]);
    const { rerender } = await ouvrir();
    expect(screen.getByRole('link', { name: /Objet b/ }).textContent).toContain('Brouillon');
    const c = screen.getByRole('link', { name: /Objet c/ }).textContent;
    expect(c).toContain('Réponse prête');
    expect(c).not.toContain('Brouillon');
    expect(screen.queryByText('À finir')).toBeNull();
    rerender(<Ecran vue="brouillons" />);
    await passer(0);
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'À finir 2',
      'Écrites par Claude 1',
      'Programmés 1',
      'Dans votre boîte',
    ]);
    expect(bouton(/Plus tard/).textContent).toMatch(/demain à \d/);
    fireEvent.click(bouton(/À finir.*Bonjour Paul/));
    expect(fenetre()).not.toBeNull();
    fireEvent.click(bouton(/Réponse/));
    expect(location.hash).toBe('#/demo/messages/mail/b');
  });

  it('rouvre la fenêtre réduite, avec ce qui vient d’être écrit', async () => {
    const r = neuve({ a: [paul], objet: 'Point' });
    vi.mocked(fetchRedactions).mockResolvedValue([r]);
    await ouvrir({ vue: 'brouillons' });
    fireEvent.click(bouton(/À : Paul Fictif/));
    const texte = within(fenetre()!).getByRole('textbox', { name: 'Texte du mail' });
    texte.innerHTML = 'À peine écrit';
    fireEvent.input(texte);
    fireEvent.click(bouton('Réduire'));
    expect(fenetre()!.className).toContain('reduite');
    fireEvent.click(bouton(/À : Paul Fictif/));
    expect(fenetre()!.className).toContain('normale');
    expect(texte.isConnected).toBe(true);
    expect(texte.textContent).toBe('À peine écrit');
  });

  it('ouvre les signatures depuis la colonne', async () => {
    vi.mocked(fetchSignatures).mockResolvedValue([signatureMail('s1', 'Siège')]);
    await ouvrir();
    fireEvent.click(bouton('Signatures'));
    await passer(0);
    const boite = within(screen.getByRole('dialog', { name: 'Signatures' }));
    expect(boite.getByLabelText<HTMLInputElement>('Nom').value).toBe('Siège');
    fireEvent.click(boite.getByRole('button', { name: 'Terminé' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('dit que le nouveau mail ne s’ouvre pas', async () => {
    vi.mocked(creerRedaction).mockRejectedValue(new Error('coupé'));
    await ouvrir();
    fireEvent.keyDown(document.body, { key: 'c' });
    await passer(0);
    expect(screen.getByRole('alert').textContent).toContain('ne s’ouvre pas');
  });

  it('dans Brouillons, dit depuis quand un mail commencé attend', async () => {
    const ilYA = (jours: number) => new Date(Date.now() - jours * 86_400_000).toISOString();
    vi.mocked(fetchRedactions).mockResolvedValue([
      redactionMail({ id: 'v', objet: 'Ancien', modifieLe: ilYA(6) }),
      redactionMail({ id: 'n', objet: 'Récent', modifieLe: ilYA(1) }),
      redactionMail({ id: 'c', objet: 'De Claude', modifieLe: ilYA(6), claude: true }),
      redactionMail({
        id: 'p',
        objet: 'Programmé',
        modifieLe: ilYA(9),
        etat: 'a_envoyer',
        envoyerLe: ilYA(-3),
      }),
    ]);
    vi.mocked(fetchPageMails).mockResolvedValue({
      revenues: [],
      aRepondre: [],
      lignes: [ligneMail('g', { objet: 'De Gmail', brouillonLe: ilYA(5) })],
      suite: null,
    });
    await ouvrir({ vue: 'brouillons' });
    const ligne = (objet: string) => screen.getByText(objet).closest('li')!;
    expect(ligne('Ancien').textContent).toContain('Laissé depuis 6 jours');
    expect(ligne('De Gmail').textContent).toContain('Laissé depuis 5 jours');
    expect(ligne('Récent').textContent).not.toContain('Laissé');
    // Écrit par Claude : Marc ne l'a jamais commencé.
    expect(ligne('De Claude').textContent).not.toContain('Laissé');
    expect(ligne('Programmé').textContent).not.toContain('Laissé');
  });
});
