import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { agendaFictif, evenementFictif, fausseSource } from '../../test/evenement-fictif.js';
import { agendaAJour } from '../agenda/acces.js';
import { agendas } from '../agenda/schema.js';
import { connexions } from '../connexions/schema.js';
import { configureConnexion } from '../connexions/service.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import type { ToolCtx } from '../mcp/tools.js';
import { prochainesHeuresPrises } from './outils-mcp.js';

const MAINTENANT = new Date('2027-01-11T08:00:00Z');
const plusTard = (minutes: number) => new Date(MAINTENANT.getTime() + minutes * 60_000);

describe('Heures prises avant de proposer un créneau', () => {
  let t: TestApp;
  let instance: Instance;
  let f: ReturnType<typeof fausseSource>;
  const prises = (quand: Date) =>
    withInstance(t.app.db, instance.id, (tx) =>
      prochainesHeuresPrises(
        {
          tx,
          instance,
          deps: {
            db: t.app.db,
            secretsDir: '/inexistant',
            ouvrir: () => Promise.resolve(f.source),
          },
        } as unknown as ToolCtx,
        quand,
      ),
    );

  beforeAll(async () => {
    t = await setupTestApp();
    instance = await createInstance(t.owner.db, { slug: 'pilote', nom: 'Pilote', type: 'propre' });
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    await t.owner.db.delete(agendas);
    await t.owner.db.delete(connexions);
    await withInstance(t.app.db, instance.id, (tx) =>
      configureConnexion(tx, {
        kind: 'agenda',
        fournisseur: 'google-agenda',
        reglages: { calendriers: ['primary', 'salle'] },
      }),
    );
    f = fausseSource();
    f.etat.agendas = [
      agendaFictif('moi@exemple.example', { principal: true }),
      agendaFictif('salle', { nom: 'Salle' }),
    ];
    f.contenu.set('salle', { evenements: [evenementFictif('un')] });
    await agendaAJour(
      t.app.db,
      instance,
      { secretsDir: '/inexistant', ouvrir: () => Promise.resolve(f.source) },
      { maintenant: MAINTENANT },
    );
  });

  it('un agenda coché pas relu depuis plus d’une heure arrête tout, et le dit', async () => {
    f.contenu.set('salle', new Error('panne'));
    expect(await prises(plusTard(50))).toHaveLength(1);
    await expect(prises(plusTard(70))).rejects.toThrow(
      'Pas de créneau proposé : l’OS n’a pas pu relire l’agenda « Salle » depuis plus d’une heure. S’il n’existe plus, il se décoche dans Paramètres > Connexions.',
    );
    await t.owner.db.update(agendas).set({ suivi: false }).where(eq(agendas.cle, 'salle'));
    expect(await prises(plusTard(80))).toEqual([]);
  });
});
