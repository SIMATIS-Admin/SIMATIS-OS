import { describe, expect, it, vi } from 'vitest';
import { ErreurIA } from './client.js';
import { exigerClaudeEngage } from './codex.js';

const demande = { consigne: 'c', entree: 'e', schema: {} };

describe('exigerClaudeEngage', () => {
  it('laisse passer la recherche quand Claude est engagé', async () => {
    const demander = vi.fn().mockResolvedValue({ json: { ok: 1 }, jetons: 0 });
    const client = exigerClaudeEngage({ demander }, () => Promise.resolve(true));
    await expect(client.demander(demande)).resolves.toEqual({ json: { ok: 1 }, jetons: 0 });
    expect(demander).toHaveBeenCalledOnce();
  });

  it("refuse la recherche avec un message clair quand Claude n'est pas engagé", async () => {
    const demander = vi.fn();
    const client = exigerClaudeEngage({ demander }, () => Promise.resolve(false));
    const echec = await client.demander(demande).catch((e: unknown) => e);
    expect(echec).toBeInstanceOf(ErreurIA);
    expect((echec as ErreurIA).message).toContain('Claude n’est pas engagé');
    expect(demander).not.toHaveBeenCalled();
  });
});
