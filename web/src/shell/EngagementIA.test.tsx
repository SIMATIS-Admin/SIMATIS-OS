// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EngagementIA } from './EngagementIA.js';

describe('EngagementIA', () => {
  let enregistre: unknown[];
  beforeEach(() => {
    enregistre = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        if (init?.method === 'PUT') {
          enregistre.push(JSON.parse(init.body as string));
          return Promise.resolve(new Response(JSON.stringify({ options: {} })));
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              favoris: [],
              options: { ensuite: true, claudeEngage: true, chatgptEngage: false },
            }),
          ),
        );
      }),
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ne propose que Claude, et enregistre sa mise de côté', async () => {
    render(<EngagementIA />);
    const claude = screen.getByRole('button', { name: 'Claude' });
    expect(screen.queryByRole('button', { name: 'ChatGPT' })).toBeNull();
    await waitFor(() => expect(claude.getAttribute('aria-pressed')).toBe('true'));
    fireEvent.click(claude);
    expect(claude.getAttribute('aria-pressed')).toBe('false');
    await waitFor(() => expect(enregistre).toEqual([{ claudeEngage: false }]));
  });

  it("revient en arrière si le changement n'est pas enregistré", async () => {
    render(<EngagementIA />);
    const claude = screen.getByRole('button', { name: 'Claude' });
    await waitFor(() => expect(claude.getAttribute('aria-pressed')).toBe('true'));
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('{}', { status: 500 }))),
    );
    fireEvent.click(claude);
    await waitFor(() => expect(claude.getAttribute('aria-pressed')).toBe('true'));
  });
});
