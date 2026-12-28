import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import SMTPConnection from 'nodemailer/lib/smtp-connection';
import type { SyncCtx } from '../../connexions/types.js';
import { EnvoiRefuse, type MailBrut, type MailParti } from '../envoi-refuse.js';
import { mimeBrut, type BrouillonMessage } from '../google/google.js';
import { rangerEnvoye, SERVEUR_INFOMANIAK } from './imap.js';

const SECONDE = 1000;

type Panne = Error & { code?: string; responseCode?: number };

// Remettre un mail au serveur d'envoi. Tout l'enjeu est de savoir, en cas de panne, si le texte lui
// a déjà été donné : avant, on peut recommencer ; après, le mail est peut-être parti.
async function remettre(
  secrets: Record<string, string>,
  nom: string,
  { de, destinataires, contenu }: { de: string; destinataires: string[]; contenu: Buffer },
): Promise<{ refusees: string[] }> {
  const { IMAP_USER, IMAP_PASSWORD } = secrets;
  if (!IMAP_USER || !IMAP_PASSWORD)
    throw new EnvoiRefuse(
      `Messagerie non configurée pour ${nom} : adresse et mot de passe d'appareil à enregistrer dans Paramètres > Connexions`,
      'corriger',
    );
  const chiffre = secrets.SMTP_SECURE !== 'non';
  const connexion = new SMTPConnection({
    host: secrets.SMTP_HOST ?? secrets.IMAP_HOST ?? SERVEUR_INFOMANIAK.host,
    port: Number(secrets.SMTP_PORT ?? 465),
    secure: chiffre,
    ignoreTLS: !chiffre,
    connectionTimeout: 15 * SECONDE,
    greetingTimeout: 15 * SECONDE,
    socketTimeout: 120 * SECONDE,
  });
  let donne = false;
  let identifie = false;
  const texte = new Readable({
    read() {
      // Lu seulement quand le serveur a accepté les adresses et demande le texte.
      donne = true;
      this.push(contenu);
      this.push(null);
    },
  });
  try {
    const { rejected } = await new Promise<{ rejected: string[] }>((fait, rate) => {
      connexion.once('error', rate);
      connexion.connect((e) => {
        if (e) return rate(e);
        connexion.login({ credentials: { user: IMAP_USER, pass: IMAP_PASSWORD } }, (refus) => {
          if (refus) return rate(refus);
          identifie = true;
          connexion.send({ from: de, to: destinataires }, texte, (err, info) =>
            err ? rate(err) : fait(info),
          );
        });
      });
    });
    return { refusees: rejected };
  } catch (erreur) {
    const { code, responseCode = 0 } = erreur as Panne;
    // Une réponse du serveur tranche : il a dit non, rien n'est parti.
    if (donne && responseCode < 400)
      throw new EnvoiRefuse(
        'La connexion a été coupée pendant l’envoi : ce mail est peut-être parti. Regardez dans vos mails envoyés avant de le renvoyer.',
        'verifier',
        erreur,
      );
    if (code === 'EAUTH' && !identifie && (responseCode >= 500 || responseCode === 0))
      throw new EnvoiRefuse(
        'La boîte mail refuse cette adresse ou ce mot de passe d’appareil. Voyez Paramètres > Connexions.',
        'corriger',
        erreur,
      );
    if (identifie && responseCode >= 500)
      throw new EnvoiRefuse(
        donne
          ? 'Le serveur d’envoi refuse ce mail. Il est peut-être trop lourd : allégez les pièces jointes.'
          : 'Le serveur d’envoi refuse ces adresses. Vérifiez les destinataires.',
        'corriger',
        erreur,
      );
    if (code === 'EENVELOPE' && responseCode === 0)
      throw new EnvoiRefuse('Une adresse n’est pas valable.', 'corriger', erreur);
    throw new EnvoiRefuse('Le serveur d’envoi ne répond pas.', 'reessayer', erreur);
  } finally {
    // Une coupure tardive ne doit pas arrêter l'OS.
    connexion.on('error', () => undefined);
    connexion.close();
  }
}

export async function envoyerBrut(
  ctx: SyncCtx,
  mail: MailBrut,
): Promise<{ simulation: boolean; copie?: false } & MailParti> {
  if (!ctx.reel) return { simulation: true };
  const contenu = Buffer.from(mail.brut, 'base64');
  const { refusees } = await remettre(ctx.secrets, ctx.instance.nom, { ...mail, contenu });
  // Parti : ranger la copie peut échouer, l'envoi reste réussi.
  const copie = await rangerEnvoye(ctx, contenu).catch(() => false);
  return {
    simulation: false,
    ...(refusees.length > 0 ? { refusees } : {}),
    ...(copie ? {} : { copie: false as const }),
  };
}

// Les messages que l'OS envoie lui-même (invitations, réponses de l'Inbox) : même contrat que Gmail.
export async function envoyerMessage(
  ctx: SyncCtx,
  message: BrouillonMessage,
): Promise<{ simulation: boolean }> {
  const compte = (ctx.secrets.IMAP_USER ?? '').toLowerCase();
  const brut = mimeBrut(message, [
    `From: ${compte}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomUUID()}@${compte.split('@')[1] ?? 'simatis-os'}>`,
  ]);
  const { simulation } = await envoyerBrut(ctx, {
    brut: Buffer.from(brut).toString('base64'),
    de: compte,
    destinataires: [message.to],
    cci: [],
  });
  return { simulation };
}
