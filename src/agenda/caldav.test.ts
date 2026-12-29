import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comptes, startCaldav, type TestCaldav } from '../../test/caldav.js';
import { sourceCaldav, verifierAgenda } from './caldav.js';
import type { FetchDav } from './dav.js';
import { lireIcs } from './ical.js';
import { GesteImpossible, ModifieAilleurs, type EvenementLu } from './types.js';

const PERIODE = { du: new Date('2026-01-01T00:00:00Z'), au: new Date('2028-01-01T00:00:00Z') };
const ics = (uid: string, titre = 'Point', sorte = 'VEVENT') =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Essai//FR',
    `BEGIN:${sorte}`,
    `UID:${uid}`,
    'DTSTAMP:20270101T000000Z',
    'DTSTART:20270112T090000Z',
    `SUMMARY:${titre}`,
    `END:${sorte}`,
    'END:VCALENDAR',
    '',
  ].join('\r\n');

describe('Agendas d’Infomaniak', () => {
  let serveur: TestCaldav;
  const compte = () => ({ url: serveur.url, ...comptes.marc });
  const source = (appeler?: FetchDav) => sourceCaldav(compte(), appeler);
  const lire = async (
    agenda: string,
    {
      repere = null,
      connus = {},
    }: { repere?: string | null; connus?: Record<string, string> } = {},
    appeler?: FetchDav,
  ) => {
    const l = await source(appeler).lire(
      agenda,
      { repere, connus: new Map(Object.entries(connus)) },
      PERIODE,
    );
    if ('evenements' in l) throw new Error('des fichiers étaient attendus');
    return l;
  };
  const versions = (l: { objets: { cle: string; version: string }[] }) =>
    Object.fromEntries(l.objets.map((o) => [o.cle, o.version]));

  beforeAll(async () => {
    serveur = await startCaldav();
  });
  afterAll(() => serveur.stop());

  it('découvre le compte, ses agendas et leurs droits', async () => {
    const perso = await serveur.creerAgenda('Marc', { couleur: '#1F3A68FF' });
    await serveur.creerAgenda('Taches', { sortes: ['VTODO'] });
    const equipe = await serveur.creerAgenda('Equipe', { qui: 'zoe' });
    const projet = await serveur.creerAgenda('Projet', { qui: 'zoe' });
    await serveur.partager(equipe, 'marc', 'read');
    await serveur.partager(projet, 'marc', 'read-write');
    const lus = await source().agendas();
    expect(lus).toHaveLength(3);
    expect(lus.find((a) => a.cle === perso)).toEqual({
      cle: perso,
      nom: 'Marc',
      couleur: '#1f3a68',
      droits: 'modification',
      principal: true,
      aMoi: true,
      genre: 'simple',
    });
    const relies = lus.filter((a) => a.cle !== perso);
    expect(relies.map((a) => [a.aMoi, a.principal])).toEqual([
      [false, false],
      [false, false],
    ]);
    expect(relies.map((a) => a.droits).sort()).toEqual(['lecture', 'modification']);
    expect(await source().adresses()).toEqual(['marc@pilote.example']);
    await expect(verifierAgenda(compte())).resolves.toBeUndefined();
  });

  it('copie tout, puis seulement ce qui change', async () => {
    const a = await serveur.creerAgenda('Suivi');
    await serveur.deposer(`${a}un.ics`, ics('un'));
    await serveur.deposer(`${a}deux%20mots.ics`, ics('deux'));
    const premier = await lire(a);
    expect(premier.presents?.toSorted()).toEqual([`${a}deux%20mots.ics`, `${a}un.ics`]);
    expect(premier.objets.find((o) => o.cle === `${a}un.ics`)?.ics).toContain('UID:un');
    const connus = versions(premier);

    const rien = await lire(a, { repere: premier.repere, connus });
    expect(rien).toMatchObject({ objets: [], presents: null, retires: [] });

    await serveur.deposer(`${a}un.ics`, ics('un', 'Déplacé'));
    await serveur.deposer(`${a}trois.ics`, ics('trois'));
    await serveur.retirer(`${a}deux%20mots.ics`);
    const suite = await lire(a, { repere: rien.repere, connus });
    expect(suite.objets.map((o) => o.cle).sort()).toEqual([`${a}trois.ics`, `${a}un.ics`]);
    expect(suite).toMatchObject({ presents: null, retires: [`${a}deux%20mots.ics`] });
  });

  it('repère oublié par le serveur : toute la liste, sans relire ce que l’OS a déjà', async () => {
    const a = await serveur.creerAgenda('Oubli');
    await serveur.deposer(`${a}un.ics`, ics('un'));
    await serveur.deposer(`${a}deux.ics`, ics('deux'));
    const connus = versions(await lire(a));
    await serveur.deposer(`${a}deux.ics`, ics('deux', 'Autre'));
    const l = await lire(a, { repere: 'ancien', connus });
    expect(l.presents?.toSorted()).toEqual([`${a}deux.ics`, `${a}un.ics`]);
    expect(l.objets.map((o) => o.cle)).toEqual([`${a}deux.ics`]);
    expect(l.repere).toMatch(/sync\/\d+$/);
  });

  it('un serveur qui ne sait pas suivre les changements : la liste simple', async () => {
    const a = await serveur.creerAgenda('Simple');
    await serveur.deposer(`${a}un.ics`, ics('un'));
    const sansSuivi: FetchDav = (url, init) =>
      typeof init.body === 'string' && init.body.includes('sync-collection')
        ? Promise.resolve(new Response('', { status: 415 }))
        : fetch(url, init);
    const l = await lire(a, {}, sansSuivi);
    expect(l).toMatchObject({ presents: [`${a}un.ics`], repere: null });
    expect(l.objets).toHaveLength(1);
  });

  it('plus de cinquante rendez-vous, lus par paquets', async () => {
    const a = await serveur.creerAgenda('Plein');
    for (let n = 0; n < 60; n += 1) await serveur.deposer(`${a}r${n}.ics`, ics(`r${n}`));
    let lectures = 0;
    const l = await lire(a, {}, (url, init) => {
      if (typeof init.body === 'string' && init.body.includes('multiget')) lectures += 1;
      return fetch(url, init);
    });
    expect(l.objets).toHaveLength(60);
    expect(lectures).toBe(2);
  });

  it('mot de passe refusé, serveur muet', async () => {
    await expect(
      sourceCaldav({ ...compte(), motDePasse: 'autre' }).agendas(),
    ).rejects.toMatchObject({
      message: 'Infomaniak refuse cet identifiant ou ce mot de passe d’application.',
      statut: 401,
    });
    await expect(
      source(() => Promise.reject(new TypeError('fetch failed'))).agendas(),
    ).rejects.toThrow('L’agenda d’Infomaniak ne répond pas.');
  });

  it('écrit, relit, annule, et refuse d’écraser', async () => {
    const agenda = await serveur.creerAgenda('Ecriture');
    const s = source();
    const id = '0b9a5a8e-8a0e-4a51-9a51-0c6f7a1c2d3e';
    const qui = {
      id,
      idOs: 'os:1',
      organisateur: { adresse: 'marc@pilote.example', nom: 'Marc' },
    };
    const saisie = {
      titre: 'Point fictif',
      description: null,
      lieu: 'Annecy',
      debut: '2027-01-12T09:00:00.000Z',
      fin: '2027-01-12T10:00:00.000Z',
      journee: false,
      repetition: null,
      invites: [{ adresse: 'zoe@acme.example', nom: 'Zoé' }],
      rappelMin: 10,
      occupe: true,
      lienVisio: null,
    };
    const cree = await s.creer(agenda, saisie, qui);
    const encore = await s.creer(agenda, saisie, qui);
    expect(encore.lecture).toMatchObject({ objets: [{ cle: `${agenda}${id}.ics` }] });

    const { objets } = await lire(agenda);
    expect(objets).toHaveLength(1);
    const [objet] = objets as [(typeof objets)[number]];
    // La version rendue par l'écriture est bien celle du serveur.
    expect(cree.lecture).toMatchObject({ objets: [{ cle: objet.cle, version: objet.version }] });
    const lus = (texte: string) =>
      lireIcs(texte, { ...PERIODE, moi: [], cle: objet.cle, version: '' });
    const [vu] = lus(objet.ics) as [EvenementLu];
    expect(vu).toMatchObject({ titre: 'Point fictif', idOs: 'os:1', rappelMin: 10 });

    const change = await s.modifier(agenda, vu, 'tout', { titre: 'Point déplacé' });
    expect(lus((await lire(agenda)).objets[0]!.ics)[0]?.titre).toBe('Point déplacé');
    await expect(s.modifier(agenda, vu, 'tout', { titre: 'Autre' })).rejects.toBeInstanceOf(
      ModifieAilleurs,
    );
    await change.defaire();
    const parti = await s.supprimer(agenda, vu, 'tout');
    expect((await lire(agenda)).objets).toEqual([]);
    await parti.defaire();
    expect(lus((await lire(agenda)).objets[0]!.ics)[0]?.titre).toBe('Point fictif');
  });

  it('créé au téléphone puis changé ici : le serveur n’écrit pas aux invités', async () => {
    const a = await serveur.creerAgenda('Telephone');
    await serveur.creerAgenda('Zoe', { qui: 'zoe' });
    const elle = sourceCaldav({ url: serveur.url, ...comptes.zoe });
    const chezZoe = async () => {
      const recus: string[] = [];
      for (const { cle } of await elle.agendas()) {
        const l = await elle.lire(cle, { repere: null, connus: new Map() }, PERIODE);
        if ('objets' in l) recus.push(...l.objets.map((o) => o.ics));
      }
      return recus.filter((o) => o.includes('UID:tel'));
    };
    const lire1 = async () => {
      const [o] = (await lire(a)).objets;
      return lireIcs(o!.ics, { ...PERIODE, moi: [], cle: o!.cle, version: o!.version })[0]!;
    };
    await serveur.deposer(
      `${a}tel.ics`,
      ics('tel').replace(
        'SUMMARY',
        [
          'DTEND:20270112T100000Z',
          'ORGANIZER:mailto:marc@pilote.example',
          'ATTENDEE:mailto:marc@pilote.example',
          'ATTENDEE:mailto:zoe@pilote.example',
          'SUMMARY',
        ].join('\r\n'),
      ),
    );
    // Le téléphone, lui, laisse le serveur inviter Zoé.
    expect((await chezZoe()).join()).toContain('20270112T090000Z');
    const avant = await chezZoe();
    const fait = await source().modifier(a, await lire1(), 'tout', {
      debut: '2027-01-14T14:00:00.000Z',
      fin: '2027-01-14T15:00:00.000Z',
      journee: false,
    });
    expect(await chezZoe()).toEqual(avant);
    await fait.defaire();
    expect((await lire1()).debut).toEqual(new Date('2027-01-12T09:00:00Z'));
    await source().supprimer(a, await lire1(), 'tout');
    expect(await chezZoe()).toEqual(avant);
  });

  it('un agenda partagé en lecture seule : le refus est dit simplement', async () => {
    const equipe = await serveur.creerAgenda('Fermé', { qui: 'zoe' });
    await serveur.partager(equipe, 'marc', 'read');
    const chezMoi = (await source().agendas()).find((a) => a.nom === 'Fermé');
    const s = source();
    await expect(
      s.creer(
        chezMoi!.cle,
        {
          titre: 'X',
          description: null,
          lieu: null,
          debut: '2027-01-12',
          fin: '2027-01-13',
          journee: true,
          repetition: null,
          invites: [],
          rappelMin: null,
          occupe: true,
          lienVisio: null,
        },
        { id: '0b9a5a8e-8a0e-4a51-9a51-0c6f7a1c2d3f', idOs: null, organisateur: null },
      ),
    ).rejects.toThrow(
      new GesteImpossible('Cet agenda ne se modifie pas : il est en lecture seule.'),
    );
  });

  describe('réponses inattendues', () => {
    const reponse = (corps: string, statut = 207, entetes: Record<string, string> = {}) =>
      new Response(corps, { status: statut, headers: entetes });
    const multistatus = (corps: string) =>
      `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${corps}</d:multistatus>`;
    const seul = (url: string, ...reponses: Response[]) => {
      const appels: string[] = [];
      const s = sourceCaldav({ url, identifiant: 'AB12345', motDePasse: 'secret-fictif' }, (u) => {
        appels.push(u);
        return Promise.resolve(reponses.shift() ?? reponse(multistatus('')));
      });
      return { s, appels };
    };
    const compteEn = (href: string) =>
      reponse(
        multistatus(
          `<d:response><d:href>/</d:href><d:propstat><d:prop><d:current-user-principal><d:href>${href}</d:href></d:current-user-principal></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`,
        ),
      );

    it.each([
      ['une redirection', reponse('', 302, { location: 'https://ailleurs.example/' })],
      ['une adresse rendue', compteEn('https://ailleurs.example/principals/moi/')],
      ['une redirection en clair', reponse('', 302, { location: 'http://agenda.example/' })],
    ])('le mot de passe ne part pas vers un autre serveur (%s)', async (_nom, premiere) => {
      const { s, appels } = seul('https://agenda.example/', premiere);
      await expect(s.agendas()).rejects.toThrow('un autre serveur');
      expect(appels).toEqual(['https://agenda.example/']);
    });

    it('jamais de mot de passe en clair', async () => {
      const { s, appels } = seul('http://agenda.example/');
      await expect(s.agendas()).rejects.toThrow('un autre serveur');
      expect(appels).toEqual([]);
    });

    it('une redirection sur le même serveur est suivie, sans tourner en rond', async () => {
      const ici = () => reponse('', 301, { location: '/dav/' });
      const { s, appels } = seul('https://agenda.example/', ici(), compteEn('/p/moi/'));
      await expect(s.agendas()).rejects.toThrow('ne donne pas l’agenda');
      expect(appels.slice(0, 2)).toEqual([
        'https://agenda.example/',
        'https://agenda.example/dav/',
      ]);
      const boucle = seul('https://agenda.example/', ...Array.from({ length: 20 }, ici));
      await expect(boucle.s.agendas()).rejects.toThrow('sans fin');
      expect(boucle.appels.length).toBeLessThan(10);
    });

    it('un événement que le serveur ne rend pas est redemandé au relevé suivant', async () => {
      const objet = (href: string, props: string) =>
        `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
      const version = '<d:getetag>"1"</d:getetag>';
      const liste = (jeton: string) =>
        reponse(
          multistatus(
            `${objet('/c/un.ics', version)}${objet('/c/deux.ics', version)}<d:sync-token>${jeton}</d:sync-token>`,
          ),
        );
      const contenu = objet('/c/un.ics', `${version}<c:calendar-data>X</c:calendar-data>`);
      const manque = (statut: string) =>
        reponse(
          multistatus(
            `${contenu}<d:response><d:href>/c/deux.ics</d:href><d:status>HTTP/1.1 ${statut}</d:status></d:response>`,
          ),
        );
      const { s } = seul(
        'https://agenda.example/',
        liste('t2'),
        manque('503 Service Unavailable'),
        liste('t2'),
        manque('404 Not Found'),
      );
      const depuis = { repere: 't1', connus: new Map<string, string>() };
      expect(await s.lire('/c/', depuis, PERIODE)).toMatchObject({ repere: 't1', retires: [] });
      expect(await s.lire('/c/', depuis, PERIODE)).toMatchObject({
        repere: 't2',
        retires: ['/c/deux.ics'],
      });
    });

    it('une réponse abîmée est une panne, pas un agenda vide', async () => {
      for (const corps of ['<html><body>Maintenance</body></html>', '<d:multistatus', ''])
        await expect(seul('https://agenda.example/', reponse(corps)).s.agendas()).rejects.toThrow(
          'illisible',
        );
    });
  });
});
