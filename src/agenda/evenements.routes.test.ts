import { eq } from 'drizzle-orm';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { agendaFictif, evenementFictif, fausseSource } from '../../test/evenement-fictif.js';
import { GoogleError } from '../connecteurs/google/oauth.js';
import { connexions } from '../connexions/schema.js';
import { configureConnexion } from '../connexions/service.js';
import { decrireRdv } from '../conversion/rdv.js';
import { contacts, entreprises, rendezVous } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { instances } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { mailBoites, mailLibelles } from '../messages/schema.js';
import { agendaAJour } from './acces.js';
import type { EvenementVu, FicheEvenement } from './ecran.js';
import type { AgendaVue } from './lecture.js';
import { registerAgendaRoutes } from './routes.js';
import { agendas } from './schema.js';
import type { Resultat } from './gestes.js';

const MOI = 'moi@exemple.example';
const LEA = 'lea@acme.example';
const H = 3_600_000;
const JOUR = 24 * H;
// Un mardi à 10 h, heure de Paris, toujours à venir.
const lundi = new Date(Date.now() + 14 * JOUR);
lundi.setUTCDate(lundi.getUTCDate() - ((lundi.getUTCDay() + 6) % 7));
lundi.setUTCHours(0, 0, 0, 0);
const le = (jour: number, heure: number, minute = 0) =>
  new Date(lundi.getTime() + jour * JOUR + heure * H + minute * 60_000);
const jourDe = (d: Date) => d.toISOString().slice(0, 10);

type Reponse = {
  etat: string;
  erreur?: string;
  error?: string;
  releveLe: string;
  agendas: AgendaVue[];
  evenements: EvenementVu[];
  questions: unknown[];
};

describe('L’écran Agenda', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let siege: Instance;
  let f: ReturnType<typeof fausseSource>;
  const ouvrir = () => Promise.resolve(f.source);

  const appel = async <T = Reponse>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    quoi: string,
    payload?: object,
  ) => {
    const r = await app.inject({
      method,
      url: `/api/i/siege/${quoi}`,
      ...(payload ? { payload } : {}),
    });
    return { ...r.json<T & { error?: string }>(), code: r.statusCode };
  };
  const semaine = () => appel('GET', `agenda?du=${jourDe(lundi)}&au=${jourDe(le(6, 0))}`);
  const poser = async (parAgenda: Record<string, ReturnType<typeof evenementFictif>[]>) => {
    for (const [cle, evenements] of Object.entries(parAgenda)) f.contenu.set(cle, { evenements });
    await agendaAJour(t.app.db, siege, { secretsDir: '/inexistant', ouvrir }, { force: true });
  };
  const tx = <T>(fn: Parameters<typeof withInstance<T>>[2]) => withInstance(t.app.db, siege.id, fn);
  const saisie = (plus: object = {}) => ({
    titre: 'Point fictif',
    description: null,
    lieu: null,
    debut: le(1, 9).toISOString(),
    fin: le(1, 10).toISOString(),
    journee: false,
    repetition: null,
    invites: [],
    rappelMin: null,
    occupe: true,
    lienVisio: null,
    ...plus,
  });
  const creer = (id: string, plus: object = {}) =>
    appel<Resultat>('POST', 'agenda/evenements', { id, saisie: saisie(plus) });
  const ID = '00000000-0000-4000-8000-000000000001';

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    await t.owner.db.update(instances).set({ config: { ...siege.config, ecrituresReelles: true } });
    await tx(async (x) => {
      const [e] = await x
        .insert(entreprises)
        .values({ instanceId: siege.id, nom: 'Acme Fictive' })
        .returning();
      await x.insert(contacts).values({
        instanceId: siege.id,
        nom: 'Léa Dupont',
        prenom: 'Léa',
        nomFamille: 'Dupont',
        email: LEA,
        entrepriseId: e!.id,
      });
      const [b] = await x
        .insert(mailBoites)
        .values({ instanceId: siege.id, adresse: MOI })
        .returning();
      await x.insert(mailLibelles).values({
        instanceId: siege.id,
        boiteId: b!.id,
        cle: 'acme',
        nom: 'Clients/Acme fictive',
        fond: '#b6cff5',
      });
    });
    app = Fastify();
    registerAgendaRoutes(app, {
      db: t.app.db,
      secretsDir: '/inexistant',
      realWrites: true,
      prenom: 'Marc',
      hote: 'Pilote',
      ouvrir,
    });
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
  });
  beforeEach(async () => {
    for (const table of [rendezVous, agendas, connexions]) await t.owner.db.delete(table);
    f = fausseSource('infomaniak');
    f.etat.agendas = [
      agendaFictif('marc', { nom: 'Marc', principal: true }),
      agendaFictif('pierre', { nom: 'Pierre', aMoi: false, droits: 'lecture' }),
      agendaFictif('ines', { nom: 'Inès', aMoi: false, droits: 'occupe' }),
    ];
    await tx((x) =>
      configureConnexion(x, { kind: 'agenda', fournisseur: 'infomaniak-agenda', reglages: {} }),
    );
  });

  describe('la semaine', () => {
    it('le client et le motif, lus dans les invités, les liens ou le titre', async () => {
      await poser({
        marc: [
          evenementFictif('a', {
            titre: 'V - Acme x Marc - Point d’étape',
            debut: le(0, 9),
            fin: le(0, 10),
            lienVisio: 'https://kmeet.example/x',
            invites: [
              { adresse: LEA, nom: null, reponse: 'oui' },
              { adresse: 'paul@acme.example', nom: null, reponse: 'non' },
            ],
            organisateur: MOI,
          }),
          evenementFictif('b', {
            titre: 'P - Bois Fictif x Marc',
            debut: le(1, 9),
            fin: le(1, 12),
          }),
          evenementFictif('c', { titre: 'Dentiste', debut: le(2, 9), fin: le(2, 10) }),
          evenementFictif('d', {
            titre: 'Café avec Léa',
            debut: le(3, 9),
            fin: le(3, 10),
            invites: [{ adresse: LEA, nom: null, reponse: 'attente' }],
          }),
        ],
      });
      const r = await semaine();
      expect(r).toMatchObject({ code: 200, etat: 'ok' });
      expect(r.agendas.map((a) => a.nom)).toEqual(['Marc', 'Inès', 'Pierre']);
      expect(r.evenements).toMatchObject([
        {
          titre: 'V - Acme x Marc - Point d’étape',
          client: { nom: 'Acme Fictive', fond: '#b6cff5' },
          motif: 'Point d’étape',
          lienVisio: 'https://kmeet.example/x',
          invites: { total: 2, oui: 1, non: 1 },
          statut: 'rdv',
          modifiable: true,
          organise: true,
        },
        { client: { nom: 'Bois Fictif', fond: null }, motif: null, reserve: true },
        { client: null, motif: null, titre: 'Dentiste' },
        { client: { nom: 'Acme Fictive' }, motif: 'Café avec Léa' },
      ]);
    });

    it('créneau réservé, invitation sans réponse ou déclinée, journée entière, série', async () => {
      const de = (plus: object) => evenementFictif('x', plus);
      await poser({
        marc: [
          { ...de({ titre: 'Production', debut: le(0, 9), fin: le(0, 12) }), cle: 'a', uid: 'a' },
          { ...de({ titre: 'B - Marc', debut: le(0, 14), fin: le(0, 15) }), cle: 'b', uid: 'b' },
          {
            ...de({
              titre: 'Atelier',
              debut: le(1, 8),
              fin: le(1, 12),
              organisateur: 'zoe@ailleurs.example',
              invites: [{ adresse: 'zoe@ailleurs.example', nom: null, reponse: 'oui' }],
              maReponse: 'attente',
            }),
            cle: 'c',
            uid: 'c',
          },
          {
            ...de({ titre: 'Refusé', debut: le(1, 14), fin: le(1, 15), maReponse: 'non' }),
            cle: 'd',
            uid: 'd',
          },
          {
            ...de({
              titre: 'Salon',
              // Minuit à Paris.
              debut: new Date(`${jourDe(le(2, 0))}T00:00:00+0${String(decalage())}:00`),
              fin: new Date(`${jourDe(le(4, 0))}T00:00:00+0${String(decalage())}:00`),
              journee: true,
            }),
            cle: 'e',
            uid: 'e',
          },
          {
            ...de({ titre: 'Hebdo', debut: le(4, 9), fin: le(4, 10), occurrence: 'o1' }),
            cle: 'f',
            uid: 'f',
          },
        ],
      });
      const { evenements } = await semaine();
      const par = Object.fromEntries(evenements.map((e) => [e.titre, e]));
      expect(evenements.filter((e) => e.reserve).map((e) => e.titre)).toEqual([
        'Production',
        'B - Marc',
      ]);
      expect(par.Atelier).toMatchObject({ maReponse: 'attente', organise: false });
      // Déclinée : Marc n'y va pas, elle ne prend plus de place.
      expect(par['Refusé']).toBeUndefined();
      expect(par.Salon).toMatchObject({
        journee: true,
        debut: jourDe(le(2, 0)),
        fin: jourDe(le(4, 0)),
      });
      expect(par.Hebdo).toMatchObject({ serie: true });
    });

    it('l’écran sait ce qui prend du temps, et un bloc défini en rendez-vous garde sa date', async () => {
      await poser({
        marc: [
          evenementFictif('bloc', {
            titre: 'Atelier fictif',
            debut: le(0, 8),
            fin: le(0, 12),
            lieu: 'Salle fictive',
          }),
          evenementFictif('anniv', {
            titre: 'Anniversaire',
            debut: le(1, 0),
            fin: le(2, 0),
            journee: true,
            occupe: false,
          }),
        ],
      });
      const vus = (await semaine()).evenements;
      expect(vus.map((e) => [e.titre, e.occupe])).toEqual([
        ['Atelier fictif', true],
        ['Anniversaire', false],
      ]);
      const { rdvId } = await appel<FicheEvenement>('GET', `agenda/evenements/${vus[0]!.id}`);
      await decrireRdv(t.app.db, siege, rdvId, 'rdv');
      const [r] = await tx((x) => x.select().from(rendezVous).where(eq(rendezVous.eventId, rdvId)));
      expect(r).toMatchObject({
        titre: 'Atelier fictif',
        debut: le(0, 8),
        fin: le(0, 12),
        lieu: 'Salle fictive',
      });
    });

    it('les autres : un même rendez-vous une seule fois, « Occupé » quand le titre est caché', async () => {
      const commun = evenementFictif('commun', { debut: le(0, 9), fin: le(0, 10) });
      await poser({
        marc: [commun],
        pierre: [commun, evenementFictif('p', { debut: le(1, 9), fin: le(1, 10) })],
        ines: [evenementFictif('i', { titre: '', debut: le(2, 9), fin: le(2, 10) })],
      });
      const r = await semaine();
      const nom = (id: string | null) => r.agendas.find((a) => a.id === id)?.nom;
      expect(
        r.evenements.map((e) => [e.titre, nom(e.agendaId), e.aussi.map(nom), e.modifiable]),
      ).toEqual([
        ['Point commun', 'Marc', ['Pierre'], true],
        ['Point p', 'Pierre', [], false],
        ['Occupé', 'Inès', [], false],
      ]);
    });

    it('un rendez-vous de l’OS que l’agenda n’a pas encore', async () => {
      await poser({ marc: [] });
      const os = (eventId: string, statut: 'rdv' | 'ignore') => ({
        instanceId: siege.id,
        eventId,
        titre: `Fiche ${statut}`,
        debut: le(0, 9),
        fin: le(0, 10),
        participants: [LEA],
        statut,
      });
      await tx((x) => x.insert(rendezVous).values([os('os:1', 'rdv'), os('os:2', 'ignore')]));
      expect((await semaine()).evenements).toMatchObject([
        { id: 'os:1', agendaId: null, titre: 'Fiche rdv', client: { nom: 'Acme Fictive' } },
      ]);
    });

    it('sans agenda branché, les rendez-vous de l’OS restent là ; période refusée si absurde', async () => {
      await t.owner.db.delete(connexions);
      expect(await semaine()).toMatchObject({ etat: 'non_configure', evenements: [] });
      for (const q of ['', '?du=2027-01-04', '?du=2027-01-04&au=2027-06-04', '?du=x&au=y'])
        expect((await appel('GET', `agenda${q}`)).code).toBe(400);
    });
  });

  it('un agenda masqué, renommé, recoloré', async () => {
    await poser({ marc: [], pierre: [evenementFictif('p', { debut: le(1, 9), fin: le(1, 10) })] });
    const { agendas: lus, evenements } = await semaine();
    expect(evenements).toHaveLength(1);
    const pierre = lus.find((a) => a.nom === 'Pierre')!.id;
    const change = (corps: object) => appel('PATCH', `agendas/${pierre}`, corps);
    expect(
      (await change({ nom: 'Pierre D.', couleur: '#5f6b1f', affiche: false })).agendas,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ nom: 'Pierre D.', nomOrigine: 'Pierre', couleur: '#5f6b1f' }),
      ]),
    );
    expect((await semaine()).evenements).toEqual([]);
    // Un nom vide rend celui du fournisseur.
    const rendu = await change({ nom: '', affiche: true });
    expect(rendu.agendas.find((a) => a.id === pierre)).toMatchObject({
      nom: 'Pierre',
      nomOrigine: null,
      suivi: false,
    });
    for (const mauvais of [{}, { couleur: 'rouge' }, { inconnu: 1 }])
      expect((await change(mauvais)).code).toBe(400);
  });

  describe('les gestes', () => {
    it('créer, ouvrir, déplacer, annuler, prévenir, supprimer', async () => {
      await poser({});
      const cree = await creer(ID, {
        description: 'Ordre du jour',
        invites: [{ adresse: LEA, nom: null }],
        repetition: null,
        rappelMin: 10,
      });
      expect(cree).toMatchObject({ code: 201, prevenir: ['Léa Dupont'], dansLOs: false });
      const { evenements } = await semaine();
      const [e] = evenements;
      const fiche = await appel<FicheEvenement>('GET', `agenda/evenements/${e!.id}`);
      expect(fiche).toMatchObject({
        code: 200,
        id: e!.id,
        agenda: { nom: 'Marc' },
        description: 'Ordre du jour',
        rappelMin: 10,
        repetition: null,
        participants: [{ adresse: LEA, reponse: 'attente', contact: { nom: 'Léa Dupont' } }],
        liens: { contacts: [{ nom: 'Léa Dupont' }], entreprises: [{ nom: 'Acme Fictive' }] },
        compteRendu: false,
      });
      expect(fiche.rdvId).toMatch(/^os:/);

      const deplace = await appel<Resultat>('PATCH', `agenda/evenements/${e!.id}`, {
        version: e!.version,
        portee: 'une',
        saisie: { debut: le(2, 9).toISOString(), fin: le(2, 10).toISOString(), journee: false },
      });
      expect(deplace.code).toBe(200);
      const mail = await appel<{ id: string; envoyerLe: string }>(
        'POST',
        `agenda/gestes/${deplace.jeton}/prevenir`,
      );
      expect(mail).toMatchObject({ code: 200 });
      expect(Date.parse(mail.envoyerLe)).toBeGreaterThan(Date.now());
      expect((await appel('POST', `agenda/gestes/${deplace.jeton}/annuler`)).code).toBe(200);
      const [apres] = (await semaine()).evenements;
      expect(apres!.debut).toBe(le(1, 9).toISOString());
      expect((await appel('POST', `agenda/gestes/${deplace.jeton}/annuler`)).code).toBe(400);

      const supprime = await appel('DELETE', `agenda/evenements/${e!.id}`, {
        version: apres!.version,
        portee: 'tout',
      });
      expect(supprime.code).toBe(200);
      expect((await semaine()).evenements).toEqual([]);
    });

    it('prévenir avec le mail écrit par Marc : ce qui manque est dit, sans rien envoyer', async () => {
      await poser({});
      const { jeton } = await creer(ID, { invites: [{ adresse: LEA, nom: null }] });
      const prevenir = (mail: object) =>
        appel<{ id: string; error?: string }>('POST', `agenda/gestes/${jeton}/prevenir`, { mail });
      const mail = { objet: 'Notre visio', texte: 'Bonjour Léa,', signatureId: null };
      for (const [faute, error] of [
        [{ objet: '  ' }, 'Donnez un objet à ce mail.'],
        [{ texte: '\n ' }, 'Écrivez le message de ce mail.'],
        [{ texte: 'a'.repeat(20_001) }, 'Ce message est trop long.'],
        [{ signatureId: 'x' }, 'Mail incomplet ou invalide.'],
        [{ surprise: 1 }, 'Mail incomplet ou invalide.'],
      ] as const)
        expect(await prevenir({ ...mail, ...faute })).toMatchObject({ code: 400, error });
      const { rows } = await t.owner.pool.query('select 1 from mail_redactions');
      expect(rows).toEqual([]);
      const { code, id } = await prevenir({ objet: mail.objet, texte: mail.texte });
      expect(code).toBe(200);
      const { rows: partis } = await t.owner.pool.query(
        'select objet, corps from mail_redactions where id = $1',
        [id],
      );
      expect(partis).toEqual([
        {
          objet: 'Notre visio',
          corps: expect.stringMatching(/^<p>Bonjour Léa,<\/p>/) as string,
        },
      ]);
    });

    it('la question sans réponse revient avec l’écran, jusqu’à ce que Marc réponde', async () => {
      await poser({});
      const { jeton, id } = await creer(ID, { invites: [{ adresse: LEA, nom: null }] });
      const { questions } = await semaine();
      expect(questions).toEqual([
        {
          jeton,
          id,
          qui: ['Léa Dupont'],
          titre: 'Point fictif',
          debut: le(1, 9).toISOString(),
          fin: le(1, 10).toISOString(),
          journee: false,
          supprime: false,
          dansLOs: false,
        },
      ]);
      expect((await appel('POST', `agenda/gestes/${jeton}/sans-prevenir`)).code).toBe(200);
      expect((await semaine()).questions).toEqual([]);
      expect((await appel('POST', `agenda/gestes/${ID}/sans-prevenir`)).code).toBe(200);
    });

    it('dit pourquoi : changé ailleurs, impossible, panne, saisie incomplète', async () => {
      await poser({});
      await creer(ID);
      const [e] = (await semaine()).evenements;
      const change = (corps: object, id = e!.id) =>
        appel('PATCH', `agenda/evenements/${id}`, {
          version: e!.version,
          portee: 'une',
          saisie: { titre: 'Autre' },
          ...corps,
        });
      expect(await change({ version: 'ancienne' })).toMatchObject({
        code: 409,
        error: 'Ce rendez-vous a changé ailleurs. Le voici à jour.',
      });
      expect((await change({}, 'pas-un-identifiant')).code).toBe(404);
      expect((await appel('GET', 'agenda/evenements/pas-un-identifiant')).code).toBe(404);
      expect((await appel('GET', `agenda/evenements/${ID}`)).code).toBe(404);
      f.source.modifier = () => Promise.reject(new GoogleError('Agenda injoignable', 503));
      expect(await change({})).toMatchObject({ code: 502, error: 'Agenda injoignable' });
      // Une panne inattendue ne cite pas le rendez-vous.
      f.source.modifier = () => Promise.reject(new Error('Failed query: Point fictif'));
      expect(await change({})).toMatchObject({
        code: 500,
        error: 'L’OS a rencontré un problème. Réessayez dans un instant.',
      });
      const { agendas: lus } = await semaine();
      const pierre = lus.find((a) => a.nom === 'Pierre')!.id;
      expect(
        await appel('POST', 'agenda/evenements', { id: ID, agendaId: pierre, saisie: saisie() }),
      ).toMatchObject({ code: 400 });
      for (const mauvais of [
        { debut: le(1, 10).toISOString(), fin: le(1, 9).toISOString() },
        { debut: '2027-01-04', fin: '2027-01-05' },
        { journee: true },
        { debut: '0207-01-04T09:00:00Z' },
        { invites: [{ adresse: 'pas une adresse', nom: null }] },
        { lienVisio: 'javascript:alert(1)' },
        { rappelMin: -1 },
      ])
        expect((await creer(ID, mauvais)).code).toBe(400);
      // Un horaire se donne en entier.
      expect((await change({ saisie: { debut: le(1, 9).toISOString() } })).code).toBe(400);
    });

    it('renvoie une invitation ; ne convertit que ce qui vient de Google', async () => {
      const { id } = await creer(ID, { invites: [{ adresse: LEA, nom: null }] });
      const sur = `agenda/evenements/${id}`;
      const { version, aConvertir } = await appel<FicheEvenement>('GET', sur);
      expect(aConvertir).toBe(false);
      expect(await appel('POST', `${sur}/renvoyer`, { version })).toMatchObject({
        code: 200,
        id,
        prevenir: ['Léa Dupont'],
      });
      expect(await appel('POST', `${sur}/convertir`, { version, saisie: {} })).toMatchObject({
        code: 400,
        error: 'Ce rendez-vous ne se convertit pas.',
      });
      expect((await appel('POST', `${sur}/convertir`, { version })).code).toBe(400);
      expect((await appel('POST', `${sur}/renvoyer`, {})).code).toBe(400);
      for (const acte of ['convertir', 'renvoyer'])
        expect(
          (await appel('POST', `agenda/evenements/os:x/${acte}`, { version, saisie: {} })).code,
        ).toBe(404);
    });

    it('les personnes à inviter, et le nom de celui qui invite', async () => {
      expect(await appel('POST', 'agenda/invites', { adresses: [LEA] })).toMatchObject({
        code: 200,
        hote: 'Pilote',
        gens: [{ adresse: LEA, prenom: 'Léa', entreprise: 'Acme Fictive' }],
        themes: [],
      });
      expect((await appel('POST', 'agenda/invites', { adresses: 'x' })).code).toBe(400);
    });

    it('dit d’où part une invitation, et refuse une demande qui ne mène nulle part', async () => {
      const inconnu = '00000000-0000-4000-8000-000000000001';
      expect(await appel('GET', `agenda/depart?fil=${inconnu}`)).toMatchObject({
        code: 404,
        error: 'Cette conversation n’existe plus.',
      });
      expect(await appel('GET', `agenda/depart?contact=${inconnu}`)).toMatchObject({
        code: 404,
        error: 'Cette fiche n’existe plus.',
      });
      for (const q of ['', '?fil=x', `?fil=${inconnu}&contact=${inconnu}`])
        expect((await appel('GET', `agenda/depart${q}`)).code).toBe(400);
    });
  });
});

// L'heure de Paris change deux fois par an : la date de l'essai, elle, suit le calendrier.
function decalage(): number {
  const heure = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Paris',
    hour: '2-digit',
    hourCycle: 'h23',
  }).format(le(2, 0));
  return Number(heure);
}
