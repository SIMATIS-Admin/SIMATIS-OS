// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ReglagesRelecture } from './ReglagesRelecture.js';
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('permet de configurer Anthropic sans exposer la clé et enregistre le choix sur le serveur', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        revision: 0,
        fournisseur: 'openai',
        actif: true,
        disponibles: { openai: true, anthropic: false },
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        revision: 1,
        fournisseur: 'anthropic',
        actif: true,
        disponibles: { openai: true, anthropic: true },
      }),
    );
  vi.stubGlobal('fetch', fetcher);
  const vue = render(<ReglagesRelecture />);
  fireEvent.click(await screen.findByRole('radio', { name: /Anthropic/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer mon choix' }));
  await screen.findByText('Ajoutez la clé API de ce fournisseur.');
  const champ = screen.getByLabelText('Clé API Anthropic');
  expect(champ.getAttribute('type')).toBe('password');
  fireEvent.change(champ, { target: { value: 'cle-fictive-anthropic-dediee' } });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer mon choix' }));
  await screen.findByText(
    'Choix enregistré pour les prochaines relectures, sur tous vos appareils.',
  );
  expect(JSON.parse(fetcher.mock.calls[1]![1]!.body as string)).toMatchObject({
    fournisseur: 'anthropic',
    cle: 'cle-fictive-anthropic-dediee',
  });
  expect(vue.container.textContent).not.toContain('cle-fictive-anthropic-dediee');
  expect(screen.queryByDisplayValue('cle-fictive-anthropic-dediee')).toBeNull();
});

it('allume le titre et la synthèse automatiques, en disant ce qui part vers le service', async () => {
  const etat = {
    revision: 4,
    fournisseur: 'openai',
    actif: true,
    automatique: false,
    disponibles: { openai: true, anthropic: false },
  };
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(etat))
    .mockResolvedValueOnce(Response.json({ ...etat, revision: 5, automatique: true }));
  vi.stubGlobal('fetch', fetcher);
  render(<ReglagesRelecture />);
  const reglage = await screen.findByRole('checkbox', { name: /Titre et synthèse automatiques/ });
  expect((reglage as HTMLInputElement).checked).toBe(false);
  expect(screen.getByText(/votre texte part vers OpenAI/)).toBeTruthy();
  fireEvent.click(reglage);
  await screen.findByText('Titre et synthèse automatiques activés, sur tous vos appareils.');
  // Un seul geste : le réglage s’enregistre sans toucher au service ni à la clé.
  expect(JSON.parse(fetcher.mock.calls[1]![1]!.body as string)).toEqual({
    revision: 4,
    fournisseur: 'openai',
    automatique: true,
  });
  expect((reglage as HTMLInputElement).checked).toBe(true);
});
it('laisse le réglage tel quel quand l’enregistrement échoue', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          revision: 4,
          fournisseur: 'openai',
          actif: true,
          automatique: true,
          disponibles: { openai: true, anthropic: false },
        }),
      )
      .mockResolvedValueOnce(Response.json({ error: 'Refus fictif.' }, { status: 409 })),
  );
  render(<ReglagesRelecture />);
  const reglage = await screen.findByRole('checkbox', { name: /Titre et synthèse automatiques/ });
  fireEvent.click(reglage);
  await screen.findByText('Refus fictif.');
  expect((reglage as HTMLInputElement).checked).toBe(true);
});
