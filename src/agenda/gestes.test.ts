import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { agendaFictif, fausseSource } from '../../test/evenement-fictif.js';
import { connexions } from '../connexions/schema.js';
import { configureConnexion } from '../connexions/service.js';
import { GoogleError } from '../connecteurs/google/oauth.js';
import {
  contacts,
  entreprises,
  opportunites,
  rdvAffaires,
  rdvContacts,
  rdvEntreprises,
  rendezVous,
} from '../crm/schema.js';
import { creerRendezVousOs } from '../conversion/rdv.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { mailBoites, mailRedactionPieces, mailRedactions } from '../messages/schema.js';
import { agendaAJour } from './acces.js';
import { creerGestes, empreinte, visibleDe, type Gestes } from './gestes.js';
import { agendaEvenements, agendas } from './schema.js';
import { GesteImpossible, ModifieAilleurs, type SaisieEvenement } from './types.js';

const MOI = 'moi@exemple.example';
const H = 3_600_000;
// Toujours à venir : un rendez-vous passé ne prévient personne.
const DEBUT = new Date(Math.ceil(Date.now() / H) * H + 7 * 24 * H);
const dans = (heures: number) => new Date(DEBUT.getTime() + heures * H);
const saisie = (plus: Partial<SaisieEvenement> = {}): SaisieEvenement => ({
  titre: 'V - Acme x Marc - Point fictif',
  description: null,
  lieu: null,
  debut: DEBUT.toISOString(),
  fin: dans(1).toISOString(),
  journee: false,
  repetition: null,
  invites: [],
  rappelMin: null,
  occupe: true,
  lienVisio: null,
  ...plus,
});
const a = (heures: number, duree = 1) => ({
  debut: dans(heures).toISOString(),
  fin: dans(heures + duree).toISOString(),
});
const LEA = { adresse: 'lea@acme.example', nom: null };

describe('Gestes sur l’agenda', () => {
  let t: TestApp;
  let siege: Instance;
  let f: ReturnType<typeof fausseSource>;
  let g: Gestes;
  let numero = 0;
  const uuid = () => `00000000-0000-4000-8000-${String((numero += 1)).padStart(12, '0')}`;

  const tx = <T>(fn: Parameters<typeof withInstance<T>>[2]) => withInstance(t.app.db, siege.id, fn);
  const acces = () => ({
    secretsDir: '/inexistant',
    ouvrir: () => Promise.resolve(f.source),
  });
  const gestes = (realWrites = true) => creerGestes({ db: t.app.db, realWrites, ...acces() });
  const lignes = () =>
    tx((x) =>
      x
        .select({ e: agendaEvenements, agenda: agendas.nom })
        .from(agendaEvenements)
        .innerJoin(agendas, eq(agendas.id, agendaEvenements.agendaId))
        .orderBy(agendaEvenements.debut),
    ).then((l) => l.filter(({ e }) => !e.supprimeLe).map(({ e, agenda }) => ({ ...e, agenda })));
  const fiche = () => tx((x) => x.select().from(rendezVous)).then((l) => l[0]);
  const creer = async (plus: Partial<SaisieEvenement> = {}) => {
    const r = await g.creer(siege, { id: uuid(), saisie: saisie(plus) });
    return { ...r, id: r.id!, ligne: (await lignes()).find((e) => e.id === r.id)! };
  };
  const version = (id: string) =>
    tx(async (x) => {
      if (id.startsWith('os:')) return empreinte(visibleDe((await fiche())!));
      const [e] = await x.select().from(agendaEvenements).where(eq(agendaEvenements.id, id));
      return empreinte(e!);
    });
  const deplacer = async (id: string, plus: Partial<SaisieEvenement>, portee?: 'une' | 'tout') =>
    g.modifier(siege, id, { version: await version(id), portee: portee ?? 'une', saisie: plus });

  beforeAll(async () => {
    t = await setupTestApp();
    siege = await createInstance(t.owner.db, { slug: 'siege', nom: 'Siège', type: 'propre' });
    siege = { ...siege, config: { ...siege.config, ecrituresReelles: true } };
    await tx(async (x) => {
      const [e] = await x
        .insert(entreprises)
        .values({ instanceId: siege.id, nom: 'Acme Fictive' })
        .returning();
      const [c] = await x
        .insert(contacts)
        .values({
          instanceId: siege.id,
          nom: 'Léa Dupont',
          prenom: 'Léa',
          nomFamille: 'Dupont',
          email: LEA.adresse,
          entrepriseId: e!.id,
        })
        .returning();
      await x.insert(opportunites).values({
        instanceId: siege.id,
        titre: 'Affaire fictive',
        etape: 'qualification',
        contactId: c!.id,
      });
      await x.insert(mailBoites).values({ instanceId: siege.id, adresse: MOI });
    });
  });
  afterAll(() => t.drop());
  beforeEach(async () => {
    for (const table of [agendas, rendezVous, mailRedactions, connexions])
      await t.owner.db.delete(table);
    f = fausseSource('infomaniak');
    f.etat.agendas = [
      agendaFictif('/cal/marc/', { principal: true, nom: 'Marc' }),
      agendaFictif('/cal/pierre/', { nom: 'Pierre', aMoi: false, droits: 'lecture' }),
    ];
    const vide = { objets: [], presents: null, retires: [], repere: 'r1' };
    f.contenu.set('/cal/marc/', vide).set('/cal/pierre/', vide);
    await tx((x) =>
      configureConnexion(x, { kind: 'agenda', fournisseur: 'infomaniak-agenda', reglages: {} }),
    );
    await agendaAJour(t.app.db, siege, acces());
    g = gestes();
  });

  it('crée dans l’agenda principal ; le même formulaire envoyé deux fois, un seul rendez-vous', async () => {
    const id = uuid();
    const demande = { id, saisie: saisie() };
    const r = await g.creer(siege, demande);
    expect(r).toMatchObject({ dansLOs: false, prevenir: null });
    await g.creer(siege, demande);
    expect(await lignes()).toMatchObject([
      { id: r.id, uid: id, agenda: 'Marc', titre: 'V - Acme x Marc - Point fictif', debut: DEBUT },
    ]);
    // Personne de connu : ce n'est pas un rendez-vous client.
    expect(await fiche()).toBeUndefined();
  });

  it('un invité connu : la fiche du rendez-vous est reliée au contact, à l’entreprise et à l’affaire', async () => {
    const r = await creer({ invites: [LEA], lienVisio: 'https://kmeet.example/x' });
    const rdv = (await fiche())!;
    expect(r.ligne.eventId).toBe(rdv.eventId);
    expect(rdv).toMatchObject({
      statut: 'rdv',
      debut: DEBUT,
      participants: [LEA.adresse],
      lienVisio: 'https://kmeet.example/x',
    });
    expect(rdv.eventId).toMatch(/^os:/);
    const liens = await tx(async (x) => [
      await x.$count(rdvContacts),
      await x.$count(rdvEntreprises),
      await x.$count(rdvAffaires),
    ]);
    expect(liens).toEqual([1, 1, 1]);
    // Annulé aussitôt : ni événement, ni fiche.
    await g.annuler(siege, r.jeton);
    expect(await lignes()).toEqual([]);
    expect(await fiche()).toBeUndefined();
  });

  it('déplace, et la fiche suit ; annuler remet tout, une seule fois', async () => {
    const { id, ligne } = await creer({ invites: [LEA] });
    const r = await deplacer(id, a(48));
    expect(r.id).toBe(id);
    expect(await lignes()).toMatchObject([{ id, eventId: ligne.eventId, debut: dans(48) }]);
    expect(await fiche()).toMatchObject({ debut: dans(48), fin: dans(49) });
    await g.annuler(siege, r.jeton);
    expect((await lignes())[0]!.debut).toEqual(DEBUT);
    expect((await fiche())!.debut).toEqual(DEBUT);
    await expect(g.annuler(siege, r.jeton)).rejects.toThrow('Il est trop tard pour annuler');
  });

  it('une série : cette date seulement, ou toutes', async () => {
    await creer({ repetition: { rythme: 'semaine', jusquau: null } });
    const [, deuxieme, troisieme] = await lignes();
    const une = await deplacer(deuxieme!.id, {
      debut: new Date(deuxieme!.debut.getTime() + 2 * H).toISOString(),
      fin: new Date(deuxieme!.fin.getTime() + 2 * H).toISOString(),
    });
    let apres = await lignes();
    expect(apres[1]!.debut.getTime() - deuxieme!.debut.getTime()).toBe(2 * H);
    expect(apres[2]!.debut).toEqual(troisieme!.debut);
    await g.annuler(siege, une.jeton);
    const n = (await lignes()).length;
    await g.supprimer(siege, troisieme!.id, {
      version: await version(troisieme!.id),
      portee: 'une',
    });
    expect(await lignes()).toHaveLength(n - 1);
    apres = await lignes();
    const tout = await g.supprimer(siege, apres[0]!.id, {
      version: await version(apres[0]!.id),
      portee: 'tout',
    });
    expect(await lignes()).toEqual([]);
    await g.annuler(siege, tout.jeton);
    expect(await lignes()).toHaveLength(n - 1);
  });

  it('supprime, et la fiche est écartée ; annuler la rend comme avant', async () => {
    const { id } = await creer({ invites: [LEA] });
    const r = await g.supprimer(siege, id, { version: await version(id), portee: 'tout' });
    expect(await lignes()).toEqual([]);
    expect(await fiche()).toMatchObject({ statut: 'ignore', tri: 'manuel' });
    await g.annuler(siege, r.jeton);
    expect(await lignes()).toMatchObject([{ id }]);
    expect(await fiche()).toMatchObject({ statut: 'rdv', tri: 'aucun' });
  });

  it('changé ailleurs : rien n’est écrit, et la copie est relue', async () => {
    const { id } = await creer();
    await expect(
      g.modifier(siege, id, { version: 'ancienne', portee: 'une', saisie: a(5) }),
    ).rejects.toThrow(ModifieAilleurs);
    const [cle, o] = [...f.fichiers][0]!;
    const ailleurs = {
      ...o,
      version: 'telephone',
      ics: o.ics.replace('Point fictif', 'Changé au téléphone'),
    };
    f.fichiers.set(cle, ailleurs);
    f.contenu.set('/cal/marc/', { objets: [ailleurs], presents: null, retires: [], repere: 'r2' });
    await expect(deplacer(id, a(5))).rejects.toThrow('Ce rendez-vous a changé ailleurs');
    expect(f.fichiers.get(cle)).toEqual(ailleurs);
    expect(await lignes()).toMatchObject([
      { titre: 'V - Acme x Marc - Changé au téléphone', debut: DEBUT },
    ]);
  });

  it('refus du fournisseur : rien ne change dans l’OS', async () => {
    const { id } = await creer();
    f.source.modifier = () => Promise.reject(new GoogleError('Google 503', 503));
    f.source.creer = () => Promise.reject(new GoogleError('Google 503', 503));
    await expect(deplacer(id, a(5))).rejects.toThrow('Google 503');
    await expect(creer({ invites: [LEA] })).rejects.toThrow('Google 503');
    expect(await lignes()).toMatchObject([{ id, debut: DEBUT }]);
    expect(await fiche()).toBeUndefined();
  });

  it('agenda en lecture, ou espace inconnu : refusé', async () => {
    const [pierre] = await tx((x) =>
      x
        .select({ id: agendas.id })
        .from(agendas)
        .where(and(eq(agendas.instanceId, siege.id), eq(agendas.nom, 'Pierre'))),
    );
    await expect(
      g.creer(siege, { id: uuid(), agendaId: pierre!.id, saisie: saisie() }),
    ).rejects.toThrow(GesteImpossible);
    await expect(
      g.modifier(siege, uuid(), { version: '', portee: 'une', saisie: {} }),
    ).rejects.toThrow(ModifieAilleurs);
  });

  it('écritures coupées : créé dans l’OS seulement, et l’agenda du fournisseur ne bouge pas', async () => {
    const chezLui = await creer();
    g = gestes(false);
    const r = await creer({ invites: [LEA] });
    expect(r.dansLOs).toBe(true);
    expect(r.ligne.agenda).toBe('Dans l’OS');
    expect(f.fichiers.size).toBe(1);
    // Celui-là se déplace : il n'existe que dans l'OS.
    const d = await deplacer(r.id, a(3));
    expect((await fiche())!.debut).toEqual(dans(3));
    await g.annuler(siege, d.jeton);
    expect((await fiche())!.debut).toEqual(DEBUT);
    await expect(deplacer(chezLui.id, a(3))).rejects.toThrow(/écritures réelles/i);
  });

  it('sans agenda branché : créé dans l’OS', async () => {
    await t.owner.db.delete(agendas);
    await t.owner.db.delete(connexions);
    expect(await creer()).toMatchObject({ dansLOs: true, ligne: { agenda: 'Dans l’OS' } });
    // Une seule fois.
    await creer();
    expect(await tx((x) => x.$count(agendas))).toBe(1);
  });

  it('un rendez-vous de l’OS sans copie : le déplacer le met dans l’agenda, le retirer l’écarte', async () => {
    const eventId = `os:${uuid()}`;
    await tx((x) =>
      x.insert(rendezVous).values({
        instanceId: siege.id,
        eventId,
        titre: 'Ancien',
        debut: DEBUT,
        fin: dans(1),
        lieu: 'Ici',
        participants: [LEA.adresse],
        statut: 'rdv',
      }),
    );
    const r = await deplacer(eventId, a(4));
    expect(await lignes()).toMatchObject([
      {
        eventId,
        titre: 'Ancien',
        lieu: 'Ici',
        debut: dans(4),
        invites: [{ adresse: LEA.adresse }],
      },
    ]);
    expect((await fiche())!.debut).toEqual(dans(4));
    await g.annuler(siege, r.jeton);
    expect(await lignes()).toEqual([]);
    expect(await fiche()).toMatchObject({ debut: DEBUT, statut: 'rdv', tri: 'aucun' });
    const s = await g.supprimer(siege, eventId, {
      version: await version(eventId),
      portee: 'tout',
    });
    expect(await fiche()).toMatchObject({ statut: 'ignore' });
    await g.annuler(siege, s.jeton);
    expect(await fiche()).toMatchObject({ statut: 'rdv' });
  });

  it('un rendez-vous de l’OS que l’agenda a déjà, sans que la copie le sache : pas de doublon', async () => {
    const r = await creer({ invites: [LEA] });
    const { eventId } = r.ligne;
    const objets = [...f.fichiers.values()];
    f.contenu.set('/cal/marc/', { objets, presents: null, retires: [], repere: 'r2' });
    await t.owner.db.delete(agendaEvenements);
    const d = await deplacer(eventId, a(6));
    expect(f.fichiers.size).toBe(1);
    expect(await lignes()).toMatchObject([{ id: d.id, eventId, debut: dans(6) }]);
  });

  it('créé ailleurs dans l’OS (visio, Inbox) : dans l’agenda Infomaniak aussitôt', async () => {
    const nouveau = (realWrites = true) =>
      creerRendezVousOs(
        t.app.db,
        siege,
        {
          titre: 'Point visio',
          debut: DEBUT.toISOString(),
          dureeMinutes: 45,
          invites: [LEA.adresse],
        },
        { realWrites, ...acces() },
      );
    const r = await nouveau();
    // Personne n'a été prévenu, et aucun lien n'existe : l'écran ne doit pas dire l'inverse.
    expect(r.google).toBe('sans_invitation');
    expect(await lignes()).toMatchObject([
      { eventId: r.id, agenda: 'Marc', titre: 'Point visio', invites: [{ adresse: LEA.adresse }] },
    ]);
    expect((await nouveau(false)).google).toBe('simulation');
    f.source.creer = () => Promise.reject(new GoogleError('Panne', 503));
    expect((await nouveau()).google).toBe('erreur');
    expect(await lignes()).toHaveLength(1);
    // Le rendez-vous, lui, n'est jamais perdu.
    expect(await tx((x) => x.$count(rendezVous))).toBe(3);
  });

  describe('prévenir', () => {
    it('proposé pour un nouvel horaire, un nouvel invité ou une annulation, sinon jamais', async () => {
      const { id, prevenir } = await creer({ invites: [LEA] });
      expect(prevenir).toEqual(['Léa Dupont']);
      expect((await deplacer(id, { titre: 'Autre titre' })).prevenir).toBeNull();
      expect((await deplacer(id, { rappelMin: 10, lieu: 'Bureau' })).prevenir).toBeNull();
      expect((await deplacer(id, a(3))).prevenir).toEqual(['Léa Dupont']);
      const paul = { adresse: 'paul@acme.example', nom: 'Paul Fictif' };
      expect((await deplacer(id, { invites: [LEA, paul] })).prevenir).toEqual(['Paul Fictif']);
      const s = await g.supprimer(siege, id, { version: await version(id), portee: 'tout' });
      expect(s.prevenir).toEqual(['Léa Dupont', 'Paul Fictif']);
      // Sans invité, ou déjà passé.
      expect((await creer()).prevenir).toBeNull();
      expect((await creer({ ...a(-24 * 30), invites: [LEA] })).prevenir).toBeNull();
    });

    it('le mail part dans dix secondes, avec l’invitation ; annuler retire les deux', async () => {
      const { id } = await creer({ invites: [LEA] });
      const { jeton } = await deplacer(id, a(48));
      const mail = await g.prevenir(siege, jeton);
      expect(mail).toMatchObject({
        etat: 'a_envoyer',
        a: [{ adresse: LEA.adresse, nom: 'Léa Dupont' }],
        corps: expect.stringMatching(/^<p>Bonjour Léa,<\/p><p>Notre rendez-vous du/) as string,
        pieces: [{ type: 'text/calendar; charset=utf-8; method=REQUEST' }],
      });
      // Un second clic ne fait pas un second mail.
      expect((await g.prevenir(siege, jeton)).id).toBe(mail.id);
      const [piece] = await tx((x) => x.select().from(mailRedactionPieces));
      expect(piece!.contenu!.toString()).toContain('METHOD:REQUEST');
      await g.annuler(siege, jeton);
      expect(await tx((x) => x.$count(mailRedactions))).toBe(0);
      expect((await lignes())[0]!.debut).toEqual(DEBUT);
    });

    it('déplacé deux fois avant de prévenir : le mail part de l’horaire que l’invité connaît', async () => {
      const suite = async (id: string, suiteDe: string, plus: Partial<SaisieEvenement>) =>
        g.modifier(siege, id, {
          version: await version(id),
          portee: 'une',
          saisie: plus,
          suiteDe,
        });
      const { id, jeton: creation } = await creer({ invites: [LEA] });
      // Jamais annoncé : il l'est à son dernier horaire, comme un nouveau.
      const r = await suite(id, creation, a(2));
      expect((await g.prevenir(siege, r.jeton)).corps).toContain('Je vous confirme');
      const un = await deplacer(id, a(24));
      const deux = await suite(id, un.jeton, a(48));
      const { corps } = await g.prevenir(siege, deux.jeton);
      const heure = (d: Date) =>
        d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'Europe/Paris' });
      const jours = [dans(2), dans(48)].map((d) => heure(d).replace(/^1 /, '1er '));
      expect(corps).toContain(jours[0]);
      expect(corps).toContain(jours[1]);
      // Revenu à l'horaire connu, ou supprimé avant d'avoir été annoncé : rien à dire.
      const trois = await deplacer(id, a(72));
      expect((await suite(id, trois.jeton, a(48))).prevenir).toBeNull();
      const neuf = await creer({ invites: [LEA] });
      const s = await g.supprimer(siege, neuf.id, {
        version: await version(neuf.id),
        portee: 'tout',
        suiteDe: neuf.jeton,
      });
      expect(s.prevenir).toBeNull();
    });

    it('mail déjà parti : l’annulation est refusée, et l’explique', async () => {
      const { id } = await creer({ invites: [LEA] });
      const { jeton } = await g.supprimer(siege, id, {
        version: await version(id),
        portee: 'tout',
      });
      const mail = await g.prevenir(siege, jeton);
      expect(mail.pieces[0]!.type).toContain('method=CANCEL');
      await tx((x) => x.update(mailRedactions).set({ etat: 'envoye' }));
      await expect(g.annuler(siege, jeton)).rejects.toThrow('Le mail est déjà parti');
      expect(await lignes()).toEqual([]);
    });
  });
});
