import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../../test/database.js';
import { BOITE, startImap, type TestImap } from '../../../test/imap.js';
import type { SyncCtx, WriteOp } from '../../connexions/types.js';
import { withInstance } from '../../db/context.js';
import type { Instance } from '../../instances/schema.js';
import { createInstance } from '../../instances/service.js';
import type { MailBrut } from '../envoi-refuse.js';
import { infomaniakConnector } from './index.js';

const brut = (objet: string) =>
  Buffer.from(
    [
      `From: ${BOITE.user}`,
      'To: paul@client.example',
      `Subject: ${objet}`,
      `Message-ID: <${objet}@pilote.example>`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      '',
      '.Une ligne qui commence par un point.',
      '',
    ].join('\r\n'),
  ).toString('base64');

describe('Envoi par Infomaniak', () => {
  let imap: TestImap;
  let t: TestApp;
  let a: Instance;
  let secrets: Record<string, string>;
  const serveurs: Server[] = [];

  const ecrire = (op: WriteOp, plus: Record<string, string> = {}, reel = true) =>
    withInstance(t.app.db, a.id, (tx) => {
      const ctx: SyncCtx = {
        instance: a,
        tx,
        secrets: { ...secrets, ...plus },
        reglages: {},
        connexionId: '',
        derniereSynchro: null,
        reel,
      };
      return infomaniakConnector().write!(ctx, op);
    });
  const mail = (objet: string, plus: Partial<MailBrut> = {}): WriteOp => ({
    op: 'message.brut',
    data: {
      brut: brut(objet),
      de: BOITE.user,
      destinataires: ['paul@client.example'],
      cci: [],
      ...plus,
    } satisfies MailBrut,
  });
  // Un faux serveur d'envoi, qui répond ce que chaque test lui demande.
  const faux = async (
    repondre: (commande: string, socket: Socket) => string | null,
  ): Promise<Record<string, string>> => {
    const serveur = createServer((socket) => {
      let donnees = false;
      socket.on('error', () => undefined);
      socket.write('220 essai\r\n');
      socket.on('data', (morceau) => {
        for (const ligne of morceau.toString().split('\r\n').filter(Boolean)) {
          if (donnees && ligne !== '.') continue;
          const commande = donnees ? 'FIN' : ligne.split(/[ :]/)[0]!.toUpperCase();
          donnees = commande === 'DATA';
          const reponse = repondre(commande === 'RCPT' ? ligne : commande, socket);
          if (reponse) socket.write(`${reponse}\r\n`);
        }
      });
    });
    serveurs.push(serveur);
    await new Promise<void>((pret) => serveur.listen(0, '127.0.0.1', pret));
    return { SMTP_HOST: '127.0.0.1', SMTP_PORT: String((serveur.address() as AddressInfo).port) };
  };
  const poli = (commande: string) =>
    ({
      EHLO: '250-essai\r\n250 AUTH PLAIN',
      AUTH: '235 ok',
      DATA: '354 à vous',
      QUIT: '221 au revoir',
    })[commande] ?? '250 ok';

  beforeAll(async () => {
    imap = await startImap();
    t = await setupTestApp();
    a = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    secrets = {
      IMAP_USER: BOITE.user,
      IMAP_PASSWORD: BOITE.password,
      IMAP_HOST: imap.serveur.host,
      IMAP_PORT: String(imap.serveur.port),
      IMAP_SECURE: 'non',
      SMTP_PORT: String(imap.portSmtp),
      SMTP_SECURE: 'non',
    };
  });
  afterAll(async () => {
    await t.drop();
    await imap.stop();
  });
  afterEach(() => {
    for (const s of serveurs.splice(0)) s.close();
  });

  it('remet le mail tel quel, et le range dans les mails envoyés, déjà lu', async () => {
    const r = await ecrire(mail('un', { destinataires: [BOITE.user], cci: [BOITE.user] }));
    expect(r).toEqual({ simulation: false });
    const [recu] = await imap.lire('INBOX');
    expect(recu?.source).toContain('Message-ID: <un@pilote.example>');
    expect(recu?.source).toContain('\r\n.Une ligne qui commence par un point.');
    expect(recu?.source).not.toMatch(/^Bcc:/im);
    const [copie] = await imap.lire('Sent');
    expect(copie?.source).toContain('Message-ID: <un@pilote.example>');
    expect(copie?.flags).toContain('\\Seen');
  });

  it('en simulation, rien ne part', async () => {
    const avant = (await imap.lire('INBOX')).length;
    expect(await ecrire(mail('blanc', { destinataires: [BOITE.user] }), {}, false)).toEqual({
      simulation: true,
    });
    expect(await imap.lire('INBOX')).toHaveLength(avant);
  });

  it('dit qu’un mot de passe est refusé', async () => {
    const serveur = await faux((c) => (c === 'AUTH' ? '535 non' : poli(c)));
    await expect(ecrire(mail('deux'), serveur)).rejects.toMatchObject({
      suite: 'corriger',
      message: expect.stringContaining('mot de passe') as string,
    });
  });

  it('un serveur en travaux se réessaie, sans accuser les adresses', async () => {
    const serveur = await faux((c) => (c === 'EHLO' || c === 'HELO' ? '554 fermé' : poli(c)));
    await expect(ecrire(mail('ferme'), serveur)).rejects.toMatchObject({ suite: 'reessayer' });
  });

  it('un serveur injoignable se réessaie', async () => {
    await expect(
      ecrire(mail('trois'), { SMTP_HOST: '127.0.0.1', SMTP_PORT: '1' }),
    ).rejects.toMatchObject({ suite: 'reessayer' });
  });

  it('une adresse refusée se corrige, un refus passager se réessaie', async () => {
    const non = await faux((c) => (c.startsWith('RCPT') ? '550 inconnu' : poli(c)));
    await expect(ecrire(mail('quatre'), non)).rejects.toMatchObject({ suite: 'corriger' });
    const tard = await faux((c) => (c.startsWith('RCPT') ? '451 plus tard' : poli(c)));
    await expect(ecrire(mail('cinq'), tard)).rejects.toMatchObject({ suite: 'reessayer' });
  });

  it('nomme les adresses refusées quand le mail part pour les autres', async () => {
    const serveur = await faux((c) => (c.includes('zoe@') ? '550 inconnu' : poli(c)));
    expect(
      await ecrire(
        mail('six', { destinataires: ['paul@client.example', 'zoe@client.example'] }),
        serveur,
      ),
    ).toMatchObject({ simulation: false, refusees: ['zoe@client.example'] });
  });

  it('coupé avant d’avoir remis le texte, il se réessaie ; coupé après, il se vérifie', async () => {
    const avant = await faux((c, s) => {
      if (c === 'DATA') s.destroy();
      return s.destroyed ? null : poli(c);
    });
    await expect(ecrire(mail('sept'), avant)).rejects.toMatchObject({ suite: 'reessayer' });
    const apres = await faux((c, s) => {
      if (c === 'FIN') s.destroy();
      return s.destroyed ? null : poli(c);
    });
    await expect(ecrire(mail('huit'), apres)).rejects.toMatchObject({ suite: 'verifier' });
  });

  it('un texte refusé par le serveur se corrige : rien n’est parti', async () => {
    const serveur = await faux((c) => (c === 'FIN' ? '552 trop lourd' : poli(c)));
    await expect(ecrire(mail('neuf'), serveur)).rejects.toMatchObject({ suite: 'corriger' });
  });

  it('ne cite ni adresse ni réponse du serveur dans ses messages', async () => {
    const serveur = await faux((c) =>
      c.startsWith('RCPT') ? '550 paul@client.example refuse Marc' : poli(c),
    );
    const erreur = await ecrire(mail('dix'), serveur).catch((e: unknown) => e as Error);
    expect((erreur as Error).message).not.toMatch(/paul@|refuse Marc/);
  });

  it('parti, mais copie impossible à ranger : le dit, sans prétendre à un échec', async () => {
    const serveur = await faux(poli);
    expect(await ecrire(mail('onze'), { ...serveur, IMAP_PORT: '1' })).toEqual({
      simulation: false,
      copie: false,
    });
  });

  it('envoie aussi les messages de l’OS, comme chez Google', async () => {
    const op = {
      op: 'message.send',
      data: { to: BOITE.user, subject: 'Votre test', html: '<p>Bonjour</p>' },
    };
    expect(await ecrire(op, {}, false)).toEqual({ simulation: true });
    expect(await ecrire(op)).toEqual({ simulation: false });
    const recus = await imap.lire('INBOX');
    const recu = recus.find((m) => m.source.includes('Subject: Votre'));
    expect(recu?.source).toContain(`From: ${BOITE.user}`);
    expect(recu?.source).toContain(Buffer.from('<p>Bonjour</p>').toString('base64'));
  });
});
