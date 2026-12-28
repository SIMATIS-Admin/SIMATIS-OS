import { registerConnector } from '../../connexions/service.js';
import type { Connector } from '../../connexions/types.js';
import type { MailBrut } from '../envoi-refuse.js';
import type { ImageIntegree, PieceJointe } from '../google/google.js';
import { createDraft, verifier } from './imap.js';
import { envoyerBrut, envoyerMessage } from './smtp.js';

const VIDE = { lus: 0, crees: 0, maj: 0, erreurs: [] };

// Infomaniak mailbox over IMAP: nothing is copied; a "sync" checks that the device password
// still works. The writes are a draft over IMAP and the emails sent over SMTP.
export function infomaniakConnector(): Connector {
  return {
    fournisseur: 'infomaniak',
    sync: async (ctx) => {
      await verifier(ctx.secrets, ctx.instance.nom);
      return VIDE;
    },
    write: async (ctx, op) => {
      if (op.op === 'message.brut') return envoyerBrut(ctx, op.data as MailBrut);
      if (op.op !== 'draft.create' && op.op !== 'message.send')
        throw new Error(`Écriture de messagerie non prise en charge : ${op.op}`);
      const { to, subject, html, images, pieces } = op.data as {
        to: string;
        subject: string;
        html: string;
        images?: ImageIntegree[];
        pieces?: PieceJointe[];
      };
      const message = {
        to,
        subject,
        html,
        ...(images ? { images } : {}),
        ...(pieces ? { pieces } : {}),
      };
      if (op.op === 'message.send') return envoyerMessage(ctx, message);
      // Pas de notion de fil ici : le brouillon est créé dans le dossier des brouillons.
      const result = await createDraft(ctx, message);
      return { simulation: result.simulation, ...(result.draftId ? { id: result.draftId } : {}) };
    },
    verify: (secrets) => verifier(secrets),
  };
}

registerConnector(infomaniakConnector());
