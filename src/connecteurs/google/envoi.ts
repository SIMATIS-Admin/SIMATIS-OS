import type { SyncCtx } from '../../connexions/types.js';
import { EnvoiRefuse, type MailBrut, type MailParti } from '../envoi-refuse.js';
import { GMAIL, googleApi, type GoogleOptions } from './google.js';
import { GoogleError } from './oauth.js';

const RECONNECTER = 'Google demande de reconnecter votre boîte dans Paramètres > Connexions.';

function avant(erreur: unknown): EnvoiRefuse {
  const refuse = erreur instanceof GoogleError && erreur.status < 500 && erreur.status !== 429;
  return refuse
    ? new EnvoiRefuse(RECONNECTER, 'corriger', erreur)
    : new EnvoiRefuse('Google ne répond pas.', 'reessayer', erreur);
}

function pendant(erreur: unknown): EnvoiRefuse {
  const statut = erreur instanceof GoogleError ? erreur.status : 0;
  if (statut === 429) return new EnvoiRefuse('Google limite les envois.', 'reessayer', erreur);
  if (statut === 401 || statut === 403) return new EnvoiRefuse(RECONNECTER, 'corriger', erreur);
  if (statut >= 400 && statut < 500)
    return new EnvoiRefuse(
      'Google refuse ce mail. Vérifiez les adresses et la taille des pièces jointes.',
      'corriger',
      erreur,
    );
  // Panne ou coupure pendant l'envoi : Google l'a peut-être pris.
  return new EnvoiRefuse(
    'La connexion a été coupée pendant l’envoi : ce mail est peut-être parti. Regardez dans vos mails envoyés avant de le renvoyer.',
    'verifier',
    erreur,
  );
}

export async function envoyerBrut(
  ctx: SyncCtx,
  { brut, cci, threadId }: MailBrut,
  options: GoogleOptions = {},
): Promise<{ simulation: boolean } & MailParti> {
  if (!ctx.reel) return { simulation: true };
  const api = googleApi(ctx, options);
  // Obtenir l'accès d'abord : une panne ici ne laisse aucun doute, rien n'est parti.
  await api.check().catch((erreur: unknown) => {
    throw avant(erreur);
  });
  // Gmail lit les destinataires dans le message, et retire lui-même les copies cachées.
  const raw = Buffer.concat([
    Buffer.from(cci.length > 0 ? `Bcc: ${cci.join(', ')}\r\n` : ''),
    Buffer.from(brut, 'base64'),
  ]).toString('base64url');
  const remettre = (corps: { raw: string; threadId?: string }) =>
    api.request<{ id: string }>('POST', `${GMAIL}/messages/send`, corps);
  try {
    const { id } = await remettre({ raw, ...(threadId ? { threadId } : {}) }).catch(
      (erreur: unknown) => {
        // Conversation effacée chez Google : la réponse part quand même.
        if (threadId && erreur instanceof GoogleError && erreur.status === 404)
          return remettre({ raw });
        throw erreur;
      },
    );
    return { simulation: false, cle: id };
  } catch (erreur) {
    throw pendant(erreur);
  }
}
