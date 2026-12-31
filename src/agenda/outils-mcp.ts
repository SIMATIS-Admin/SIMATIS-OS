import { z } from 'zod';
import { registerTool } from '../mcp/tools.js';
import { decaler, jourDe } from '../pilotage/realisees.js';
import { connexion } from '../routines/outils-mcp.js';
import { agendaAJour } from './acces.js';
import { FENETRE } from './copie.js';
import { aParis, lirePeriode, type AgendaPeriode } from './periode.js';

// Un mois entier. Au-delà, la réponse ne tient plus dans une conversation.
const JOURS_MAX = 31;

registerTool({
  name: 'agenda_periode',
  description: `L'agenda du pilote sur une période, ${JOURS_MAX} jours au plus (premier et dernier jour compris) : un appel par mois. Rend chaque rendez-vous avec début, fin (heure de Paris ; pour une journée entière, des dates, la fin étant comprise), titre, lieu, description (coupée si elle est longue), visio et agenda d'origine. Une série donne une ligne par date ; les invitations déclinées n'y sont pas. Rend aussi les agendas lus : « retireLe » est le jour où un agenda a quitté l'OS, ses rendez-vous d'après manquent ; « enPanne » veut dire que sa copie peut être incomplète. « copieDu » est l'heure du dernier relevé réussi, « alerte » ce que le dernier relevé n'a pas pu lire. À signaler au pilote quand ils sont remplis. Lecture seule.`,
  input: z.object({
    du: z.iso.date().describe('Premier jour, AAAA-MM-JJ'),
    au: z.iso.date().describe('Dernier jour compris, AAAA-MM-JJ'),
  }),
  scope: 'instance',
  handler: async (
    ctx,
    { du, au },
  ): Promise<AgendaPeriode & { copieDu: string | null; alerte: string | null }> => {
    if (au < du) throw new Error(`Le dernier jour (${au}) tombe avant le premier (${du}).`);
    if (au > decaler(du, JOURS_MAX - 1))
      throw new Error(`${JOURS_MAX} jours au plus par appel : lire un mois à la fois.`);
    const aujourdhui = jourDe(new Date());
    const [debut, fin] = [
      decaler(aujourdhui, -FENETRE.avantJours),
      decaler(aujourdhui, FENETRE.apresJours - 1),
    ];
    // Hors de la copie, une liste vide passerait pour un mois sans rendez-vous.
    if (du < debut || au > fin)
      throw new Error(`L'OS ne garde l'agenda que du ${debut} au ${fin}.`);
    const c = await connexion(ctx, 'agenda');
    if (c.fournisseur === 'fake')
      return { copieDu: null, alerte: null, agendas: [], rendezVous: [] };
    const agenda = await agendaAJour(ctx.deps.db, ctx.instance, ctx.deps);
    if (agenda.etat !== 'ok')
      throw new Error(agenda.etat === 'erreur' ? agenda.erreur : 'Agenda non configuré.');
    return {
      copieDu: aParis(agenda.releveLe),
      alerte: agenda.erreur ?? null,
      ...(await lirePeriode(ctx.tx, { du, au })),
    };
  },
});
