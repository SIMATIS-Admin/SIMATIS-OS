import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { FausseBoite } from '../../test/fausse-boite.js';
import { messageFictif } from '../../test/message-fictif.js';
import type { Tx } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { creerBoite, passer } from '../messages/passage.js';
import { mailConversations } from '../messages/schema.js';
import { SourceIndisponible, type MessageLu } from '../messages/types.js';
import { avecReponses, PAR_PASSAGE } from './invitations.js';
import { agendaInvitations } from './schema.js';
import type { Invite } from './types.js';

const MOI = 'moi@exemple.example';
const H = Date.UTC(2027, 0, 4, 8);
const minute = (n: number) => new Date(H + n * 60_000);
const LE_7 = new Date('2027-01-07T08:00:00Z');

const reponse = (qui: string, partstat: string, plus: string[] = []) =>
  [
    'BEGIN:VCALENDAR',
    'METHOD:REPLY',
    'BEGIN:VEVENT',
    'UID:visio-1',
    'DTSTART:20270107T080000Z',
    `ATTENDEE;PARTSTAT=${partstat}:mailto:${qui}`,
    ...plus,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

describe('Les réponses des invités, reçues par mail', () => {
  let t: TestApp;
  let siege: Instance;
  let boite: FausseBoite;
  let n: number;

  const dans = <T>(fn: (tx: Tx) => Promise<T>) => withInstance(t.app.db, siege.id, fn);
  const passe = () => passer(t.app.db, siege, boite, minute(n++));
  function recevoir(cle: string, ics: string | null, plus: Partial<MessageLu> = {}, taille = 500) {
    // Une réponse vient de celui qui la donne.
    const qui = /METHOD:REPLY[^]*ATTENDEE[^:]*:mailto:(\S+)/.exec(ics ?? '')?.[1];
    boite.recevoir(
      messageFictif(cle, {
        recuLe: minute(n),
        ...(qui ? { de: { nom: null, adresse: qui } } : {}),
        pieces: [{ cle: '2', nom: 'invite.ics', type: 'text/calendar', taille, cid: null }],
        ...plus,
      }),
    );
    if (ics !== null) boite.contenus.set(`${cle}/2`, Buffer.from(ics));
  }
  const invites = (...adresses: string[]): Invite[] =>
    adresses.map((adresse) => ({ adresse, nom: null, reponse: 'attente' }));
  const evenement = { uid: 'visio-1', occurrence: '', debut: LE_7 };
  const reponses = async (
    plus: Partial<typeof evenement> = {},
    qui = invites('claire@boreal.example', 'hugo@verdance.example'),
  ) => {
    const [e] = await dans((tx) => avecReponses(tx, [{ ...evenement, ...plus, invites: qui }]));
    return e!.invites.map((i) => i.reponse);
  };

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
  });
  beforeEach(async () => {
    await t.owner.pool.query('delete from agenda_invitations; delete from mail_boites');
    boite = new FausseBoite();
    n = 0;
    await creerBoite(t.app.db, siege, MOI);
  });
  afterAll(() => t.drop());

  it('un oui se voit sur le rendez-vous ; les autres attendent toujours', async () => {
    recevoir('m1', reponse('claire@boreal.example', 'ACCEPTED'));
    await passe();
    expect(await reponses()).toEqual(['oui', 'attente']);
  });

  it('la dernière réponse gagne, même si les mails arrivent dans le désordre', async () => {
    const le = (h: string) => [`DTSTAMP:20270104T${h}0000Z`];
    recevoir('m1', reponse('claire@boreal.example', 'DECLINED', le('07')));
    recevoir('m2', reponse('claire@boreal.example', 'ACCEPTED', le('06')));
    await passe();
    expect(await reponses()).toEqual(['non', 'attente']);
  });

  it('une réponse écrite au nom d’un autre ne compte pas, et se lit comme un mail', async () => {
    recevoir('m1', reponse('claire@boreal.example', 'DECLINED'), {
      de: { nom: 'Claire', adresse: 'pirate@ailleurs.example' },
    });
    await passe();
    expect(await reponses()).toEqual(['attente', 'attente']);
    const [c] = await dans((tx) => tx.select().from(mailConversations));
    expect(c?.attendReponse).toBe(true);
  });

  it('une réponse datée du futur ne bloque pas les suivantes', async () => {
    const futur = ['DTSTAMP:20991231T000000Z'];
    recevoir('m1', reponse('claire@boreal.example', 'DECLINED', futur));
    await passe();
    recevoir('m2', reponse('claire@boreal.example', 'ACCEPTED'));
    await passe();
    expect(await reponses()).toEqual(['oui', 'attente']);
  });

  it('un fichier piégé n’arrête ni les mails ni les autres réponses, et ne revient pas', async () => {
    const demande = reponse(MOI, 'NEEDS-ACTION').replace('METHOD:REPLY', 'METHOD:REQUEST');
    const long = Array.from({ length: 6000 }, (_, i) => (i * 7919).toString(36)).join('');
    recevoir('m1', demande.replace('UID:visio-1', 'UID:visio-1\r\nSUMMARY:Point\u0000reçu'));
    recevoir('m2', demande.replace('UID:visio-1', `UID:${long}`));
    recevoir('m3', demande.replace('20270107T080000Z', '99990107T080000Z'));
    recevoir('m4', reponse('claire@boreal.example', 'ACCEPTED'));
    expect(await passe()).toBeNull();
    expect(await reponses()).toEqual(['oui', 'attente']);
    expect(await passe()).toBeNull();
    expect(boite.demandes).toHaveLength(4);
  });

  it('quelqu’un qui n’est pas invité n’ajoute personne', async () => {
    recevoir('m1', reponse('inconnu@ailleurs.example', 'ACCEPTED'));
    await passe();
    expect(await reponses()).toEqual(['attente', 'attente']);
  });

  it('une réponse donnée pour un ancien horaire ne vaut plus', async () => {
    recevoir('m1', reponse('claire@boreal.example', 'ACCEPTED'));
    await passe();
    expect(await reponses({ debut: new Date('2027-01-08T08:00:00Z') })).toEqual([
      'attente',
      'attente',
    ]);
  });

  it('pour une série : une réponse pour toutes les dates, une autre pour une seule', async () => {
    recevoir('m1', reponse('claire@boreal.example', 'ACCEPTED'));
    recevoir(
      'm2',
      reponse('claire@boreal.example', 'DECLINED', ['RECURRENCE-ID:20270114T080000Z']).replace(
        '20270107T',
        '20270114T',
      ),
    );
    await passe();
    const le = (jour: string) => ({
      occurrence: `${jour}T08:00:00.000Z`,
      debut: new Date(`${jour}T08:00:00Z`),
    });
    expect(await reponses(le('2027-01-07'))).toEqual(['oui', 'attente']);
    expect(await reponses(le('2027-01-14'))).toEqual(['non', 'attente']);
    expect(await reponses(le('2027-01-21'))).toEqual(['oui', 'attente']);
  });

  it('chaque fichier se lit une fois, et une réponse n’attend pas de réponse', async () => {
    recevoir('m1', reponse('claire@boreal.example', 'ACCEPTED'));
    await passe();
    await passe();
    expect(boite.demandes).toEqual([['2']]);
    const [c] = await dans((tx) => tx.select().from(mailConversations));
    expect(c?.attendReponse).toBe(false);
  });

  it('une invitation, elle, attend une réponse', async () => {
    recevoir('m1', reponse(MOI, 'NEEDS-ACTION').replace('METHOD:REPLY', 'METHOD:REQUEST'));
    await passe();
    const [i] = await dans((tx) => tx.select().from(agendaInvitations));
    expect(i).toMatchObject({ methode: 'REQUEST', uid: 'visio-1' });
    expect(i?.ics).toContain('METHOD:REQUEST');
    const [c] = await dans((tx) => tx.select().from(mailConversations));
    expect(c?.attendReponse).toBe(true);
  });

  it('un fichier abîmé, absent ou trop lourd n’arrête ni les mails ni les autres réponses', async () => {
    recevoir('m1', 'BEGIN:VCALENDAR\r\nabîmé');
    recevoir('m2', null);
    recevoir('m3', reponse('hugo@verdance.example', 'ACCEPTED'), {}, 1_000_001);
    recevoir('m4', reponse('claire@boreal.example', 'TENTATIVE'));
    expect(await passe()).toBeNull();
    expect(await reponses()).toEqual(['peut_etre', 'attente']);
    await passe();
    expect(boite.demandes).toHaveLength(3);
  });

  it('mes propres envois et les vieux mails ne se lisent pas', async () => {
    const ics = reponse('claire@boreal.example', 'ACCEPTED');
    recevoir('m1', ics, { emplacements: ['envoyes'] });
    recevoir('m2', ics, { recuLe: new Date(H - 61 * 86_400_000) });
    await passe();
    expect(boite.demandes).toEqual([]);
  });

  it('messagerie coupée au milieu : le mail est rangé, le fichier se lit au passage suivant', async () => {
    recevoir('m1', reponse('claire@boreal.example', 'ACCEPTED'));
    const pieces = boite.pieces.bind(boite);
    boite.pieces = () => Promise.reject(new SourceIndisponible('Gmail ne répond pas', false, 503));
    expect(await passe()).toBeNull();
    expect(await reponses()).toEqual(['attente', 'attente']);
    boite.pieces = pieces;
    await passe();
    expect(await reponses()).toEqual(['oui', 'attente']);
  });

  it('beaucoup d’invitations d’un coup : quelques-unes par passage, les plus récentes d’abord', async () => {
    for (let i = 0; i <= PAR_PASSAGE; i += 1)
      recevoir(`m${i}`, reponse(`p${i}@acme.example`, 'ACCEPTED'), { recuLe: minute(i - 100) });
    await passe();
    expect(await reponses({}, invites('p0@acme.example', `p${PAR_PASSAGE}@acme.example`))).toEqual([
      'attente',
      'oui',
    ]);
    await passe();
    expect(await reponses({}, invites('p0@acme.example'))).toEqual(['oui']);
  });

  it('effacer la copie des mails garde les réponses', async () => {
    recevoir('m1', reponse('claire@boreal.example', 'ACCEPTED'));
    await passe();
    await t.owner.pool.query('delete from mail_boites');
    expect(await reponses()).toEqual(['oui', 'attente']);
  });
});
