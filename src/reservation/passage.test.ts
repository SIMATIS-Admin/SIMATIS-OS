import { randomUUID } from 'node:crypto';
import { and, eq, like, sql } from 'drizzle-orm';
import Fastify from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { agendaFictif, evenementFictif, fausseSource } from '../../test/evenement-fictif.js';
import { agendaAJour } from '../agenda/acces.js';
import { agendaEvenements, agendas } from '../agenda/schema.js';
import type { EvenementLu } from '../agenda/types.js';
import { zoned } from '../connecteurs/google/creneaux.js';
import { connexions } from '../connexions/schema.js';
import { configureConnexion } from '../connexions/service.js';
import { contacts, rendezVous } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import { sujets } from '../inbox/schema.js';
import { instances, type Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { mailBoites, mailRedactionPieces, mailRedactions } from '../messages/schema.js';
import { decaler, jourDe, ouvre } from '../pilotage/realisees.js';
import { propositions } from '../propositions/schema.js';
import { decide } from '../propositions/service.js';
import { DEMANDER_RDV } from '../site/accuse.js';
import type { DemandeRdv } from './demande.js';
import { SiteInjoignable } from './erreurs.js';
import {
  lireReservation,
  passerReservations,
  reglerReservation,
  type ReservationDeps,
} from './passage.js';
import { registerReservationRoutes } from './routes.js';
import { traiterDemande } from './traiter.js';

const MOI = 'moi@exemple.example';
const MIN = 60_000;
const NOW = new Date();
// Un jour ouvré, dans huit jours au moins : l'envoi d'une invitation regarde la vraie heure.
const jourOuvre = (depuis: number) => {
  let j = decaler(jourDe(NOW), depuis);
  while (!ouvre(j)) j = decaler(j, 1);
  return j;
};
const JOUR = jourOuvre(8);
const a = (heure: string, jour = JOUR) => zoned(jour, heure, 'Europe/Paris');

// Le site, tel que ses fonctions Cloudflare répondent.
function fauxSite() {
  const etat = {
    file: [] as unknown[],
    liste: null as string[] | null,
    appels: [] as string[],
    panne: null as string | null,
  };
  const http = ((url: string | URL, init?: RequestInit) => {
    const chemin = String(url).replace('https://site.example/api/rendez-vous/', '');
    etat.appels.push(`${init?.method} ${chemin}`);
    if (new Headers(init?.headers).get('authorization') !== 'Bearer jeton-fictif')
      return Promise.resolve(new Response('{}', { status: 401 }));
    if (etat.panne === chemin) return Promise.resolve(new Response('{}', { status: 500 }));
    const corps = init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : {};
    if (chemin === 'en-attente') return Promise.resolve(Response.json({ demandes: etat.file }));
    if (chemin === 'creneaux') etat.liste = corps.creneaux as string[];
    if (chemin === 'acquitter')
      etat.file = etat.file.filter(
        (d) => !(corps.ids as string[]).includes((d as { id: string }).id),
      );
    return Promise.resolve(Response.json({ ok: true }));
  }) as typeof fetch;
  return { etat, http };
}

const demande = (plus: Partial<DemandeRdv> = {}): DemandeRdv => ({
  id: randomUUID(),
  recueLe: NOW.toISOString(),
  debut: a('10:00').toISOString(),
  nom: 'Jeanne Fictive',
  entreprise: 'Atelier Fictif',
  email: 'jeanne@atelier.example',
  telephone: '01 23 45 67 89',
  message: 'Parler de <b>prospection</b>',
  ...plus,
});

describe('Page de rendez-vous du site', () => {
  let t: TestApp;
  let siege: Instance;
  let f: ReturnType<typeof fausseSource>;
  let s: ReturnType<typeof fauxSite>;

  const tx = <T>(fn: Parameters<typeof withInstance<T>>[2]) => withInstance(t.app.db, siege.id, fn);
  const deps = (plus: Partial<ReservationDeps> = {}): ReservationDeps => ({
    url: 'https://site.example/',
    token: 'jeton-fictif',
    http: s.http,
    realWrites: true,
    hote: 'SIMATIS',
    secretsDir: '/inexistant',
    ouvrir: () => Promise.resolve(f.source),
    ...plus,
  });
  const passer = (maintenant = NOW, plus: Partial<ReservationDeps> = {}) =>
    passerReservations(t.app.db, deps(plus), maintenant);
  const relire = (maintenant = NOW) =>
    agendaAJour(t.app.db, siege, deps(), { maintenant, force: true });
  const poser = async (...evenements: Partial<EvenementLu>[]) => {
    f.contenu.set('/cal/marc/', {
      evenements: evenements.map((e, n) => evenementFictif(`e${n}`, e)),
      partiel: true,
    });
    await relire();
  };
  const entrees = () =>
    tx((x) => x.select().from(sujets).orderBy(sujets.createdAt)).then((l) =>
      l.map(({ sourceId, titre, resume, statut, contactId }) => ({
        ...{ cle: sourceId?.split(':')[0], titre, resume: resume ?? '', statut, contactId },
      })),
    );
  const mails = () => tx((x) => x.select().from(mailRedactions).orderBy(mailRedactions.createdAt));
  const evenements = () => tx((x) => x.select().from(agendaEvenements));
  const heuresDu = (jour: string) =>
    (s.etat.liste ?? [])
      .map((h) => new Date(h))
      .filter((h) => jourDe(h) === jour)
      .map((h) =>
        h.toLocaleTimeString('fr-FR', {
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'Europe/Paris',
        }),
      );
  const etat = () => tx(lireReservation).then((r) => r!);
  const ecritures = async (oui: boolean) => {
    const config = { ...siege.config, ecrituresReelles: oui };
    await t.owner.db.update(instances).set({ config }).where(eq(instances.id, siege.id));
    siege = { ...siege, config };
  };

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    await ecritures(true);
    await tx((x) => x.insert(mailBoites).values({ instanceId: siege.id, adresse: MOI }));
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    for (const table of [
      sujets,
      propositions,
      mailRedactions,
      rendezVous,
      agendas,
      connexions,
      contacts,
    ])
      await t.owner.db.delete(table);
    s = fauxSite();
    f = fausseSource('infomaniak');
    f.etat.agendas = [agendaFictif('/cal/marc/', { principal: true, nom: 'Marc' })];
    f.contenu.set('/cal/marc/', { objets: [], presents: null, retires: [], repere: 'r1' });
    await tx((x) =>
      configureConnexion(x, {
        kind: 'agenda',
        fournisseur: 'infomaniak-agenda',
        reglages: { tamponMin: 15 },
      }),
    );
    await relire();
    await tx((x) => reglerReservation(x, { reservationActive: true }));
  });

  it('dépose les heures libres : rien de l’agenda, seulement des instants', async () => {
    await poser(
      { titre: 'Rendez-vous secret', debut: a('10:30'), fin: a('11:00') },
      { titre: 'V - Marc', debut: a('14:00'), fin: a('15:30') },
      { titre: 'Refusé', debut: a('16:00'), fin: a('17:00'), maReponse: 'non' },
    );
    expect(await passer()).toEqual({});
    expect(heuresDu(JOUR)).toEqual(['09:30', '10:00', '11:30', '16:00', '16:30']);
    expect(JSON.stringify(s.etat)).not.toContain('secret');
    expect((await etat()).etat).toMatchObject({
      publieLe: NOW.toISOString(),
      nombre: s.etat.liste!.length,
      empeche: null,
      erreur: null,
    });
  });

  it('une journée de congés ferme le jour, même notée « disponible » ; un anniversaire, non', async () => {
    const autre = jourOuvre(12);
    const journee = (jour: string) => ({
      journee: true,
      occupe: false,
      debut: a('00:00', jour),
      fin: a('00:00', decaler(jour, 1)),
    });
    await poser(
      { titre: 'Congés', ...journee(JOUR) },
      { titre: 'Anniversaire de Léa', ...journee(autre) },
      { titre: 'Vacances scolaires zone A', ...journee(autre) },
    );
    await passer();
    expect(heuresDu(JOUR)).toEqual([]);
    expect(heuresDu(autre).length).toBeGreaterThan(0);
  });

  it('confirme : agenda, invitation avec la visio, entrée ; puis la liste, puis l’acquittement', async () => {
    const [c] = await tx((x) =>
      x
        .insert(contacts)
        .values({ instanceId: siege.id, nom: 'Jeanne Fictive', email: 'jeanne@atelier.example' })
        .returning(),
    );
    const d = demande();
    s.etat.file = [d];
    expect(await passer()).toEqual({ confirmee: 1 });
    expect(await evenements()).toMatchObject([
      {
        uid: d.id,
        titre: 'V - Atelier Fictif x SIMATIS - Échange de 15 minutes',
        debut: a('10:00'),
        fin: a('10:15'),
        occupe: true,
      },
    ]);
    const [ev] = await evenements();
    expect(ev!.lienVisio).toMatch(/^https:\/\/kmeet\.infomaniak\.com\/simatis-/);
    expect(ev!.description).toContain('01 23 45 67 89');
    const [mail] = await mails();
    expect(mail).toMatchObject({
      etat: 'a_envoyer',
      a: [{ adresse: 'jeanne@atelier.example', nom: 'Jeanne Fictive' }],
    });
    expect(mail!.corps).toContain('Bonjour Jeanne,');
    expect(mail!.corps).toMatch(/est confirmé : \p{L}+ \d+(er)? \p{L}+ à 10\s?h, 15 minutes/u);
    expect(mail!.corps).toContain(ev!.lienVisio);
    const [piece] = await tx((x) => x.select().from(mailRedactionPieces));
    expect(piece).toMatchObject({ nom: 'invitation.ics' });
    expect(piece!.contenu!.toString()).toContain(`UID:${d.id}`);
    expect(await entrees()).toMatchObject([
      {
        cle: 'rdv',
        statut: 'a_traiter',
        contactId: c!.id,
        resume: expect.stringContaining('01 23') as string,
      },
    ]);
    // L'heure quitte la liste avant que le site n'oublie la demande.
    expect(s.etat.appels).toEqual(['GET en-attente', 'PUT creneaux', 'POST acquitter']);
    expect(heuresDu(JOUR)).not.toContain('10:00');
    expect(s.etat.file).toEqual([]);
  });

  it('un acquittement perdu ne double ni le rendez-vous, ni le mail, ni l’entrée', async () => {
    s.etat.file = [demande()];
    s.etat.panne = 'acquitter';
    await expect(passer()).rejects.toThrow(SiteInjoignable);
    expect((await etat()).etat.erreur).toContain('500');
    s.etat.panne = null;
    expect(await passer()).toEqual({ deja: 1 });
    expect([
      (await evenements()).length,
      (await mails()).length,
      (await entrees()).length,
      s.etat.file.length,
    ]).toEqual([1, 1, 1, 0]);
  });

  it('interrompu après l’écriture dans l’agenda : le passage suivant finit, sans se gêner lui-même', async () => {
    const d = demande();
    s.etat.file = [d];
    await passer();
    // Rien n'a été enregistré dans l'OS, mais le fournisseur, lui, a le rendez-vous.
    for (const table of [sujets, mailRedactions]) await t.owner.db.delete(table);
    s.etat.file = [d];
    // Relu si tard que l'heure est maintenant trop proche pour être proposée.
    const tard = new Date(a('10:00').getTime() - 30 * MIN);
    await relire(tard);
    expect(await passer(tard)).toEqual({ confirmee: 1 });
    expect([(await evenements()).length, f.fichiers.size, (await mails()).length]).toEqual([
      1, 1, 1,
    ]);
  });

  it('l’heure a été prise entre-temps : rien d’écrit, un mail pour en choisir une autre', async () => {
    // Pris sur le téléphone après la dernière lecture : seule la relecture le voit.
    f.contenu.set('/cal/marc/', {
      evenements: [evenementFictif('tel', { debut: a('10:10'), fin: a('11:00') })],
      partiel: true,
    });
    s.etat.file = [demande()];
    expect(await passer()).toEqual({ prise: 1 });
    expect(f.fichiers.size).toBe(0);
    const [mail] = await mails();
    expect(mail!.corps).toContain(DEMANDER_RDV);
    expect(mail!.corps).toContain('Bonjour Jeanne,');
    expect(await entrees()).toMatchObject([
      { titre: expect.stringContaining('Heure déjà prise') as string },
    ]);
    expect(s.etat.file).toEqual([]);
  });

  it('un rendez-vous voisin, dans la marge, n’est pas un chevauchement', async () => {
    await poser({ debut: a('10:15'), fin: a('11:00') });
    s.etat.file = [demande()];
    expect(await passer()).toEqual({ confirmee: 1 });
  });

  it('deux demandes pour la même heure : la première l’obtient', async () => {
    s.etat.file = [demande(), demande({ email: 'paul@autre.example', nom: 'Paul Fictif' })];
    expect(await passer()).toEqual({ confirmee: 1, prise: 1 });
    expect(await evenements()).toHaveLength(1);
  });

  it('suspecte : Marc décide, l’heure est retenue un jour ; validée, elle est confirmée', async () => {
    const d = demande({ message: 'Voir https://exemple.example/offre' });
    s.etat.file = [d];
    expect(await passer()).toEqual({ a_valider: 1 });
    expect([(await evenements()).length, (await mails()).length]).toEqual([0, 0]);
    expect(heuresDu(JOUR)).not.toContain('10:00');
    const [p] = await tx((x) => x.select().from(propositions));
    expect(p).toMatchObject({
      type: 'reservation.confirmer',
      niveau: 'L2',
      contenu: { raisons: ['lien dans le message'] },
    });
    expect(await entrees()).toMatchObject([
      { titre: expect.stringContaining('Rendez-vous à confirmer : Atelier Fictif') as string },
    ]);
    const demain = new Date(NOW.getTime() + 25 * 60 * MIN);
    await relire(demain);
    await passer(demain);
    expect(heuresDu(JOUR)).toContain('10:00');
    // Ce que fait « Confirmer » dans l'Inbox.
    const suite = await tx((x) =>
      traiterDemande(x, siege, deps(), d, { titreRdv: 'V - Fictif x SIMATIS', validee: true }),
    );
    expect(suite).toBe('confirmee');
    expect(await evenements()).toMatchObject([{ uid: d.id, titre: 'V - Fictif x SIMATIS' }]);
    expect((await entrees()).find((e) => e.cle === 'rdv')).toMatchObject({ statut: 'traite' });
  });

  it('écartée, l’heure revient, sans mail', async () => {
    s.etat.file = [demande({ email: 'x@yopmail.com' })];
    await passer();
    const [p] = await tx((x) => x.select().from(propositions));
    const ctx = { instance: siege, realWrites: true, secretsDir: '/inexistant' };
    await tx((x) => decide(x, ctx, p!.id, { decision: 'ecarter', par: 'pilote' }));
    await passer();
    expect(heuresDu(JOUR)).toContain('10:00');
    expect(await mails()).toEqual([]);
  });

  it('validée alors que l’agenda refuse : une nouvelle proposition, la demande n’est pas perdue', async () => {
    s.etat.file = [demande({ email: 'x@yopmail.com' })];
    await passer();
    const [p] = await tx((x) => x.select().from(propositions));
    // Le vrai accès à l'agenda : sans mot de passe, il échoue.
    const ctx = { instance: siege, realWrites: true, secretsDir: '/inexistant' };
    const r = await tx((x) => decide(x, ctx, p!.id, { decision: 'valider', par: 'pilote' }));
    expect(r.resultat).toMatchObject({ suite: 'a_reessayer' });
    const ouvertes = await tx((x) =>
      x.select().from(propositions).where(eq(propositions.statut, 'proposee')),
    );
    expect(ouvertes).toMatchObject([
      {
        contenu: {
          email: 'x@yopmail.com',
          raisons: [expect.stringContaining('déjà validée') as string],
        },
      },
    ]);
    expect((await entrees()).filter((e) => e.statut === 'a_traiter')).toHaveLength(1);
    expect(await mails()).toEqual([]);
  });

  it('une personne qui a déjà réservé, ou la sixième demande du jour, attend l’accord de Marc', async () => {
    s.etat.file = [demande(), demande({ debut: a('11:00').toISOString() })];
    expect(await passer()).toEqual({ confirmee: 1, a_valider: 1 });
    const heures = ['14:00', '14:30', '15:00', '15:30', '16:00'];
    s.etat.file = heures.map((h, n) =>
      demande({ debut: a(h).toISOString(), email: `p${n}@autre.example` }),
    );
    expect(await passer()).toEqual({ confirmee: 4, a_valider: 1 });
  });

  it('agenda illisible : la demande attend sur le site, et Marc est prévenu après 30 minutes', async () => {
    s.etat.file = [demande()];
    const tard = new Date(NOW.getTime() + 90 * MIN);
    const panne = { ouvrir: () => Promise.reject(new Error('panne fictive')) };
    expect(await passer(new Date(NOW.getTime() + 61 * MIN), panne)).toEqual({ reportee: 1 });
    expect(s.etat.file).toHaveLength(1);
    expect(s.etat.liste).toEqual([]);
    expect((await etat()).etat.empeche).toContain('« Marc »');
    await passer(tard, panne);
    expect(await entrees()).toMatchObject([{ cle: 'rdv-attente' }]);
    // L'agenda revient : la demande n'était pas comptée comme traitée.
    expect(await passer(tard)).toEqual({ confirmee: 1 });
    expect(s.etat.file).toEqual([]);
  });

  it('trop proche, passée, ou sans adresse utilisable : rien d’écrit, Marc rappelle', async () => {
    s.etat.file = [demande({ email: 'jeanne@atelier' }), demande({ nom: 'Paul\nFictif' })];
    expect(await passer(new Date(a('10:00').getTime() - 50 * MIN))).toEqual({ manquee: 2 });
    expect([f.fichiers.size, (await mails()).length, s.etat.file.length]).toEqual([0, 0, 0]);
    const lues = await entrees();
    expect(lues.map((e) => e.titre)).toEqual([
      'À rappeler : Atelier Fictif (Jeanne Fictive) voulait un rendez-vous',
      'À rappeler : Atelier Fictif (Paul Fictif) voulait un rendez-vous',
    ]);
    expect(lues[0]!.resume).toContain('adresse mail');
  });

  it('écritures réelles coupées : page fermée, rien d’écrit nulle part', async () => {
    s.etat.file = [demande()];
    expect(await passer(NOW, { realWrites: false })).toEqual({ reportee: 1 });
    await ecritures(false);
    expect(await passer()).toEqual({ reportee: 1 });
    await ecritures(true);
    expect(s.etat.liste).toEqual([]);
    expect([f.fichiers.size, (await evenements()).length, (await mails()).length]).toEqual([
      0, 0, 0,
    ]);
  });

  it('Marc essaie avec sa propre adresse : le rendez-vous est posé et le mail part', async () => {
    s.etat.file = [demande({ email: MOI })];
    expect(await passer()).toEqual({ confirmee: 1 });
    const [mail] = await mails();
    expect(mail).toMatchObject({ etat: 'a_envoyer', a: [{ adresse: MOI }] });
    expect(mail!.corps).toContain('kmeet.infomaniak.com');
  });

  it('jamais allumée : aucun appel ; éteinte : la liste se vide, la dernière demande est traitée', async () => {
    await tx((x) => reglerReservation(x, { reservationActive: false }));
    expect(await passer()).toBeNull();
    expect(s.etat.appels).toEqual([]);
    await tx((x) => reglerReservation(x, { reservationActive: true }));
    await passer();
    await tx((x) => reglerReservation(x, { reservationActive: false }));
    await passer();
    expect(s.etat.liste).toEqual([]);
    // Arrivée entre la lecture et la liste vide.
    s.etat.file = [demande()];
    expect(await passer()).toEqual({ confirmee: 1 });
    expect(await passer()).toEqual({});
    s.etat.appels = [];
    expect(await passer()).toBeNull();
    expect(s.etat.appels).toEqual([]);
    // Un réglage de la page n'efface pas les autres.
    expect((await etat()).tamponMin).toBe(15);
  });

  it('l’interrupteur : seulement pour l’espace du pilote, quand le site est relié', async () => {
    await tx((x) => reglerReservation(x, { reservationActive: false }));
    await createInstance(t.owner.db, { slug: 'autre', nom: 'Autre', type: 'mandat' });
    const serveur = (siteRelie: boolean) => {
      const app = Fastify();
      registerReservationRoutes(app, { db: t.app.db, siteRelie });
      return async (methode: 'GET' | 'PUT', slug = 'siege', payload?: object) => {
        const r = await app.inject({
          method: methode,
          url: `/api/i/${slug}/reservation`,
          ...(payload ? { payload } : {}),
        });
        return { code: r.statusCode, corps: r.json<Record<string, unknown>>() };
      };
    };
    const [relie, seul] = [serveur(true), serveur(false)];
    expect((await relie('GET')).corps).toMatchObject({ possible: true, active: false });
    expect((await relie('PUT', 'siege', { active: true })).corps).toMatchObject({ active: true });
    expect((await etat()).active).toBe(true);
    expect((await seul('GET')).corps).toEqual({ possible: false });
    expect((await relie('GET', 'autre')).corps).toEqual({ possible: false });
    expect((await relie('PUT', 'autre', { active: true })).code).toBe(400);
    expect((await relie('PUT', 'siege', { active: 'oui' })).code).toBe(400);
    expect((await relie('GET', 'inconnu')).code).toBe(404);
  });

  it('des caractères que la base refuse sont retirés : la demande passe, sûre ou suspecte', async () => {
    const nom = 'Jeanne\u0000 Fictive';
    s.etat.file = [
      demande({ nom, message: 'Bonjour\u0000\nà bientôt \ud800' }),
      demande({ nom, debut: a('11:00').toISOString(), email: 'x\u0000@yopmail.com' }),
    ];
    expect(await passer()).toEqual({ confirmee: 1, a_valider: 1 });
    const [ev] = await evenements();
    expect(ev!.description).toContain('Bonjour\nà bientôt');
    const [p] = await tx((x) => x.select().from(propositions));
    expect(p!.contenu).toMatchObject({ nom: 'Jeanne Fictive', email: 'x@yopmail.com' });
  });

  it('une demande illisible laisse une entrée avant de quitter le site', async () => {
    s.etat.file = [demande({ telephone: '0'.repeat(60) })];
    expect(await passer()).toEqual({ illisible: 1 });
    expect(await entrees()).toMatchObject([
      {
        cle: 'rdv-illisible',
        titre: 'À rappeler : Atelier Fictif voulait un rendez-vous',
        resume: expect.stringMatching(/jeanne@atelier\.example[^]*à 10\s?h/) as string,
      },
    ]);
    expect([s.etat.file, await mails()]).toEqual([[], []]);
  });

  it('une entrée refusée par la base ne retient pas les autres, et sa raison ne cite personne', async () => {
    const refuser = (motif: string) =>
      t.owner.db.execute(
        sql.raw(`alter table sujets add constraint essai_refus check (titre not like '${motif}')`),
      );
    const permettre = () =>
      t.owner.db.execute(sql.raw('alter table sujets drop constraint if exists essai_refus'));
    const refusee = demande({
      entreprise: 'Refus Fictif',
      recueLe: new Date(NOW.getTime() - 40 * MIN).toISOString(),
    });
    try {
      await refuser('%Refus%');
      s.etat.file = [
        refusee,
        demande({ debut: a('15:00').toISOString(), email: 'p@autre.example' }),
      ];
      expect(await passer()).toEqual({ reportee: 1, non_signalee: 1, confirmee: 1 });
      expect(s.etat.file).toEqual([refusee]);
      expect(heuresDu(JOUR)).toContain('16:00');
      await permettre();
      await refuser('Rendez-vous pris%Refus%');
      expect(await passer()).toEqual({ reportee: 1 });
      const lue = (await entrees()).find((e) => e.cle === 'rdv-attente');
      expect(lue!.resume).toContain('Erreur technique');
      expect(lue!.resume).not.toMatch(/insert into|params/i);
    } finally {
      await permettre();
    }
  });

  it('validée dans l’Inbox : l’agenda est relu, une heure prise à l’instant ne l’est pas deux fois', async () => {
    const d = demande({ email: 'x@yopmail.com' });
    s.etat.file = [d];
    expect(await passer()).toEqual({ a_valider: 1 });
    f.contenu.set('/cal/marc/', {
      evenements: [evenementFictif('tel', { debut: a('10:00'), fin: a('11:00') })],
      partiel: true,
    });
    const suite = await tx((x) =>
      traiterDemande(x, siege, deps(), d, { titreRdv: 'V - Fictif x SIMATIS', validee: true }),
    );
    expect(suite).toBe('prise');
    expect(f.fichiers.size).toBe(0);
  });

  it('Google renomme les rendez-vous : l’OS reconnaît quand même les siens', async () => {
    const chezGoogle = (id: string) => `${id.replaceAll('-', '')}@google.com`;
    const [d, ancien] = [demande(), randomUUID()];
    const paul = 'paul@autre.example';
    await poser(
      { uid: chezGoogle(d.id), debut: a('10:00'), fin: a('10:15') },
      {
        uid: chezGoogle(ancien),
        debut: a('15:00'),
        fin: a('15:15'),
        invites: [{ adresse: paul, nom: null, reponse: 'attente' }],
      },
    );
    await tx((x) =>
      x.insert(sujets).values({
        instanceId: siege.id,
        type: 'autre',
        titre: 'Rendez-vous pris sur le site',
        origine: 'site',
        source: 'site',
        sourceId: `rdv:${ancien}`,
      }),
    );
    s.etat.file = [d, demande({ email: paul, debut: a('11:00').toISOString() })];
    expect(await passer()).toEqual({ confirmee: 1, a_valider: 1 });
  });

  it('les entrées portent la clé qui empêche un second passage', async () => {
    const d = demande();
    s.etat.file = [d];
    await passer();
    const n = await tx((x) =>
      x.$count(sujets, and(eq(sujets.source, 'site'), like(sujets.sourceId, `rdv:${d.id}`))),
    );
    expect(n).toBe(1);
  });
});
