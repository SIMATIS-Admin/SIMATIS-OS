// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AjoutRadar } from './AjoutRadar.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const reponse = (corps: unknown, statut = 200) =>
  Promise.resolve(new Response(JSON.stringify(corps), { status: statut }));

type Appel = { url: string; init?: RequestInit };
const simuler = (
  contacts: unknown[] = [],
  envoi: () => Promise<Response> = () => reponse({ id: 'a', contactId: 'c' }, 201),
  propose: number | null = 1500,
) => {
  const appels: Appel[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      appels.push({ url, init });
      if (url.includes('/montant-propose')) return reponse({ montant: propose });
      return url.includes('/radar/entrees') ? envoi() : reponse(contacts);
    }),
  );
  return appels;
};
const corpsEnvoye = (appels: Appel[]): Record<string, unknown> =>
  JSON.parse(
    (appels.find((a) => a.url.includes('/radar/entrees'))?.init?.body as string | undefined) ??
      '{}',
  ) as Record<string, unknown>;
// Le montant proposé par l'OS arrive dans le champ avant l'envoi.
const attendreMontant = (valeur: string) =>
  waitFor(() =>
    expect(screen.getByLabelText<HTMLInputElement>('Montant estimé (€)').value).toBe(valeur),
  );
const rendre = (origines: string[] = []) => {
  const onFerme = vi.fn();
  const onAjoute = vi.fn();
  render(<AjoutRadar slug="demo" origines={origines} onFerme={onFerme} onAjoute={onAjoute} />);
  return { onFerme, onAjoute };
};

it('envoie le formulaire rempli : nom, mail, entreprise, canal LinkedIn par défaut, étape 0', async () => {
  const appels = simuler();
  const { onAjoute, onFerme } = rendre();
  fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'Fictive' } });
  fireEvent.change(screen.getByLabelText('Prénom'), { target: { value: 'Alice' } });
  fireEvent.change(screen.getByLabelText('Entreprise'), { target: { value: 'Société Exemple' } });
  fireEvent.change(screen.getByLabelText('Adresse mail'), {
    target: { value: 'alice@exemple.test' },
  });
  await attendreMontant('1500');
  fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }));
  await waitFor(() => expect(onAjoute).toHaveBeenCalled());
  expect(onFerme).toHaveBeenCalled();
  expect(corpsEnvoye(appels)).toEqual({
    prenom: 'Alice',
    nom: 'Fictive',
    entreprise: 'Société Exemple',
    email: 'alice@exemple.test',
    canal: 'LinkedIn',
    etape: 0,
    montant: 1500,
  });
});

it('le nom est obligatoire : pas d’envoi sans lui, message en français', async () => {
  const appels = simuler();
  rendre();
  fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Le nom est obligatoire.');
  expect(appels.some((a) => a.url.includes('/radar/entrees'))).toBe(false);
});

it('propose les contacts connus pendant la saisie, et en choisir un envoie son contactId', async () => {
  const appels = simuler([
    { id: 'c1', nom: 'Bruno Connu', entreprise: 'Société Connue', email: null },
  ]);
  const { onAjoute } = rendre();
  fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'Bruno' } });
  fireEvent.click(await screen.findByRole('button', { name: /Bruno Connu/ }));
  expect(screen.getByText(/Contact existant : Bruno Connu/)).toBeTruthy();
  await attendreMontant('1500');
  fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }));
  await waitFor(() => expect(onAjoute).toHaveBeenCalled());
  expect(corpsEnvoye(appels)).toMatchObject({ nom: 'Bruno Connu', contactId: 'c1' });
});

it('les origines déjà utilisées sont proposées', () => {
  simuler();
  rendre(['Origine A', 'Origine B']);
  const options = Array.from(document.querySelectorAll('datalist option')).map((o) =>
    o.getAttribute('value'),
  );
  expect(options).toEqual(['Origine A', 'Origine B']);
});

it('une erreur serveur s’affiche et garde le formulaire rempli', async () => {
  simuler([], () => reponse({ error: 'Ce contact a déjà une affaire ouverte.' }, 400));
  const { onAjoute } = rendre();
  fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'Fictive' } });
  await attendreMontant('1500');
  fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }));
  expect((await screen.findByRole('alert')).textContent).toContain('déjà une affaire ouverte');
  expect(onAjoute).not.toHaveBeenCalled();
  expect(screen.getByLabelText<HTMLInputElement>('Nom').value).toBe('Fictive');
});

it('envoie le montant modifié à la place de la proposition', async () => {
  const appels = simuler();
  const { onAjoute } = rendre();
  fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'Fictive' } });
  await attendreMontant('1500');
  fireEvent.change(screen.getByLabelText('Montant estimé (€)'), { target: { value: '2300' } });
  fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }));
  await waitFor(() => expect(onAjoute).toHaveBeenCalled());
  expect(corpsEnvoye(appels)).toMatchObject({ montant: 2300 });
});

it('sans proposition, le montant reste à saisir : pas d’envoi tant qu’il est vide', async () => {
  const appels = simuler([], undefined, null);
  const { onAjoute } = rendre();
  fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'Fictive' } });
  await attendreMontant('');
  fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Le montant estimé est obligatoire.');
  expect(appels.some((a) => a.url.includes('/radar/entrees'))).toBe(false);
  fireEvent.change(screen.getByLabelText('Montant estimé (€)'), { target: { value: '0' } });
  fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }));
  await waitFor(() => expect(onAjoute).toHaveBeenCalled());
  expect(corpsEnvoye(appels)).toMatchObject({ montant: 0 });
});
