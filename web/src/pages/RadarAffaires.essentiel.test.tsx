// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { EssentielContext } from '../shell/essentiel.js';
import { RadarAffaires } from './RadarAffaires.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('essentiel : appelle « Prospection » le canal SalesNav sans changer sa valeur', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) =>
      Promise.resolve(
        new Response(
          JSON.stringify(
            url.endsWith('/pipeline')
              ? {
                  opportunites: [
                    {
                      id: 'sn',
                      titre: 'Affaire fictive',
                      etape: 'lead',
                      tentatives: 0,
                      radar: null,
                      radarEtapeManuelle: null,
                      canalRadar: 'SalesNav',
                    },
                  ],
                  etapes: [{ id: 'lead', label: 'Lead identifié' }],
                  contactsARattacher: [],
                }
              : url.endsWith('/rendez-vous')
                ? { etat: 'ok', rdv: [] }
                : { etat: 'termine' },
          ),
        ),
      ),
    ),
  );
  render(
    <EssentielContext.Provider value>
      <RadarAffaires slug="demo" />
    </EssentielContext.Provider>,
  );
  expect(await screen.findByRole('button', { name: 'Prospection · 1' })).toBeTruthy();
  expect(document.body.textContent).not.toContain('SalesNav');
  const option = document.querySelector('option[value="SalesNav"]');
  if (option) expect(option.textContent).toBe('Prospection');
  screen.getByRole('button', { name: 'Vue liste' }).click();
  const choix = await screen.findByLabelText('Canal de Affaire fictive');
  expect((choix as HTMLSelectElement).value).toBe('SalesNav');
  expect((choix as HTMLSelectElement).selectedOptions[0]?.textContent).toBe('Prospection');
  expect(document.body.textContent).not.toContain('SalesNav');
});
