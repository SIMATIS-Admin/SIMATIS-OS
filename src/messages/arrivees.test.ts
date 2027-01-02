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
import {
  prospectionBrouillons,
  prospectionCampagnes,
  prospectionOccurrences,
  prospectionSuiviFroid,
} from '../prospection/schema.js';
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
    for (const table of [
      sujets,
      prospectionCampagnes,
      prospectionOccurrences,
      prospectionSuiviFroid,
      baseVivante,
    ])
      await t.owner.db.delete(table);
    await t.owner.pool.query('delete from mail_boites');
    source = new FausseBoite();
    n = 0;
    await creerBoite(t.app.db, siege, MOI);
  });

  it('une panne de la prospection n’arrête pas la copie des mails', async () => {
    source.recevoir(messageFictif('m1'));
    await t.owner.pool.query('alter table prospection_occurrences rename to indisponible');
    try {
      const probleme = await passer(t.app.db, siege, source, new Date());
      expect(probleme).toMatch(/42P01/);
    } finally {
      await t.owner.pool.query('alter table indisponible rename to prospection_occurrences');
    }
    const { rows } = await t.owner.pool.query(
      'select echecs, erreur, releve_at is not null as relevee from mail_boites',
    );
    expect(rows).toEqual([{ echecs: 0, erreur: null, relevee: true }]);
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

    it('reste réservé à Mon activité', async () => {
      const mandat = await createInstance(t.owner.db, {
        slug: 'mandat',
        nom: 'Mandat',
        type: 'mandat',
      });
      await creerBoite(t.app.db, mandat, 'moi@client.example');
      source.adresse = 'moi@client.example';
      source.recevoir(notification('l9', 'Zoé'));
      expect(await passer(t.app.db, mandat, source, new Date())).toBeNull();
      expect((await t.owner.pool.query('select cle from mail_messages')).rows).toEqual([
        { cle: 'l9' },
      ]);
      expect((await t.owner.pool.query('select 1 from sujets')).rows).toEqual([]);
    });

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

    describe('dont l’envoi n’a pas gardé son fil', () => {
      const PAUL = { nom: 'Paul Fictif', adresse: 'Paul@acme.example' };
      const lot = (touche: number, objet: string) =>
        dans(async (tx) => {
          const [campagne] = await tx
            .insert(prospectionCampagnes)
            .values({
              instanceId: currentInstance,
              mode: 'froid',
              statut: 'terminee',
              reglage: {
                offre: 'vma',
                creneaux: false,
                signatureId: null,
                suivi: { type: 'courte' },
                touchesMax: 3,
              },
            })
            .returning({ id: prospectionCampagnes.id });
          await tx.insert(prospectionBrouillons).values({
            instanceId: currentInstance,
            campagneId: campagne!.id,
            contactNom: 'Paul Fictif',
            contactEmail: 'paul@acme.example',
            objet,
            touche,
            etat: 'cree',
          });
          return campagne!.id;
        });
      const parti = (cle: string, objet: string, heures: number) =>
        messageFictif(cle, {
          cleFil: `fil-gmail-${cle}`,
          de: { nom: null, adresse: MOI },
          a: [PAUL],
          objet,
          recuLe: ilYA(heures),
          emplacements: ['envoyes'],
        });

      it('le mail parti se retrouve par son destinataire et son objet', async () => {
        const id = await occurrence({ threadId: null, lot: await lot(1, 'Vos ventes de janvier') });
        source.recevoir(parti('p1', 'Vos ventes de janvier', 47));
        await passe();
        expect(await etats()).toEqual({ [id]: 'envoye' });
        source.recevoir(reponse({ cleFil: 'fil-gmail-p1', de: PAUL }));
        await passe();
        expect(await etats()).toEqual({ [id]: 'reponse' });
      });

      it('un autre mail à la même personne, ou plus ancien, n’est pas l’envoi', async () => {
        const id = await occurrence({ threadId: null, lot: await lot(1, 'Vos ventes de janvier') });
        source.recevoir(parti('p1', 'Tout autre chose', 47));
        source.recevoir(parti('p2', 'Vos ventes de janvier', 24 * 30));
        source.recevoir(reponse({ cleFil: 'fil-gmail-p1', de: PAUL }));
        await passe();
        expect(await etats()).toEqual({ [id]: 'envoye' });
        const [o] = await dans((tx) => tx.select().from(prospectionOccurrences));
        expect(o!.threadId).toBeNull();
      });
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
