import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { agendaEvenements, agendas } from '../agenda/schema.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { cleDejaDansUnAutreEspace } from './cle-unique.js';
import { deposerSujet } from './depot.js';

describe('Inbox : une clé, une seule entrée pour le pilote', () => {
  let t: TestApp;
  let perso: Instance;
  let mandat: Instance;
  let autreMandat: Instance;
  let demo: Instance;

  const deposer = (i: Instance, cle: string) =>
    withInstance(t.app.db, i.id, (tx) =>
      deposerSujet(tx, {
        type: 'compte_rendu',
        titre: `Sujet ${cle}`,
        origine: 'agenda',
        source: 'routine',
        sourceId: cle,
      }),
    );

  beforeAll(async () => {
    t = await setupTestApp();
    perso = await createInstance(t.owner.db, { slug: 'cle-perso', nom: 'P', type: 'propre' });
    mandat = await createInstance(t.owner.db, { slug: 'cle-mandat', nom: 'M', type: 'mandat' });
    autreMandat = await createInstance(t.owner.db, {
      slug: 'cle-mandat-2',
      nom: 'N',
      type: 'mandat',
    });
    demo = await createInstance(t.owner.db, { slug: 'cle-demo', nom: 'D', type: 'prospect' });
    await deposer(mandat, 'agenda:evt-1');
  });
  afterAll(async () => {
    await t.drop();
  });

  const vu = (i: Instance, cle: string) => cleDejaDansUnAutreEspace(t.app.db, i, 'routine', cle);

  it('voit un sujet déjà déposé dans un autre mandat, et depuis Mon activité', async () => {
    expect(await vu(perso, 'agenda:evt-1')).toBe(true);
    expect(await vu(autreMandat, 'agenda:evt-1')).toBe(true);
  });

  it('ne compte pas l’espace lui-même : il a sa propre règle « existant »', async () => {
    expect(await vu(mandat, 'agenda:evt-1')).toBe(false);
  });

  it('ne voit rien pour une clé inconnue, ni pour une autre source', async () => {
    expect(await vu(perso, 'agenda:evt-2')).toBe(false);
    expect(await cleDejaDansUnAutreEspace(t.app.db, perso, 'os', 'agenda:evt-1')).toBe(false);
  });

  it('reconnaît un rendez-vous relu par un lien sous un autre identifiant', async () => {
    const lu = (i: Instance, eventId: string) =>
      withInstance(t.app.db, i.id, async (tx) => {
        const [a] = await tx
          .insert(agendas)
          .values({
            instanceId: currentInstance,
            fournisseur: 'lien',
            cle: 'lien',
            nom: 'Mandat',
            sorte: 'relie',
            droits: 'lecture',
          })
          .returning();
        await tx.insert(agendaEvenements).values({
          instanceId: currentInstance,
          agendaId: a!.id,
          eventId,
          cle: eventId,
          uid: 'x@google.com',
          debut: new Date('2027-01-07T10:00:00Z'),
          fin: new Date('2027-01-07T11:00:00Z'),
          version: '1',
        });
      });
    await lu(mandat, 'evt-1');
    await lu(perso, 'ev:1');
    expect(await vu(perso, 'agenda:ev:1')).toBe(true);
  });

  it('laisse une démo à part, dans les deux sens', async () => {
    expect(await vu(demo, 'agenda:evt-1')).toBe(false);
    await deposer(demo, 'agenda:evt-demo');
    expect(await vu(perso, 'agenda:evt-demo')).toBe(false);
  });
});
