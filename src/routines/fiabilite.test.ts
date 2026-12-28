import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { configureConnexion } from '../connexions/service.js';
import { contacts, opportunites, taches } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { sujets } from '../inbox/schema.js';
import { createInstance } from '../instances/service.js';
import { propositions } from '../propositions/schema.js';
import { resume, ROUTINES } from './params.js';
import { planifier } from './planification.js';
import { executions, routines, type CauseExecution, type CleRoutine } from './schema.js';
import {
  demanderExecution,
  demarrerExecution,
  echouerExecution,
  fermerOrphelines,
  getExecution,
  listerRoutines,
  modifierRoutine,
  remettreEnAttente,
  terminerExecution,
} from './service.js';

const MIN = 60_000;
const PLANIFIE = 'planification';
// Jeudi 8 octobre 2026, heure de Paris (UTC+2).
const a = (heure: string, jour = '2026-10-08') => new Date(`${jour}T${heure}:00+02:00`);

describe('Routines fiables', () => {
  let t: TestApp;
  let i: Instance;

  const dans = <T>(fn: (tx: Tx) => Promise<T>) => withInstance(t.app.db, i.id, fn);
  const lire = (id: string) => dans((tx) => getExecution(tx, id));
  const toutes = (cle: CleRoutine) =>
    dans((tx) =>
      tx.select().from(executions).where(eq(executions.routine, cle)).orderBy(executions.createdAt),
    );
  // Demande posée à une heure choisie : la date de création vient sinon de la base.
  const demander = (cle: CleRoutine, le: Date, par = PLANIFIE) =>
    dans(async (tx) => {
      const { id } = await demanderExecution(tx, cle, par);
      await tx.update(executions).set({ createdAt: le }).where(eq(executions.id, id));
      return id;
    });
  const echouer = (id: string, le: Date, cause?: CauseExecution) =>
    dans(async (tx) => {
      await echouerExecution(tx, id, 'Arrêt fictif', 'test', cause);
      await tx.update(executions).set({ fin: le }).where(eq(executions.id, id));
    });
  // Seules les routines citées tournent : les autres ne brouillent pas le compte.
  const seulement = (...cles: CleRoutine[]) =>
    dans(async (tx) => {
      for (const r of await listerRoutines(tx))
        await modifierRoutine(tx, r.cle, { actif: cles.includes(r.cle) });
    });

  const tache = (canal: 'email' | 'appel', avecPersonne = true) =>
    dans(async (tx) => {
      const [c] = await tx
        .insert(contacts)
        .values({ instanceId: i.id, nom: 'Camille Exemple', email: 'camille@exemple.test' })
        .returning({ id: contacts.id });
      const [l] = await tx
        .insert(taches)
        .values({
          instanceId: i.id,
          titre: 'Relance fictive',
          canal,
          echeance: a('08:00'),
          contactId: avecPersonne ? c!.id : null,
        })
        .returning({ id: taches.id });
      return { contactId: c!.id, tacheId: l!.id };
    });

  beforeAll(async () => {
    t = await setupTestApp();
    i = await createInstance(t.owner.db, { slug: 'mandat-a', nom: 'Mandat A', type: 'mandat' });
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    await dans(async (tx) => {
      await tx.delete(executions);
      await tx.delete(propositions);
      await tx.delete(taches);
      await tx.delete(contacts);
      await tx.delete(opportunites);
      await configureConnexion(tx, { kind: 'messagerie', fournisseur: 'infomaniak', reglages: {} });
    });
    await seulement('inbox');
  });

  describe('échec ou remarque', () => {
    const finir = async (
      rapport: { fait: string[]; attente: string[]; echec: string[] },
      abouti?: boolean,
    ) => {
      const id = await demander('inbox', a('06:30'));
      return dans((tx) => terminerExecution(tx, id, rapport, 'agent', abouti));
    };

    it('une routine qui a fait son travail est terminée, même avec une remarque', async () => {
      const e = await finir({ fait: ['3 sujets déposés'], attente: [], echec: ['Agenda absent'] });
      expect(e.statut).toBe('terminee');
      expect(e.rapport?.echec).toEqual(['Agenda absent']);
    });

    it('une routine qui n’a rien fait et signale un problème a échoué', async () => {
      const e = await finir({ fait: [], attente: [], echec: ['Outil en panne'] });
      expect(e.statut).toBe('echouee');
    });

    it('l’avis de la routine prime : travail principal impossible, donc échec', async () => {
      const e = await finir({ fait: ['1 entrée repérée'], attente: [], echec: [] }, false);
      expect(e.statut).toBe('echouee');
    });

    it('un lancement arrêté de l’extérieur échoue, avec sa cause et les étapes déjà faites', async () => {
      const id = await demander('inbox', a('06:30'));
      const e = await dans((tx) => echouerExecution(tx, id, 'Arrêté', 'runner', 'arret'));
      expect(e).toMatchObject({
        statut: 'echouee',
        rapport: { cause: 'arret', echec: ['Arrêté'] },
      });
    });
  });

  describe('attente', () => {
    it('une demande attend le réveil du Mac toute la journée', async () => {
      const id = await demander('inbox', a('06:30'));
      await planifier(t.app.db, a('21:00'));
      expect((await lire(id)).statut).toBe('demandee');
    });

    it('le lendemain, la demande de la veille est fermée et celle du jour est créée', async () => {
      const id = await demander('inbox', a('06:30'));
      await planifier(t.app.db, a('06:31', '2026-10-09'));
      expect(await lire(id)).toMatchObject({ statut: 'echouee', rapport: { cause: 'mac' } });
      expect((await toutes('inbox')).map((e) => e.statut)).toEqual(['echouee', 'demandee']);
    });

    it('une demande faite juste avant minuit n’est pas fermée à minuit', async () => {
      const id = await demander('inbox', a('23:50'), 'pilote');
      await planifier(t.app.db, a('00:05', '2026-10-09'));
      expect((await lire(id)).statut).toBe('demandee');
    });

    it('un envoi SalesNav non pris en 15 minutes est abandonné, il ne part jamais plus tard', async () => {
      await seulement('salesnav');
      const id = await demander('salesnav', a('10:00'), 'pilote');
      await planifier(t.app.db, a('10:14'));
      expect((await lire(id)).statut).toBe('demandee');
      await planifier(t.app.db, a('10:16'));
      expect(await lire(id)).toMatchObject({ statut: 'echouee', rapport: { cause: 'mac' } });
    });

    it('mettre une routine en pause retire sa demande en attente, pas ce qui tourne', async () => {
      const attend = await demander('inbox', a('06:30'));
      await seulement();
      expect(await lire(attend)).toMatchObject({
        statut: 'terminee',
        rapport: { cause: 'pause', fait: ['Mise en pause avant son passage.'], echec: [] },
      });
      await seulement('inbox');
      const tourne = await demander('inbox', a('07:00'));
      await dans((tx) => demarrerExecution(tx, tourne));
      await seulement();
      expect((await lire(tourne)).statut).toBe('en_cours');
    });

    it('réactivée dans la journée, elle est redemandée : la pause n’est pas un passage', async () => {
      await planifier(t.app.db, a('06:31'));
      await seulement();
      await seulement('inbox');
      expect(await planifier(t.app.db, a('12:00'))).toBe(1);
      expect((await toutes('inbox')).map((e) => e.statut).sort()).toEqual(['demandee', 'terminee']);
    });

    it('le tri et le nettoyage ne suivent pas une routine retirée par la pause', async () => {
      await dans((tx) =>
        tx.insert(sujets).values({
          instanceId: i.id,
          type: 'mail_a_repondre',
          titre: 'Entrée fictive',
          origine: 'os',
        }),
      );
      await tache('email');
      await seulement('inbox', 'quotidienne', 'tri', 'nettoyage');
      await planifier(t.app.db, a('07:01'));
      await seulement('tri', 'nettoyage');
      await planifier(t.app.db, a('07:02'));
      expect(await toutes('tri')).toEqual([]);
      expect(await toutes('nettoyage')).toEqual([]);
    });

    it.each([
      ['tri', 'inbox'],
      ['nettoyage', 'quotidienne'],
    ] as const)('%s : réactivé, il suit encore la routine du jour', async (cle, suivie) => {
      await dans(async (tx) => {
        await tx.insert(sujets).values({
          instanceId: i.id,
          type: 'mail_a_repondre',
          titre: 'Entrée fictive',
          origine: 'os',
        });
        await tx.insert(taches).values({
          instanceId: i.id,
          titre: 'Relance fictive',
          canal: 'email',
          echeance: a('08:00'),
        });
      });
      await seulement(suivie, cle);
      const id = await demander(suivie, a('06:30'));
      await dans(async (tx) => {
        await demarrerExecution(tx, id);
        await terminerExecution(tx, id, { fait: ['Fait'], attente: [], echec: [] }, 'test');
        // Avant l'heure de la base, qui date les demandes suivantes.
        await tx
          .update(executions)
          .set({ fin: a('06:40') })
          .where(eq(executions.id, id));
      });
      await planifier(t.app.db, a('06:41'));
      expect(await toutes(cle)).toMatchObject([{ statut: 'demandee' }]);
      await seulement(suivie);
      await seulement(suivie, cle);
      await planifier(t.app.db, a('06:50'));
      expect((await toutes(cle)).map((e) => e.statut).sort()).toEqual(['demandee', 'terminee']);
    });

    it('un nouvel essai retiré par la pause repart à la réactivation', async () => {
      await echouer(await demander('inbox', a('06:30')), a('06:40'), 'interrompue');
      await planifier(t.app.db, a('06:46'));
      await seulement();
      await seulement('inbox');
      expect(await planifier(t.app.db, a('08:00'))).toBe(1);
    });

    it('en pause pendant qu’elle tourne, puis remise : elle ne repart pas malgré la pause', async () => {
      const id = await demander('inbox', a('06:30'));
      await dans((tx) => demarrerExecution(tx, id));
      await seulement();
      await dans((tx) => remettreEnAttente(tx, id));
      expect(await lire(id)).toMatchObject({ statut: 'terminee', rapport: { cause: 'pause' } });
    });

    it('remettre en attente rouvre une exécution prise, pas une exécution finie', async () => {
      const id = await demander('inbox', a('06:30'));
      await dans((tx) => demarrerExecution(tx, id));
      expect(await dans((tx) => remettreEnAttente(tx, id))).toMatchObject({
        statut: 'demandee',
        debut: null,
        etapes: [],
      });
      await echouer(id, a('07:00'), 'arret');
      expect((await dans((tx) => remettreEnAttente(tx, id))).statut).toBe('echouee');
    });
  });

  describe('routine figée', () => {
    const enCoursDepuis = async (min: number) => {
      const id = await demander('inbox', a('06:30'));
      await dans(async (tx) => {
        await demarrerExecution(tx, id);
        await tx
          .update(executions)
          .set({ debut: new Date(a('09:00').getTime() - min * MIN) })
          .where(eq(executions.id, id));
      });
      return id;
    };

    it('une exécution que l’exécuteur n’a plus en main est fermée aussitôt', async () => {
      const id = await enCoursDepuis(5);
      expect(await fermerOrphelines(t.app.db, [], a('09:00'))).toBe(1);
      expect(await lire(id)).toMatchObject({
        statut: 'echouee',
        rapport: { cause: 'interrompue' },
      });
    });

    it('celle qu’il a en main, ou qu’il vient de prendre, reste ouverte', async () => {
      const id = await enCoursDepuis(5);
      expect(await fermerOrphelines(t.app.db, [id], a('09:00'))).toBe(0);
      await dans((tx) =>
        tx
          .update(executions)
          .set({ debut: new Date(a('09:00').getTime() - MIN) })
          .where(eq(executions.id, id)),
      );
      expect(await fermerOrphelines(t.app.db, [], a('09:00'))).toBe(0);
      expect((await lire(id)).statut).toBe('en_cours');
    });

    it('sans nouvelle de l’exécuteur, le serveur ferme au bout de 70 minutes', async () => {
      const id = await enCoursDepuis(69);
      await planifier(t.app.db, a('09:00'));
      expect((await lire(id)).statut).toBe('en_cours');
      await planifier(t.app.db, a('09:02'));
      expect(await lire(id)).toMatchObject({
        statut: 'echouee',
        rapport: { cause: 'interrompue' },
      });
    });
  });

  describe('nouvel essai', () => {
    it('une routine interrompue repart après 5 minutes, deux fois au plus', async () => {
      const premiere = await demander('inbox', a('06:30'));
      await echouer(premiere, a('06:40'), 'interrompue');
      await planifier(t.app.db, a('06:44'));
      expect(await toutes('inbox')).toHaveLength(1);

      for (const [heure, nombre] of [
        ['06:46', 2],
        ['07:00', 3],
        ['07:20', 3],
      ] as const) {
        await planifier(t.app.db, a(heure));
        const lignes = await toutes('inbox');
        expect(lignes).toHaveLength(nombre);
        const derniere = lignes.find((e) => e.statut === 'demandee');
        if (derniere) {
          await dans((tx) =>
            tx
              .update(executions)
              .set({ createdAt: a(heure) })
              .where(eq(executions.id, derniere.id)),
          );
          await echouer(derniere.id, a(heure), 'arret');
        }
      }
    });

    it.each([['skill'], ['connexion'], ['engagement'], ['delai'], [undefined]] as const)(
      'cause « %s » : pas de nouvel essai, il ne changerait rien',
      async (cause) => {
        await echouer(await demander('inbox', a('06:30')), a('06:40'), cause);
        await planifier(t.app.db, a('08:00'));
        expect(await toutes('inbox')).toHaveLength(1);
      },
    );

    it('jamais la question d’un partenaire, qui a sa propre reprise, ni un envoi SalesNav', async () => {
      for (const cle of ['question', 'salesnav'] as const) {
        await seulement(cle);
        await echouer(await demander(cle, a('06:30')), a('06:40'), 'interrompue');
        await planifier(t.app.db, a('08:00'));
        expect(await toutes(cle)).toHaveLength(1);
      }
    });

    it('jamais une routine mise en pause depuis', async () => {
      await echouer(await demander('inbox', a('06:30')), a('06:40'), 'interrompue');
      await seulement();
      await planifier(t.app.db, a('08:00'));
      expect(await toutes('inbox')).toHaveLength(1);
    });

    it('le pilote a relancé depuis : son lancement fait foi', async () => {
      await echouer(await demander('inbox', a('06:30')), a('06:40'), 'interrompue');
      await echouer(await demander('inbox', a('06:42'), 'pilote'), a('06:43'), 'interrompue');
      await planifier(t.app.db, a('08:00'));
      expect(await toutes('inbox')).toHaveLength(2);
    });
  });

  describe('rien à faire', () => {
    it('relance quotidienne sans tâche due : notée, jamais lancée', async () => {
      await seulement('quotidienne');
      expect(await planifier(t.app.db, a('07:01'))).toBe(0);
      expect(await toutes('quotidienne')).toMatchObject([
        { statut: 'terminee', demandePar: PLANIFIE, rapport: { cause: 'rien', echec: [] } },
      ]);
      await planifier(t.app.db, a('08:00'));
      expect(await toutes('quotidienne')).toHaveLength(1);
    });

    it('relance quotidienne avec une tâche due : demandée', async () => {
      await seulement('quotidienne');
      await tache('email');
      expect(await planifier(t.app.db, a('07:01'))).toBe(1);
      expect(await toutes('quotidienne')).toMatchObject([{ statut: 'demandee' }]);
    });

    it('un mail sans personne liée ne lance rien : Claude ne saurait pas à qui écrire', async () => {
      await seulement('quotidienne');
      await tache('email', false);
      expect(await planifier(t.app.db, a('07:01'))).toBe(0);
      expect(await toutes('quotidienne')).toMatchObject([{ rapport: { cause: 'rien' } }]);
    });

    it('des relances attendent déjà leur relecture : rien de plus, et c’est dit', async () => {
      await seulement('quotidienne');
      const { contactId, tacheId } = await tache('email');
      const contenu = { contactId, tacheIds: [tacheId], to: 'camille@exemple.test' };
      await dans((tx) =>
        tx
          .insert(propositions)
          .values({
            instanceId: i.id,
            type: 'email.brouillon',
            auteur: 'Routine',
            niveau: 'L1',
            contenu,
          }),
      );
      expect(await planifier(t.app.db, a('07:01'))).toBe(0);
      const [e] = await toutes('quotidienne');
      expect(JSON.stringify(e?.rapport)).toContain('1 relance attend votre relecture');
    });

    it('sans messagerie : des mails seulement, rien ne part ; un appel, la routine part', async () => {
      await seulement('quotidienne');
      await dans((tx) =>
        configureConnexion(tx, {
          kind: 'messagerie',
          fournisseur: 'gmail',
          etat: 'non_configuree',
        }),
      );
      await tache('email');
      expect(await planifier(t.app.db, a('07:01'))).toBe(0);
      expect(await toutes('quotidienne')).toMatchObject([
        { statut: 'terminee', rapport: { cause: 'connexion' } },
      ]);
      await dans((tx) => tx.delete(executions));
      await tache('appel');
      expect(await planifier(t.app.db, a('07:01'))).toBe(1);
    });

    it('nettoyage sans relance par mail : noté, jamais lancé', async () => {
      await seulement('nettoyage');
      await dans((tx) =>
        modifierRoutine(tx, 'nettoyage', { params: { declenchement: 'Chaque jour à 18h00' } }),
      );
      expect(await planifier(t.app.db, a('18:01'))).toBe(0);
      expect(await toutes('nettoyage')).toMatchObject([
        { statut: 'terminee', rapport: { cause: 'rien' } },
      ]);
    });

    it('revue hebdomadaire : seulement si l’espace a des affaires', async () => {
      await seulement('hebdo');
      const lundi = a('08:01', '2026-10-12');
      expect(await planifier(t.app.db, lundi)).toBe(0);
      expect(await toutes('hebdo')).toMatchObject([{ rapport: { cause: 'rien' } }]);
      await dans(async (tx) => {
        await tx.delete(executions);
        await tx
          .insert(opportunites)
          .values({ instanceId: i.id, titre: 'Affaire fictive', etape: 'qualification' });
      });
      expect(await planifier(t.app.db, lundi)).toBe(1);
    });

    it('une skill propre à l’espace cherche peut-être ailleurs : elle est lancée', async () => {
      await seulement('quotidienne');
      await dans((tx) =>
        tx
          .update(routines)
          .set({ skill: 'relance-fictive' })
          .where(eq(routines.cle, 'quotidienne')),
      );
      try {
        expect(await planifier(t.app.db, a('07:01'))).toBe(1);
      } finally {
        await dans((tx) =>
          tx
            .update(routines)
            .set({ skill: 'relance-quotidienne' })
            .where(eq(routines.cle, 'quotidienne')),
        );
      }
    });

    it('un lancement du pilote part toujours', async () => {
      await seulement('quotidienne');
      expect((await lire(await demander('quotidienne', a('07:01'), 'pilote'))).statut).toBe(
        'demandee',
      );
    });
  });

  it('le nettoyage dit ce qu’il fait : il repère les tâches, le pilote les clôture', () => {
    const textes = [
      resume('nettoyage', {}),
      ...(ROUTINES.find((r) => r.cle === 'nettoyage')?.etapes ?? []).map((e) => e.texte),
    ].join(' ');
    expect(textes).toMatch(/repère les tâches/);
    expect(textes).not.toMatch(/clôture les|Clôturer les/);
  });
});
