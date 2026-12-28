import { randomUUID } from 'node:crypto';
import { ErreurIA, type ClientIA, type DemandeIA } from './client.js';

// Recherches en attente de l'exécuteur du Mac, quel que soit le moteur (le nom date de Codex).
export function fileCodex() {
  const travaux = new Map<
    string,
    { demande: DemandeIA; finir: (resultat: unknown, ok: boolean) => void; pris: boolean }
  >();
  const client: ClientIA = {
    demander(demande) {
      return new Promise((resolve, reject) => {
        const id = randomUUID();
        const delai = setTimeout(() => {
          travaux.delete(id);
          reject(new ErreurIA('L’exécuteur du Mac n’a pas répondu.', true));
        }, 600_000);
        travaux.set(id, {
          demande,
          pris: false,
          finir(resultat, ok) {
            clearTimeout(delai);
            travaux.delete(id);
            if (ok) resolve({ json: resultat, jetons: 0 });
            else reject(new ErreurIA('La recherche a échoué sur le Mac.', true));
          },
        });
      });
    },
  };
  return {
    client,
    prendre() {
      for (const [id, travail] of travaux) {
        if (travail.pris) continue;
        travail.pris = true;
        return { id, demande: travail.demande };
      }
      return null;
    },
    finir(id: string, resultat: unknown, ok: boolean) {
      const travail = travaux.get(id);
      if (travail?.pris) travail.finir(resultat, ok);
    },
  };
}

// Claude fait les recherches : s'il n'est pas engagé, la demande échoue tout de suite et l'erreur arrive au journal.
export function exigerClaudeEngage(client: ClientIA, engage: () => Promise<boolean>): ClientIA {
  return {
    async demander(demande) {
      if (!(await engage()))
        throw new ErreurIA(
          'Claude n’est pas engagé : la recherche ne peut pas démarrer. Engagez-le en haut de la fenêtre.',
          true,
        );
      return client.demander(demande);
    },
  };
}
