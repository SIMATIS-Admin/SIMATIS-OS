// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SignatureProspection } from '../../api.js';
import { signatureMail } from './essais.js';
import { Signatures } from './Signatures.js';

type Appel = { method: string; url: string; body: Record<string, unknown> | undefined };
let appels: Appel[] = [];
let signatures: SignatureProspection[] = [];
let refus: string | null = null;

// Le serveur fictif garde ce qu'on lui envoie, comme le vrai.
function faux(url: string, init?: { method?: string; body?: string }) {
  const method = init?.method ?? 'GET';
  const body = init?.body ? (JSON.parse(init.body) as Appel['body']) : undefined;
  appels.push({ method, url, body });
  const rendre = (r: unknown, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(r), { status }));
  if (method === 'GET') return rendre(signatures);
  if (refus) return rendre({ error: refus }, 400);
  const id = url.split('/signatures/')[1]?.split('/')[0];
  if (method === 'POST') {
    const s = signatureMail(`s${signatures.length + 1}`, String(body!.nom));
    signatures = [...signatures, s];
    return rendre(s, 201);
  }
  if (method === 'DELETE') signatures = signatures.filter((s) => s.id !== id);
  if (method === 'PATCH')
    signatures = signatures.map((s) => ({
      ...s,
      ...('defaut' in body! ? { defaut: s.id === id && body.defaut === true } : {}),
      ...('defautReponse' in body!
        ? { defautReponse: s.id === id && body.defautReponse === true }
        : {}),
      ...(s.id === id && !('defaut' in body!) && !('defautReponse' in body!) ? body : {}),
    }));
  return rendre({ ok: true });
}
const envoyes = (method: string) => appels.filter((a) => a.method === method).map((a) => a.body);
const fichier = (nom: string) =>
  new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], nom, { type: 'image/png' });
const champ = (nom: string | RegExp) => screen.getByLabelText<HTMLInputElement>(nom);
const saisir = (nom: string | RegExp, value: string) => {
  fireEvent.change(champ(nom), { target: { value } });
  fireEvent.blur(champ(nom));
};
const bouton = (nom: string | RegExp) => screen.getByRole('button', { name: nom });

describe('Signatures', () => {
  beforeEach(() => {
    appels = [];
    refus = null;
    signatures = [
      signatureMail('s1', 'Siège', { defaut: true, defautReponse: true, largeur: 480 }),
      signatureMail('s2', 'Réseau', { lien: 'https://reseau.example' }),
    ];
    vi.stubGlobal('fetch', vi.fn(faux));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const ouvrir = async () => {
    const onChange = vi.fn();
    const rendu = render(<Signatures slug="demo" onChange={onChange} />);
    await screen.findByLabelText('Nom');
    return { ...rendu, onChange };
  };

  it('montre la signature des nouveaux mails, telle qu’elle partira', async () => {
    await ouvrir();
    expect(champ('Nom').value).toBe('Siège');
    expect(bouton(/Siège/).textContent).toContain('Nouveaux mails et réponses');
    const apercu = screen.getByRole('img', { name: 'Aperçu de la signature Siège' });
    expect(apercu.getAttribute('width')).toBe('480');
    fireEvent.click(bouton(/Réseau/));
    expect(champ('Nom').value).toBe('Réseau');
    expect(champ(/Lien au clic/).value).toBe('https://reseau.example');
  });

  it('garde chaque réglage au fur et à mesure', async () => {
    const { onChange } = await ouvrir();
    saisir('Nom', 'Maison');
    await waitFor(() => expect(bouton(/Maison/)).toBeTruthy());
    saisir(/Lien au clic/, 'www.siege.example');
    await waitFor(() => expect(champ(/Lien au clic/).value).toBe('https://www.siege.example'));
    saisir(/Texte si l’image/, 'Marc, Siège');
    fireEvent.change(champ(/Largeur/), { target: { value: '300' } });
    expect(screen.getByRole('img', { name: /Aperçu/ }).getAttribute('width')).toBe('300');
    await waitFor(() =>
      expect(signatures[0]).toMatchObject({
        nom: 'Maison',
        lien: 'https://www.siege.example',
        alt: 'Marc, Siège',
        largeur: 300,
      }),
    );
    await waitFor(() =>
      expect(onChange.mock.calls.at(-1)?.[0]).toEqual([
        expect.objectContaining({ nom: 'Maison', largeur: 300 }),
        expect.objectContaining({ nom: 'Réseau' }),
      ]),
    );
  });

  it('garde un réglage en cours quand on ferme', async () => {
    const { unmount } = await ouvrir();
    fireEvent.change(champ('Nom'), { target: { value: 'Maison' } });
    fireEvent.change(champ(/Largeur/), { target: { value: '300' } });
    unmount();
    await waitFor(() => expect(envoyes('PATCH')).toEqual([{ nom: 'Maison', largeur: 300 }]));
  });

  it('dit pourquoi un réglage est refusé, sans effacer la saisie', async () => {
    await ouvrir();
    refus = 'Une signature s’appelle déjà « Réseau ».';
    saisir('Nom', 'Réseau');
    expect((await screen.findByRole('alert')).textContent).toContain('déjà « Réseau »');
    expect(champ('Nom').value).toBe('Réseau');
  });

  it('choisit la signature des nouveaux mails et celle des réponses', async () => {
    await ouvrir();
    fireEvent.change(champ('Pour une réponse'), { target: { value: 's2' } });
    await waitFor(() => expect(champ('Pour une réponse').value).toBe('s2'));
    expect(champ('Pour un nouveau mail').value).toBe('s1');
    fireEvent.change(champ('Pour un nouveau mail'), { target: { value: '' } });
    await waitFor(() => expect(champ('Pour un nouveau mail').value).toBe(''));
    expect(appels.filter((a) => a.method === 'PATCH')).toMatchObject([
      { url: '/api/i/demo/prospection/signatures/s2', body: { defautReponse: true } },
      { url: '/api/i/demo/prospection/signatures/s1', body: { defaut: false } },
    ]);
  });

  it('la première image ajoutée sert tout de suite partout', async () => {
    signatures = [];
    render(<Signatures slug="demo" />);
    expect(await screen.findByText(/partent sans signature/)).toBeTruthy();
    fireEvent.change(champ('Image à ajouter'), {
      target: { files: [fichier('ma_signature-2026.png')] },
    });
    await waitFor(() => expect(champ('Nom').value).toBe('ma signature 2026'));
    expect(envoyes('POST')[0]).toMatchObject({ typeMime: 'image/png', imageBase64: 'iVBORw==' });
    expect(envoyes('PATCH')).toEqual([{ defaut: true, defautReponse: true }]);
    expect(champ('Pour une réponse').value).toBe('s1');
  });

  it('une image de plus prend un nom libre et ne change pas les choix', async () => {
    await ouvrir();
    fireEvent.change(champ('Image à ajouter'), { target: { files: [fichier('Réseau.png')] } });
    await waitFor(() => expect(champ('Nom').value).toBe('Réseau 2'));
    expect(envoyes('PATCH')).toEqual([]);
  });

  it('remplace l’image et montre la nouvelle', async () => {
    await ouvrir();
    const src = () => screen.getByRole('img', { name: /Aperçu/ }).getAttribute('src');
    const avant = src();
    fireEvent.change(champ('Nouvelle image'), { target: { files: [fichier('autre.png')] } });
    await waitFor(() => expect(src()).not.toBe(avant));
    expect(envoyes('PUT')).toEqual([{ typeMime: 'image/png', imageBase64: 'iVBORw==' }]);
  });

  it('réduit une image trop large avant de l’envoyer', async () => {
    const toile = { largeur: 0, hauteur: 0 };
    vi.stubGlobal('createImageBitmap', () => Promise.resolve({ width: 3000, height: 900 }));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: (_i: unknown, _x: number, _y: number, l: number, h: number) =>
        Object.assign(toile, { largeur: l, hauteur: h }),
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((rendre, type) =>
      rendre(new Blob(['réduite'], { type: type ?? '' })),
    );
    await ouvrir();
    fireEvent.change(champ('Nouvelle image'), { target: { files: [fichier('large.png')] } });
    await waitFor(() => expect(envoyes('PUT')).toHaveLength(1));
    expect(toile).toEqual({ largeur: 1200, hauteur: 360 });
    expect(envoyes('PUT')[0]).toEqual({ typeMime: 'image/png', imageBase64: 'csOpZHVpdGU=' });
  });

  it('supprime après confirmation, puis montre une autre signature', async () => {
    await ouvrir();
    fireEvent.click(bouton('Supprimer'));
    expect(envoyes('DELETE')).toHaveLength(0);
    fireEvent.click(bouton('Garder'));
    fireEvent.click(bouton('Supprimer'));
    fireEvent.click(bouton('Supprimer « Siège »'));
    await waitFor(() => expect(champ('Nom').value).toBe('Réseau'));
    expect(envoyes('DELETE')).toHaveLength(1);
    // Une signature supprimée ne se réenregistre pas en partant.
    expect(envoyes('PATCH')).toEqual([]);
  });

  it('se relit après une coupure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValueOnce(new Error('coupé')).mockImplementation(faux),
    );
    render(<Signatures slug="demo" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByLabelText('Nom')).toBeTruthy();
  });
});
