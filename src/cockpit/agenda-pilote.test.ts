import { afterAll, beforeAll, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { agendaEvenements, agendas } from '../agenda/schema.js';
import { connexions } from '../connexions/schema.js';
import { configureConnexion } from '../connexions/service.js';
import { rendezVous } from '../crm/schema.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { agendaDuPilote } from './agenda-pilote.js';

const MAINTENANT = new Date('2027-01-07T08:00:00Z');
const debut = new Date('2027-01-07T10:00:00Z');
const fin = new Date('2027-01-07T11:00:00Z');

let t: TestApp;
let siege: Instance;
let mandat: Instance;

beforeAll(async () => {
  t = await setupTestApp();
  siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
  mandat = await createInstance(t.owner.db, { slug: 'mandat', nom: 'Mandat', type: 'mandat' });
});
afterAll(() => t.drop());

// L'agenda du mandat, tenu chez Google, est aussi relié par un lien dans Mon activité.
const poser = (i: Instance, fournisseur: 'google' | 'lien', eventId: string, idOs: string | null) =>
  withInstance(t.app.db, i.id, async (tx) => {
    await configureConnexion(tx, {
      kind: 'agenda',
      fournisseur: 'google-agenda',
      reglages: { adresses: ['moi@exemple.example'] },
    });
    const [a] = await tx
      .insert(agendas)
      .values({
        instanceId: currentInstance,
        fournisseur,
        cle: fournisseur,
        nom: 'Mandat',
        sorte: fournisseur === 'lien' ? 'relie' : 'moi',
        droits: 'lecture',
        suivi: true,
        releveLe: MAINTENANT,
      })
      .returning();
    const commun = { instanceId: currentInstance, titre: 'Point Acme', debut, fin };
    await tx.insert(agendaEvenements).values({
      ...commun,
      agendaId: a!.id,
      eventId,
      cle: eventId,
      uid: 'x@google.com',
      idOs,
      version: '1',
    });
    if (idOs) await tx.insert(rendezVous).values({ ...commun, eventId: idOs, statut: 'rdv' });
  });

it('créé dans l’espace d’un mandat et relu par un lien : une seule fois, avec son espace', async () => {
  await poser(mandat, 'google', 'os:1', 'os:1');
  await poser(siege, 'lien', 'ev:1', null);
  await t.owner.db.update(connexions).set({ etat: 'ok', derniereSynchro: MAINTENANT });
  const lu = await agendaDuPilote(
    t.app.db,
    siege,
    [siege, mandat],
    { secretsDir: '/nulle-part', realWrites: false },
    { debut: MAINTENANT, fin: new Date('2027-01-08T00:00:00Z'), maintenant: MAINTENANT },
  );
  expect(lu.rdv.map((e) => e.id)).toEqual(['os:1']);
  expect(lu.espaces.get('os:1')).toBe('mandat');
});
