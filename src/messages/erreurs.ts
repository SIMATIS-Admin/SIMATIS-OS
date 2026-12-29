import type { FastifyInstance } from 'fastify';
import { technique } from '../db/technique.js';

// Une erreur de base cite les valeurs écrites, donc ce que disent les mails et l'agenda : ni l'écran
// ni le journal ne la reçoivent. Une demande mal faite garde la réponse habituelle.
export function taireErreurs(app: FastifyInstance): void {
  app.setErrorHandler((erreur: { statusCode?: number }, request, reply) => {
    if ((erreur.statusCode ?? 500) < 500) return reply.send(erreur);
    request.log.error({ probleme: technique(erreur) }, 'request failed');
    return reply
      .code(500)
      .send({ error: 'L’OS a rencontré un problème. Réessayez dans un instant.' });
  });
}
