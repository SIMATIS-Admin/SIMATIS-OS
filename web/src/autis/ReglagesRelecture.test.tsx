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
