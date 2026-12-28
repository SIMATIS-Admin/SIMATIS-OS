import { describe, expect, it } from 'vitest';
import type { SyncCtx } from '../../connexions/types.js';
import type { MailBrut } from '../envoi-refuse.js';
import { gmailConnector } from './index.js';
import type { FetchLike } from './oauth.js';

const mail: MailBrut = {
  brut: Buffer.from('To: paul@acme.example\r\nSubject: Essai\r\n\r\nBonjour').toString('base64'),
  de: 'moi@exemple.example',
  destinataires: ['paul@acme.example', 'cachee@acme.example'],
  cci: ['cachee@acme.example'],
  threadId: 'fil-1',
};
const json = (corps: unknown, status = 200) => new Response(JSON.stringify(corps), { status });

describe('Envoi par Gmail', () => {
  const ecrire = (
    envoi: () => Response | Promise<Response>,
    jeton = () => json({ access_token: 'j' }),
  ) => {
    const corps: { raw: string; threadId?: string }[] = [];
    const fetch: FetchLike = async (url, init) => {
      if (url.includes('oauth2')) return jeton();
      expect(url).toContain('/messages/send');
      corps.push(JSON.parse(init.body as string) as { raw: string });
      return envoi();
    };
    const ctx = {
      instance: { nom: 'Siège' },
      reel: true,
      secrets: { GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 's', GOOGLE_REFRESH_TOKEN: 'r' },
    } as unknown as SyncCtx;
    const faire = (reel = true) =>
      gmailConnector({ fetch }).write!({ ...ctx, reel }, { op: 'message.brut', data: mail });
    return { corps, faire };
  };

  it('remet le message, son fil et les copies cachées que Gmail lit dans l’en-tête', async () => {
    const { corps, faire } = ecrire(() => json({ id: 'g1', threadId: 'fil-1' }));
    expect(await faire()).toEqual({ simulation: false, cle: 'g1' });
    const texte = Buffer.from(corps[0]!.raw, 'base64url').toString();
    expect(texte).toBe(
      'Bcc: cachee@acme.example\r\nTo: paul@acme.example\r\nSubject: Essai\r\n\r\nBonjour',
    );
    expect(corps[0]!.threadId).toBe('fil-1');
  });

  it('en simulation, n’appelle pas Google', async () => {
    const { corps, faire } = ecrire(() => json({ id: 'g1' }));
    expect(await faire(false)).toEqual({ simulation: true });
    expect(corps).toEqual([]);
  });

  it.each([
    ['refus du message', () => json({ error: { message: 'Invalid To header' } }, 400), 'corriger'],
    ['compte à reconnecter', () => json({}, 401), 'corriger'],
    ['limite atteinte', () => json({}, 429), 'reessayer'],
    ['panne de Google', () => json({}, 502), 'verifier'],
    ['coupure', () => Promise.reject(new TypeError('fetch failed')), 'verifier'],
  ])('%s', async (_nom, reponse, suite) => {
    const erreur = await ecrire(reponse)
      .faire()
      .catch((e: unknown) => e);
    expect(erreur).toMatchObject({ suite });
    expect((erreur as Error).message).not.toMatch(/Invalid To|fetch failed/);
  });

  it('un fil disparu n’empêche pas de répondre', async () => {
    let essais = 0;
    const { corps, faire } = ecrire(() => {
      essais += 1;
      return essais === 1 ? json({}, 404) : json({ id: 'g2' });
    });
    expect(await faire()).toEqual({ simulation: false, cle: 'g2' });
    expect(corps[1]!.threadId).toBeUndefined();
  });

  it('un jeton impossible à obtenir se réessaie, sauf autorisation retirée', async () => {
    const envoi = () => json({ id: 'g1' });
    const coupe = ecrire(envoi, () => {
      throw new TypeError('fetch failed');
    });
    await expect(coupe.faire()).rejects.toMatchObject({ suite: 'reessayer' });
    expect(coupe.corps).toEqual([]);
    const retire = ecrire(envoi, () => json({ error: 'invalid_grant' }, 400));
    await expect(retire.faire()).rejects.toMatchObject({ suite: 'corriger' });
  });
});
