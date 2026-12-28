import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { FausseBoite } from '../../test/fausse-boite.js';
import { messageFictif } from '../../test/message-fictif.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import {
  classerDejaRecus,
  concernees,
  creerFiltre,
  listerFiltres,
  supprimerFiltre,
  type NouveauFiltre,
} from './filtres.js';
import { remettre } from './gestes.js';
import { creerLibelle, supprimerLibelle } from './libelles.js';
import { creerBoite, passer } from './passage.js';
import type { MessageLu } from './types.js';

const MOI = 'moi@exemple.example';
const MINUTE = 60_000;
const dans1h = () => new Date(Date.now() + 60 * MINUTE);
const hier = () => new Date(Date.now() - 24 * 60 * MINUTE);

describe('Filtres', () => {
  let t: TestApp;
  let siege: Instance;
  let source: FausseBoite;
  let presse: string;
  let n: number;
  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, siege.id, fn);
  const passe = () => passer(t.app.db, siege, source, new Date(Date.now() + ++n * MINUTE));
  const arrive = async (...mails: MessageLu[]) => {
    for (const m of mails) source.recevoir(m);
    await passe();
  };
  const filtre = async (o: Partial<NouveauFiltre> = {}) =>
    (await dans((tx) =>
      creerFiltre(tx, {
        de: 'paul@acme.example',
        objet: null,
        libelleId: presse,
        horsBoite: true,
        ...o,
      }),
    ))!;
  // cle : emplacements, libellés, à reporter.
  const etats = async () => {
    const { rows } = await t.owner.pool.query<{ cle: string; e: string }>(`
      select m.cle, concat_ws(' ', nullif(array_to_string(m.emplacements, ' '), ''),
        (select string_agg('#' || l.nom, ' ' order by l.nom) from mail_message_libelles x
          join mail_libelles l on l.id = x.libelle_id where x.message_id = m.id),
        case when m.a_pousser_at is not null then 'à pousser' end) e
      from mail_messages m order by m.cle`);
    return Object.fromEntries(rows.map((r) => [r.cle, r.e]));
  };

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
  });
  beforeEach(async () => {
    n = 0;
    await t.owner.pool.query('delete from mail_boites');
    source = new FausseBoite();
    source.fournisseur = 'infomaniak';
    await creerBoite(t.app.db, siege, MOI, 'infomaniak');
    presse = (await dans((tx) => creerLibelle(tx, { nom: 'Presse', fond: null }))).id;
  });
  afterAll(() => t.drop());

  it('classe les nouveaux mails reçus, et eux seuls', async () => {
    await filtre();
    const autre = { nom: null, adresse: 'zoe@ailleurs.example' };
    await arrive(
      messageFictif('ancien', { recuLe: hier() }),
      messageFictif('nouveau', { recuLe: dans1h() }),
      messageFictif('autre', { recuLe: dans1h(), de: autre }),
      messageFictif('spam', { recuLe: dans1h(), emplacements: ['spam'] }),
    );
    expect(await etats()).toEqual({
      ancien: 'boite',
      nouveau: '#Presse à pousser',
      autre: 'boite',
      spam: 'spam',
    });
  });

  it('ne reclasse pas un mail que Marc a remis dans sa boîte', async () => {
    await filtre();
    await arrive(messageFictif('a', { recuLe: dans1h() }));
    await t.owner.pool.query(
      "update mail_messages set emplacements = '{boite}', a_pousser_at = null",
    );
    source.recevoir(messageFictif('a', { recuLe: dans1h(), libellesQuittes: [] }));
    await passe();
    expect(await etats()).toEqual({ a: 'boite #Presse' });
  });

  it('reconnaît une société, un objet sans accents, et cumule les filtres', async () => {
    const devis = (await dans((tx) => creerLibelle(tx, { nom: 'Devis', fond: null }))).id;
    await filtre({ de: '@acme.example', horsBoite: false });
    await filtre({ de: null, objet: 'DÉVIS n°', libelleId: devis, horsBoite: false });
    await arrive(
      messageFictif('a', { recuLe: dans1h(), objet: 'Re: devis N° 12' }),
      messageFictif('b', {
        recuLe: dans1h(),
        objet: null,
        de: { nom: null, adresse: 'p@pasacme.example' },
      }),
    );
    expect(await etats()).toEqual({ a: 'boite #Devis #Presse à pousser', b: 'boite' });
  });

  it('compte et classe aussi les mails déjà reçus, puis les remet', async () => {
    await arrive(
      messageFictif('a', { recuLe: hier() }),
      messageFictif('b', { recuLe: hier(), cleFil: 'fil-a' }),
      messageFictif('c', { recuLe: hier() }),
      messageFictif('jete', { recuLe: hier(), emplacements: ['corbeille'] }),
      messageFictif('parti', { recuLe: hier(), emplacements: ['envoyes'] }),
    );
    const avant = await etats();
    const f = await filtre();
    expect(await dans((tx) => concernees(tx, { de: 'paul@acme.example', objet: null }))).toBe(2);
    const fait = await dans((tx) => classerDejaRecus(tx, f.id, new Date()));
    expect(fait.conversations).toBe(2);
    expect(await etats()).toMatchObject({
      a: '#Presse à pousser',
      c: '#Presse à pousser',
      jete: 'corbeille',
      parti: 'envoyes',
    });
    await dans((tx) => remettre(tx, fait.avant, new Date()));
    const rendus = Object.entries(await etats()).map(([k, e]) => [k, e.replace(' à pousser', '')]);
    expect(Object.fromEntries(rendus)).toEqual(avant);
  });

  it('se liste, se supprime, et part avec son libellé', async () => {
    const f = await filtre({ objet: 'Lettre' });
    const g = await filtre({ libelleId: null });
    expect(await dans((tx) => listerFiltres(tx))).toEqual([
      {
        id: f.id,
        de: 'paul@acme.example',
        objet: 'Lettre',
        libelle: { id: presse, nom: 'Presse' },
        horsBoite: true,
      },
      { id: g.id, de: 'paul@acme.example', objet: null, libelle: null, horsBoite: true },
    ]);
    await dans((tx) => supprimerLibelle(tx, presse));
    expect((await dans((tx) => listerFiltres(tx))).map((x) => x.id)).toEqual([g.id]);
    expect(await dans((tx) => supprimerFiltre(tx, g.id))).toBe(true);
    expect(await dans((tx) => supprimerFiltre(tx, g.id))).toBe(false);
  });
});
