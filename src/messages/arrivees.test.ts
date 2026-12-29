import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { FausseBoite } from '../../test/fausse-boite.js';
import { insererFiche } from '../../test/fiche-base.js';
import { messageFictif } from '../../test/message-fictif.js';
import { baseVivante } from '../base-vivante/schema.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import { actualiserLinkedin } from '../inbox/linkedin.js';
import { sujets } from '../inbox/schema.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { prospectionOccurrences, prospectionSuiviFroid } from '../prospection/schema.js';
import { notificationsLinkedin } from './linkedin.js';
import { creerBoite, passer } from './passage.js';

const MOI = 'moi@exemple.example';
const HEURE = 3_600_000;
const FIL = 'fil-de-campagne-1';
const LINKEDIN = { nom: 'LinkedIn', adresse: 'messaging-digest-noreply@linkedin.com' };

describe('Un mail copié met à jour l’Inbox et la prospection au même passage', () => {
  let t: TestApp;
  let siege: Instance;
  let source: FausseBoite;
  let n: number;

  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, siege.id, fn);
  const ilYA = (heures: number) => new Date(Date.now() - heures * HEURE);
  const passe = async () => {
    n += 1;
    expect(await passer(t.app.db, siege, source, new Date(Date.now() + n * 60_000))).toBeNull();
  };

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    for (const table of [sujets, prospectionOccurrences, prospectionSuiviFroid, baseVivante])
      await t.owner.db.delete(table);
    await t.owner.pool.query('delete from mail_boites');
    source = new FausseBoite();
    n = 0;
    await creerBoite(t.app.db, siege, MOI);
  });

  describe('LinkedIn', () => {
    const notification = (cle: string, prenom: string) =>
      messageFictif(cle, {
        de: LINKEDIN,
        objet: `${prenom} vient de vous envoyer un message`,
        recuLe: ilYA(1),
        automatique: true,
      });
    const entrees = () =>
      dans((tx) => tx.select({ titre: sujets.titre, cle: sujets.sourceId }).from(sujets));

    it('le message a son entrée tout de suite, une seule fois', async () => {
      source.recevoir(notification('l1', 'Inès'));
      await passe();
      expect(await entrees()).toEqual([{ titre: 'Message LinkedIn de Inès', cle: 'l1' }]);
      await passe();
      // Le passage de 9 h revoit la même notification.
      await dans((tx) => actualiserLinkedin(tx, () => notificationsLinkedin(tx, 14)));
      expect(await entrees()).toHaveLength(1);
      source.recevoir(notification('l2', 'Paul'));
      await passe();
      expect(await entrees()).toHaveLength(2);
    });

    it('une entrée classée ne revient pas', async () => {
      source.recevoir(notification('l1', 'Inès'));
      await passe();
      await t.owner.db.update(sujets).set({ statut: 'traite', traiteAt: new Date() });
      await passe();
      expect(await entrees()).toHaveLength(1);
    });
  });

  describe('réponse à une campagne', () => {
    type Occurrence = Partial<typeof prospectionOccurrences.$inferInsert>;
    const occurrence = (plus: Occurrence = {}) =>
      dans(async (tx) => {
        const [o] = await tx
          .insert(prospectionOccurrences)
          .values({
            instanceId: currentInstance,
            mode: 'relance',
            contactNom: 'Paul Fictif',
            theme: 'premier',
            etat: 'envoye',
            threadId: FIL,
            envoyeAt: ilYA(48),
            createdAt: ilYA(50),
            ...plus,
          })
          .returning({ id: prospectionOccurrences.id });
        return o!.id;
      });
    const etats = async () => {
      const lignes = await dans((tx) => tx.select().from(prospectionOccurrences));
      return Object.fromEntries(lignes.map((o) => [o.id, o.etat]));
    };
    const reponse = (plus: Parameters<typeof messageFictif>[1] = {}) =>
      messageFictif('r1', { cleFil: FIL, recuLe: ilYA(2), ...plus });

    it('le mail reçu dans son fil la passe à « réponse »', async () => {
      const [id, ailleurs] = [await occurrence(), await occurrence({ threadId: 'un-autre-fil' })];
      source.recevoir(reponse());
      await passe();
      expect(await etats()).toEqual({ [id]: 'reponse', [ailleurs]: 'envoye' });
    });

    it('un contact à froid ne sera plus proposé', async () => {
      const baseId = await insererFiche(t.owner.db, {
        instanceId: siege.id,
        entreprise: 'Acme',
        nom: 'Fictif',
        zone: 'prospectable',
        provenance: 'essai',
      });
      await dans((tx) =>
        tx
          .insert(prospectionSuiviFroid)
          .values({ instanceId: currentInstance, baseId, statut: 'actif' }),
      );
      await occurrence({ mode: 'froid', baseId });
      source.recevoir(reponse());
      await passe();
      const [suivi] = await dans((tx) => tx.select().from(prospectionSuiviFroid));
      expect(suivi!.statut).toBe('repondu');
    });

    it.each([
      ['une réponse automatique', { automatique: true }],
      ['le mail de Marc', { de: { nom: null, adresse: MOI }, emplacements: ['envoyes' as const] }],
      ['un mail reçu avant l’envoi', { recuLe: ilYA(72) }],
      ['un indésirable', { emplacements: ['spam' as const] }],
    ])('%s ne change rien', async (_nom, plus) => {
      const id = await occurrence();
      source.recevoir(reponse(plus));
      await passe();
      expect(await etats()).toEqual({ [id]: 'envoye' });
    });

    it('un rendez-vous obtenu reste un rendez-vous', async () => {
      const id = await occurrence({ etat: 'rdv' });
      source.recevoir(reponse());
      await passe();
      expect(await etats()).toEqual({ [id]: 'rdv' });
    });

    it('à plusieurs relances dans le même fil, la dernière partie avant la réponse', async () => {
      const [premiere, seconde, brouillon] = [
        await occurrence({ envoyeAt: ilYA(96), createdAt: ilYA(96) }),
        await occurrence({ touche: 2 }),
        await occurrence({ touche: 3, etat: 'brouillon', envoyeAt: null, createdAt: ilYA(3) }),
      ];
      source.recevoir(reponse());
      await passe();
      expect(await etats()).toEqual({
        [premiere]: 'envoye',
        [seconde]: 'reponse',
        [brouillon]: 'brouillon',
      });
    });
  });
});
