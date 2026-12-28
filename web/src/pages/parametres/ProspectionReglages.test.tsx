// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signatureMail } from '../messages/essais.js';
import { ProspectionReglages } from './ProspectionReglages.js';

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
let objectif = 30;

function fakeFetch(url: string, init?: { method?: string; body?: string }) {
  const method = init?.method ?? 'GET';
  const body = init?.body ? (JSON.parse(init.body) as { objectif?: number }) : undefined;
  calls.push({ url, method, body });
  if (method === 'PUT') objectif = body?.objectif ?? objectif;
  const rendu = url.endsWith('/signatures')
    ? [signatureMail('s1', 'Simatis', { defaut: true })]
    : { stats: { objectif, jour: 0, semaine: 0 }, signatures: [], recentes: [] };
  return Promise.resolve(new Response(JSON.stringify(rendu)));
}

beforeEach(() => {
  calls = [];
  objectif = 30;
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Réglages de la prospection', () => {
  it('montre les signatures partagées avec les mails', async () => {
    render(<ProspectionReglages slug="simatis" />);
    expect(await screen.findByRole('img', { name: 'Aperçu de la signature Simatis' })).toBeTruthy();
    expect(screen.getByLabelText<HTMLSelectElement>('Pour un nouveau mail').value).toBe('s1');
  });

  it("enregistre l'objectif quotidien", async () => {
    render(<ProspectionReglages slug="simatis" />);
    fireEvent.change(await screen.findByLabelText('Objectif quotidien'), {
      target: { value: '45' },
    });
    fireEvent.click(screen.getByRole('button', { name: "Enregistrer l'objectif" }));
    expect(await screen.findByText('Objectif enregistré.')).toBeTruthy();
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ objectif: 45 }),
    );
  });
});
