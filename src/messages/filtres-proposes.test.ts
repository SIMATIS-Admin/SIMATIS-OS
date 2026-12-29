import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { messageFictif } from '../../test/message-fictif.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { rangerMessages, recalculer } from './copie.js';
import { proposerFiltres } from './filtres-proposes.js';
import { creerFiltre } from './filtres.js';
import { creerLibelle } from './libelles.js';
import { boiteDe, creerBoite } from './passage.js';
import type { MessageLu } from './types.js';

const MAINTENANT = new Date('2026-12-28T12:00:00Z');

describe('Filtres proposés d’après les libellés', () => {
  let t: TestApp;
  let siege: Instance;
  let n = 0;
  const libelles: Record<string, { id: string; cle: string }> = {};
  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, siege.id, fn);
  // `combien` mails d'un expéditeur, sous un libellé ou non.
  const mails = (
    combien: number,
    adresse: string,
    libelle: string | null,
    plus: Partial<MessageLu> = {},
  ) =>
    dans(async (tx) => {
      const b = (await boiteDe(tx))!;
      const lus = Array.from({ length: combien }, () =>
        messageFictif(`m${(n += 1)}`, {
          de: { nom: null, adresse },
          libelles: libelle ? [libelles[libelle]!.cle] : [],
          lu: true,
          ...plus,
        }),
      );
      await recalculer(tx, b, await rangerMessages(tx, b, lus, MAINTENANT));
    });
  const proposes = async () =>
    (await dans((tx) => proposerFiltres(tx, MAINTENANT))).map((f) =>
      [f.de, f.libelle.nom, f.mails, ...(f.horsBoite ? ['hors boîte'] : [])].join(' '),
    );

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
  });
  beforeEach(async () => {
    await t.owner.pool.query('delete from mail_boites');
    await creerBoite(t.app.db, siege, 'moi@exemple.example', 'infomaniak');
    for (const nom of ['Banque', 'Presse', 'Clients', 'Clients/Acme']) {
      const { id } = await dans((tx) => creerLibelle(tx, { nom, fond: null }));
      const { rows } = await t.owner.pool.query<{ cle: string }>(
        'select cle from mail_libelles where id = $1',
        [id],
      );
      libelles[nom] = { id, cle: rows[0]!.cle };
    }
  });
  afterAll(() => t.drop());

  it('un expéditeur presque toujours rangé au même endroit', async () => {
    await mails(9, 'zoe@banque.example', 'Banque');
    await mails(1, 'zoe@banque.example', null);
    // Quatre mails ne disent rien, et trois fois sur quatre n'est pas une règle.
    await mails(4, 'rare@ailleurs.example', 'Presse');
    await mails(6, 'partage@divers.example', 'Presse');
    await mails(2, 'partage@divers.example', null);
    expect(await proposes()).toEqual(['zoe@banque.example Banque 10']);
  });

  it('ne compte que ce qui a été reçu, et seulement si cela arrive encore', async () => {
    await mails(5, 'zoe@banque.example', 'Banque', { emplacements: ['corbeille'] });
    await mails(5, 'moi@exemple.example', 'Banque', { emplacements: ['envoyes'] });
    await mails(8, 'fini@ancien.example', 'Banque', { recuLe: new Date('2025-06-01T09:00:00Z') });
    expect(await proposes()).toEqual([]);
  });

  it('toute une société plutôt que trois de ses adresses, jamais une messagerie grand public', async () => {
    for (const qui of ['paul', 'anne', 'luc']) {
      await mails(3, `${qui}@acme.example`, 'Clients/Acme');
      await mails(5, `${qui}@gmail.com`, 'Presse');
    }
    expect(await proposes()).toEqual([
      '@acme.example Clients/Acme 9',
      'anne@gmail.com Presse 5',
      'luc@gmail.com Presse 5',
      'paul@gmail.com Presse 5',
    ]);
  });

  it('pas toute la société si ses adresses ne vont pas au même endroit', async () => {
    for (const qui of ['paul', 'anne', 'luc']) await mails(5, `${qui}@acme.example`, 'Clients');
    await mails(9, 'factures@acme.example', 'Banque');
    expect(await proposes()).toEqual([
      'factures@acme.example Banque 9',
      'anne@acme.example Clients 5',
      'luc@acme.example Clients 5',
      'paul@acme.example Clients 5',
    ]);
  });

  it('le libellé le plus précis quand les deux y sont toujours', async () => {
    await mails(6, 'paul@acme.example', null, {
      libelles: [libelles['Clients']!.cle, libelles['Clients/Acme']!.cle],
    });
    expect(await proposes()).toEqual(['paul@acme.example Clients/Acme 6']);
  });

  it('hors de la boîte seulement si ses mails y échappent sans même être ouverts', async () => {
    const ailleurs = { emplacements: [] as MessageLu['emplacements'] };
    // Archivés après lecture : Marc veut les voir arriver.
    await mails(6, 'zoe@banque.example', 'Banque', ailleurs);
    // Jamais ouverts et pourtant hors de la boîte : un filtre de Gmail les y a mis.
    await mails(7, 'lettre@journal.example', 'Presse', { ...ailleurs, lu: false });
    expect(await proposes()).toEqual([
      'lettre@journal.example Presse 7 hors boîte',
      'zoe@banque.example Banque 6',
    ]);
  });

  it('jamais ce qu’un filtre fait déjà', async () => {
    await mails(5, 'zoe@banque.example', 'Banque');
    await mails(5, 'paul@acme.example', 'Clients/Acme');
    await mails(5, 'lettre@journal.example', 'Presse');
    const filtre = (de: string, objet: string | null = null) =>
      dans((tx) =>
        creerFiltre(tx, { de, objet, libelleId: libelles['Presse']!.id, horsBoite: false }),
      );
    await filtre('zoe@banque.example');
    await filtre('@acme.example');
    // Celui-ci ne range que certains de ses mails.
    await filtre('lettre@journal.example', 'promo');
    expect(await proposes()).toEqual(['lettre@journal.example Presse 5']);
  });

  it('vingt au plus, les plus nombreux d’abord', async () => {
    for (let i = 0; i < 22; i += 1) await mails(5, `a${i}@s${i}.example`, 'Presse');
    await mails(6, 'zoe@banque.example', 'Banque');
    const tous = await proposes();
    expect(tous).toHaveLength(20);
    expect(tous[0]).toBe('zoe@banque.example Banque 6');
  });
});
