import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import type { Tx } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { bilanRoutines } from './bilan.js';
import { signalerPoste } from './sante.js';
import { executions, postes, type CauseExecution, type CleRoutine } from './schema.js';
import {
  demanderExecution,
  demarrerExecution,
  echouerExecution,
  modifierRoutine,
  noterSansLancer,
  terminerExecution,
} from './service.js';

const PLANIFIE = 'planification';
// Jeudi 8 octobre 2026, heure de Paris (UTC+2). L'Inbox part à 6 h 30, les relances à 7 h.
const a = (heure: string, jour = '2026-10-08') => new Date(`${jour}T${heure}:00+02:00`);

describe('bilan du matin', () => {
  let t: TestApp;
  let propre: Instance;
  let mandat: Instance;
  let demo: Instance;

  const dans = <T>(i: Instance, fn: (tx: Tx) => Promise<T>) => withInstance(t.app.db, i.id, fn);
  const dater = (i: Instance, id: string, dates: Partial<typeof executions.$inferInsert>) =>
    dans(i, (tx) => tx.update(executions).set(dates).where(eq(executions.id, id)));
  const demander = async (i: Instance, cle: CleRoutine, le: Date, par = PLANIFIE) => {
    const { id } = await dans(i, (tx) => demanderExecution(tx, cle, par));
    await dater(i, id, { createdAt: le });
    return id;
  };
  const finir = async (i: Instance, cle: CleRoutine, le: Date, par = PLANIFIE) => {
    const id = await demander(i, cle, le, par);
    await dans(i, async (tx) => {
      await demarrerExecution(tx, id);
      await terminerExecution(tx, id, { fait: ['Fait'], attente: [], echec: [] }, 'test');
    });
    await dater(i, id, { createdAt: le, debut: le, fin: le });
  };
  const echouer = async (
    i: Instance,
    cle: CleRoutine,
    le: Date,
    cause?: CauseExecution,
    par = PLANIFIE,
  ) => {
    const id = await demander(i, cle, le, par);
    await dans(i, (tx) => echouerExecution(tx, id, 'Panne fictive', 'test', cause));
    await dater(i, id, { createdAt: le, fin: le });
  };
  const poste = (vu: Date, claude: 'ok' | 'deconnecte' | 'limite' | 'reseau' = 'ok') =>
    signalerPoste(
      t.owner.db,
      {
        nom: 'mac-fictif',
        claude: '2.1',
        skills: [],
        etat: { claude, depuis: a('06:10').toISOString() },
      },
      vu,
    );
  const notes = (vu: Date, depuis: Date) =>
    signalerPoste(
      t.owner.db,
      {
        nom: 'mac-fictif',
        claude: '2.1',
        skills: [],
        etat: {
          claude: 'ok',
          depuis: a('06:10').toISOString(),
          notes: { raison: 'github', nombre: 3, depuis: depuis.toISOString() },
        },
      },
      vu,
    );
  const bilan = (le: Date, i = propre) => bilanRoutines(t.app.db, i, le);
  const cellule = async (le: Date, cle: CleRoutine, i = mandat) =>
    (await bilan(le, i)).espaces[0]?.cases.find((c) => c.cle === cle);

  beforeAll(async () => {
    t = await setupTestApp();
    propre = await createInstance(t.owner.db, {
      slug: 'atelier',
      nom: 'Atelier',
      type: 'propre',
      config: { modules: ['cerveau'] },
    });
    mandat = await createInstance(t.owner.db, {
      slug: 'mandat-a',
      nom: 'Mandat A',
      type: 'mandat',
    });
    demo = await createInstance(t.owner.db, { slug: 'demo', nom: 'Démo', type: 'prospect' });
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    await t.owner.db.delete(postes);
    for (const i of [propre, mandat, demo]) await dans(i, (tx) => tx.delete(executions));
  });

  describe('périmètre', () => {
    it('Mon activité voit ses mandats, jamais les démos ; un mandat ne voit que lui', async () => {
      expect((await bilan(a('08:00'))).espaces.map((e) => e.slug)).toEqual(['atelier', 'mandat-a']);
      expect((await bilan(a('08:00'), mandat)).espaces.map((e) => e.slug)).toEqual(['mandat-a']);
    });
  });

  describe('blocage', () => {
    it('rien à signaler quand tout va bien', async () => {
      await poste(a('08:00'));
      expect(await bilan(a('08:00'))).toMatchObject({ blocage: null, enAttente: 0, echecs: [] });
    });

    it('Claude déconnecté se signale même si rien n’attend encore', async () => {
      await poste(a('08:00'), 'deconnecte');
      expect((await bilan(a('08:00'))).blocage).toEqual({
        type: 'deconnecte',
        depuis: a('06:10').toISOString(),
      });
    });

    it.each(['limite', 'reseau'] as const)(
      '%s : signalée seulement si une demande attend',
      async (type) => {
        await poste(a('08:00'), type);
        expect((await bilan(a('08:00'))).blocage).toBeNull();
        await demander(mandat, 'inbox', a('06:30'));
        expect(await bilan(a('08:00'))).toMatchObject({ blocage: { type }, enAttente: 1 });
      },
    );

    it('Mac muet : signalé seulement si une demande attend, avec son dernier signe de vie', async () => {
      await poste(a('06:12'));
      expect((await bilan(a('08:00'))).blocage).toBeNull();
      await demander(mandat, 'inbox', a('06:30'));
      expect((await bilan(a('08:00'))).blocage).toEqual({
        type: 'mac',
        depuis: a('06:12').toISOString(),
      });
    });

    it('Mac muet et Claude déconnecté : c’est le Mac qu’il faut d’abord réveiller', async () => {
      await poste(a('06:12'), 'deconnecte');
      await demander(mandat, 'inbox', a('06:30'));
      expect((await bilan(a('08:00'))).blocage?.type).toBe('mac');
    });

    it('l’état du Mac et de Claude est toujours donné, même quand rien n’attend', async () => {
      expect((await bilan(a('08:00'))).poste).toEqual({ etat: 'jamais', claude: 'ok' });
      await poste(a('08:00'), 'limite');
      expect((await bilan(a('08:00'))).poste).toEqual({ etat: 'eveille', claude: 'limite' });
      expect((await bilan(a('09:00'))).poste).toEqual({ etat: 'muet', claude: 'limite' });
    });

    it('notes du second cerveau en attente : dites au bout d’une heure, chez leur propriétaire', async () => {
      await notes(a('08:00'), a('07:01'));
      expect((await bilan(a('08:00'))).notes).toBeNull();
      await notes(a('08:00'), a('07:00'));
      expect((await bilan(a('08:00'))).notes).toEqual({
        raison: 'github',
        nombre: 3,
        depuis: a('07:00').toISOString(),
      });
      expect((await bilan(a('08:00'), mandat)).notes).toBeNull();
      // Mac muet : l'état date, rien ne dit que les notes attendent encore.
      expect((await bilan(a('09:00'))).notes).toBeNull();
    });

    it('un envoi SalesNav n’attend pas le réveil du Mac : il ne compte pas', async () => {
      await poste(a('06:12'));
      const actif = (v: boolean) =>
        dans(propre, (tx) => modifierRoutine(tx, 'salesnav', { actif: v }));
      await actif(true);
      await demander(propre, 'salesnav', a('07:59'), 'pilote');
      expect(await bilan(a('08:00'))).toMatchObject({ blocage: null, enAttente: 0 });
      await actif(false);
    });

    it('exécuteur jamais vu : le Mac, sans date', async () => {
      await demander(mandat, 'inbox', a('06:30'));
      expect((await bilan(a('08:00'))).blocage).toEqual({ type: 'mac', depuis: null });
    });
  });

  describe('échecs', () => {
    beforeEach(() => poste(a('08:00')));

    it('une routine interrompue qui sera refaite n’est pas un échec', async () => {
      await echouer(mandat, 'inbox', a('06:31'), 'interrompue');
      expect((await bilan(a('08:00'))).echecs).toEqual([]);
      expect(await cellule(a('08:00'), 'inbox')).toMatchObject({ etat: 'attente' });
    });

    it('après trois essais, elle en est un', async () => {
      for (const h of ['06:31', '06:40', '06:50']) await echouer(mandat, 'inbox', a(h), 'arret');
      expect((await bilan(a('08:00'))).echecs).toEqual([
        { slug: 'mandat-a', espace: 'Mandat A', routine: 'Routine Inbox', detail: 'Panne fictive' },
      ]);
      expect(await cellule(a('08:00'), 'inbox')).toMatchObject({
        etat: 'echec',
        detail: 'Panne fictive',
      });
    });

    it('un passage réussi depuis efface l’échec', async () => {
      await echouer(mandat, 'inbox', a('06:31'), 'skill');
      expect((await bilan(a('08:00'))).echecs).toHaveLength(1);
      await finir(mandat, 'inbox', a('07:30'), 'pilote');
      expect((await bilan(a('08:00'))).echecs).toEqual([]);
    });

    it('un lancement du pilote raté n’efface pas le passage réussi du matin', async () => {
      await finir(mandat, 'quotidienne', a('07:00'));
      await echouer(mandat, 'quotidienne', a('07:50'), 'skill', 'pilote');
      expect((await bilan(a('08:00'))).echecs).toEqual([]);
      expect(await cellule(a('08:00'), 'quotidienne')).toMatchObject({
        etat: 'fait',
        heure: a('07:00').toISOString(),
      });
    });

    it('passage prévu raté, puis raté aussi par le pilote : toujours un échec', async () => {
      await echouer(mandat, 'inbox', a('06:31'), 'skill');
      await echouer(mandat, 'inbox', a('07:30'), 'skill', 'pilote');
      expect((await bilan(a('08:00'))).echecs).toHaveLength(1);
    });

    it('la question d’un partenaire sera reposée : un échec seulement au troisième raté', async () => {
      await echouer(propre, 'question', a('06:31'), 'interrompue');
      await echouer(propre, 'question', a('07:32'), 'skill');
      expect((await bilan(a('08:00'))).echecs).toEqual([]);
      await echouer(propre, 'question', a('08:33'), 'skill');
      expect((await bilan(a('09:00'))).echecs).toHaveLength(1);
    });

    it('un lancement du pilote, sans passage prévu, ne remonte pas ici', async () => {
      await echouer(mandat, 'hebdo', a('07:00'), 'arret', 'pilote');
      expect((await bilan(a('08:00'))).echecs).toEqual([]);
    });

    it('une connexion à brancher n’est pas une panne', async () => {
      await echouer(mandat, 'inbox', a('06:31'), 'connexion');
      expect((await bilan(a('08:00'))).echecs).toEqual([]);
      expect(await cellule(a('08:00'), 'inbox')).toMatchObject({
        etat: 'connexion',
        detail: 'Panne fictive',
      });
    });

    it('mise en pause depuis : ni échec à signaler, ni « rien à faire » ; réactivée, elle repart', async () => {
      await echouer(mandat, 'inbox', a('06:31'), 'skill');
      await demander(mandat, 'quotidienne', a('07:00'));
      const actif = (v: boolean) =>
        dans(mandat, async (tx) => {
          for (const cle of ['inbox', 'quotidienne'] as const)
            await modifierRoutine(tx, cle, { actif: v });
        });
      await actif(false);
      try {
        expect((await bilan(a('08:00'))).echecs).toEqual([]);
        expect(await cellule(a('08:00'), 'quotidienne')).toMatchObject({ etat: 'pause' });
      } finally {
        await actif(true);
      }
      expect(await cellule(a('08:00'), 'quotidienne')).toMatchObject({ etat: 'attente' });
    });

    it('un échec d’hier ne compte plus', async () => {
      await echouer(mandat, 'inbox', a('06:31', '2026-10-07'), 'skill');
      expect((await bilan(a('08:00'))).echecs).toEqual([]);
    });
  });

  describe('cases', () => {
    it('avant l’heure : prévu ; un jour sans passage : pas aujourd’hui', async () => {
      expect(await cellule(a('06:00'), 'inbox')).toMatchObject({
        etat: 'prevu',
        heure: a('06:30').toISOString(),
      });
      // Samedi : les routines des jours ouvrés se reposent.
      expect(await cellule(a('08:00', '2026-10-10'), 'inbox')).toMatchObject({ etat: 'repos' });
      expect(await cellule(a('08:00', '2026-10-10'), 'tri')).toMatchObject({ etat: 'repos' });
    });

    it('demandée, en cours, puis faite, avec l’heure', async () => {
      const id = await demander(mandat, 'inbox', a('06:30'));
      expect(await cellule(a('06:31'), 'inbox')).toMatchObject({ etat: 'attente' });
      await dans(mandat, (tx) => demarrerExecution(tx, id));
      expect(await cellule(a('06:32'), 'inbox')).toMatchObject({ etat: 'cours' });
      await dans(mandat, (tx) => tx.delete(executions));
      await finir(mandat, 'inbox', a('06:40'));
      expect(await cellule(a('08:00'), 'inbox')).toMatchObject({
        etat: 'fait',
        heure: a('06:40').toISOString(),
      });
    });

    it('rien à faire et connexion manquante gardent leur raison', async () => {
      await dans(mandat, async (tx) => {
        await noterSansLancer(tx, 'quotidienne', PLANIFIE, { cause: 'rien', texte: 'Rien' });
        await noterSansLancer(tx, 'nettoyage', PLANIFIE, { cause: 'connexion', texte: 'Sans' });
      });
      const le = new Date();
      expect(await cellule(le, 'quotidienne')).toMatchObject({ etat: 'rien', detail: 'Rien' });
      expect(await cellule(le, 'nettoyage')).toMatchObject({ etat: 'connexion', detail: 'Sans' });
    });

    it('le tri suit l’Inbox : prévu tant qu’elle n’est pas faite, puis rien à trier', async () => {
      expect(await cellule(a('06:00'), 'tri')).toMatchObject({ etat: 'prevu', heure: null });
      await demander(mandat, 'inbox', a('06:30'));
      expect(await cellule(a('08:00'), 'tri')).toMatchObject({ etat: 'attente' });
      await dans(mandat, (tx) => tx.delete(executions));
      await finir(mandat, 'inbox', a('06:40'));
      expect(await cellule(a('08:00'), 'tri')).toMatchObject({ etat: 'rien' });
    });

    it('Inbox en échec : le tri n’a pas eu lieu, sans compter un second échec', async () => {
      await echouer(mandat, 'inbox', a('06:31'), 'skill');
      expect(await cellule(a('08:00'), 'tri')).toMatchObject({
        etat: 'repos',
        detail: 'Non fait',
      });
      expect((await bilan(a('08:00'))).echecs).toHaveLength(1);
    });

    it('Inbox arrêtée faute de messagerie : le tri n’a pas eu lieu', async () => {
      await echouer(mandat, 'inbox', a('06:31'), 'connexion');
      expect(await cellule(a('08:00'), 'tri')).toMatchObject({ etat: 'repos', detail: 'Non fait' });
    });

    it('une démo ne tourne qu’à la demande : rien n’y attend jamais', async () => {
      const cases = async (le: Date) => (await bilan(le, demo)).espaces[0]?.cases ?? [];
      expect((await cases(a('09:00'))).map((c) => c.etat)).toEqual(Array(4).fill('demande'));
      await finir(demo, 'inbox', a('08:30'), 'pilote');
      expect((await cases(a('09:00')))[0]).toMatchObject({ cle: 'inbox', etat: 'fait' });
    });

    it('en pause ou à la demande', async () => {
      await dans(mandat, async (tx) => {
        await modifierRoutine(tx, 'quotidienne', { actif: false });
        await modifierRoutine(tx, 'nettoyage', {
          params: { declenchement: 'À la demande seulement' },
        });
      });
      try {
        expect(await cellule(a('08:00'), 'quotidienne')).toMatchObject({ etat: 'pause' });
        expect(await cellule(a('08:00'), 'nettoyage')).toMatchObject({ etat: 'demande' });
      } finally {
        await dans(mandat, async (tx) => {
          await modifierRoutine(tx, 'quotidienne', { actif: true });
          await modifierRoutine(tx, 'nettoyage', {
            params: { declenchement: 'Après chaque envoi de relances' },
          });
        });
      }
    });
  });
});
