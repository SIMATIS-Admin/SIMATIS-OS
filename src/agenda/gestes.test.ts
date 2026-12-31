import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { agendaFictif, evenementFictif, fausseSource } from '../../test/evenement-fictif.js';
import { oublierReleves } from '../../test/google-agenda.js';
import { messageFictif } from '../../test/message-fictif.js';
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
import { rangerMessages, recalculer } from '../messages/copie.js';
import { boiteDe } from '../messages/passage.js';
import { creerRedaction, modifierRedaction } from '../messages/redaction.js';
import {
  mailBoites,
  mailMessages,
  mailRedactionPieces,
  mailRedactions,
} from '../messages/schema.js';
import { ajouterSignature, definirDefaut } from '../prospection/signatures.js';
import { agendaAJour, heuresPrises } from './acces.js';
import { lireEcran } from './ecran.js';
import { empreinte } from './empreinte.js';
import { creerGestes, visibleDe, type Gestes } from './gestes.js';
import { agendaEvenements, agendas } from './schema.js';
import { GesteImpossible, ModifieAilleurs, type SaisieEvenement } from './types.js';

const MOI = 'moi@exemple.example';
const H = 3_600_000;
// Toujours à venir : un rendez-vous passé ne prévient personne. À heure fixe : lancés le soir, les
// tests qui décalent un rendez-vous de quelques heures le feraient sinon changer de jour.
const DEBUT = new Date(Math.floor(Date.now() / (24 * H)) * 24 * H + (7 * 24 + 9) * H);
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

  it.each(['infomaniak', 'google'] as const)(
    'créé ailleurs dans l’OS (Inbox, proposition) : dans l’agenda aussitôt, chez %s',
    async (chez) => {
      if (chez === 'google') {
        const { agendas: lus } = f.etat;
        f = fausseSource('google');
        f.etat.agendas = lus;
        await tx((x) =>
          configureConnexion(x, { kind: 'agenda', fournisseur: 'google-agenda', reglages: {} }),
        );
        await t.owner.db.delete(agendas);
        await oublierReleves(t.owner.db);
        await agendaAJour(t.app.db, siege, acces());
        f.source.creer = (_agenda, { titre, debut }, { id, idOs }) =>
          Promise.resolve({
            uid: `${id}@google.com`,
            lecture: {
              evenements: [evenementFictif(id, { titre, debut: new Date(debut), idOs })],
              partiel: true,
            },
            invitation: () => '',
            defaire: () => Promise.reject(new Error('Rien à défaire ici')),
          });
      }
      const nouveau = (realWrites = true) =>
        creerRendezVousOs(
          t.app.db,
          siege,
          { titre: 'Point fictif', debut: DEBUT.toISOString(), dureeMinutes: 45 },
          { realWrites, ...acces() },
        );
      const r = await nouveau();
      expect(r.copie).toBe('ok');
      expect(await lignes()).toMatchObject([
        { eventId: r.id, agenda: 'Marc', titre: 'Point fictif' },
      ]);
      expect((await nouveau(false)).copie).toBe('simulation');
      f.source.creer = () => Promise.reject(new GoogleError('Panne', 503));
      expect((await nouveau()).copie).toBe('erreur');
      expect(await lignes()).toHaveLength(1);
      // Le rendez-vous, lui, n'est jamais perdu.
      expect(await tx((x) => x.$count(rendezVous))).toBe(3);
    },
  );
  it('sans agenda branché, un rendez-vous créé ailleurs reste dans l’OS', async () => {
    await t.owner.db.delete(connexions);
    const saisi = { titre: 'Point fictif', debut: DEBUT.toISOString(), dureeMinutes: 45 };
    const r = await creerRendezVousOs(t.app.db, siege, saisi, { realWrites: true, ...acces() });
    expect(r).toMatchObject({ copie: 'indisponible' });
    expect(f.fichiers.size).toBe(0);
  });

  const ecran = () => {
    const jour = (d: Date) => d.toISOString().slice(0, 10);
    // Un jour de marge : le soir, une série décalée de deux heures finit le lendemain.
    return tx((x) => lireEcran(x, siege, { du: jour(DEBUT), au: jour(dans(29 * 24)) }, 'Marc'));
  };

  it('une série avec un client connu : toutes ses dates, et une seule fiche qui ne bouge plus', async () => {
    const { ligne } = await creer({
      invites: [LEA],
      repetition: { rythme: 'semaine', jusquau: null },
    });
    const vues = await ecran();
    expect(vues).toHaveLength(5);
    expect(new Set(vues.map((e) => e.client?.nom))).toEqual(new Set(['Acme Fictive']));
    const objets = [...f.fichiers.values()].map((o) => ({ ...o, version: 'relu' }));
    f.contenu.set('/cal/marc/', { objets, presents: null, retires: [], repere: 'r2' });
    await agendaAJour(t.app.db, siege, acces(), { force: true });
    expect(await tx((x) => x.$count(rendezVous))).toBe(1);
    expect(await fiche()).toMatchObject({ eventId: ligne.eventId, debut: DEBUT, statut: 'rdv' });
    // Toute la série bouge : la fiche suit la même date.
    await deplacer(ligne.id, a(2), 'tout');
    expect((await fiche())!.debut).toEqual(dans(2));
    expect(await ecran()).toHaveLength(5);
    // Sa date seule est supprimée : la fiche ne passe pas à la suivante.
    const [premiere] = await lignes();
    await g.supprimer(siege, premiere!.id, {
      version: await version(premiere!.id),
      portee: 'une',
    });
    expect(await fiche()).toMatchObject({ debut: dans(2), statut: 'ignore' });
    expect(await ecran()).toHaveLength(4);
  });

  it('un rendez-vous déjà relié qui devient hebdomadaire garde sa fiche', async () => {
    const { id } = await creer({ invites: [LEA] });
    await deplacer(id, { repetition: { rythme: 'semaine', jusquau: null } }, 'tout');
    expect(await ecran()).toHaveLength(5);
    expect(await fiche()).toMatchObject({ debut: DEBUT, statut: 'rdv' });
  });

  it('le dernier invité retiré l’est vraiment ; annuler le rend', async () => {
    const { id } = await creer();
    await deplacer(id, { invites: [LEA] });
    const r = await deplacer(id, { invites: [] });
    expect((await lignes())[0]!.invites).toEqual([]);
    expect((await deplacer(id, a(5))).prevenir).toBeNull();
    await deplacer(id, a(0));
    await g.annuler(siege, r.jeton);
    expect((await lignes())[0]!.invites).toMatchObject([{ adresse: LEA.adresse }]);
  });

  it('un invité ajouté au téléphone n’est pas effacé sans le dire', async () => {
    const { id } = await creer({ invites: [LEA] });
    const [cle, o] = [...f.fichiers][0]!;
    const avecPaul = {
      ...o,
      version: 'telephone',
      ics: o.ics.replace('ATTENDEE', 'ATTENDEE:mailto:paul@acme.example\r\nATTENDEE'),
    };
    f.fichiers.set(cle, avecPaul);
    const zoe = { adresse: 'zoe@acme.example', nom: null };
    await expect(deplacer(id, { invites: [LEA, zoe] })).rejects.toThrow(ModifieAilleurs);
    expect(f.fichiers.get(cle)).toEqual(avecPaul);
    // Un simple déplacement, lui, ne touche pas aux invités.
    await deplacer(id, a(3));
    expect(f.fichiers.get(cle)!.ics).toContain('paul@acme.example');
  });

  it('même formulaire renvoyé après une correction : un seul rendez-vous, corrigé', async () => {
    const id = uuid();
    await g.creer(siege, { id, saisie: saisie({ invites: [LEA] }) });
    await g.creer(siege, { id, saisie: saisie({ invites: [LEA], titre: 'Corrigé', ...a(2) }) });
    expect(await lignes()).toMatchObject([{ titre: 'Corrigé', debut: dans(2) }]);
    expect(await fiche()).toMatchObject({ titre: 'Corrigé', debut: dans(2) });
    expect(g.questions(siege)).toHaveLength(1);
  });

  it('un rendez-vous de l’OS déplacé puis remis reste à l’écran et garde son heure', async () => {
    const eventId = `os:${uuid()}`;
    await tx((x) =>
      x.insert(rendezVous).values({
        instanceId: siege.id,
        eventId,
        titre: 'Ancien',
        debut: DEBUT,
        fin: dans(1),
        participants: [],
        statut: 'rdv',
      }),
    );
    const r = await deplacer(eventId, a(4));
    await g.annuler(siege, r.jeton);
    expect(await ecran()).toMatchObject([{ id: eventId, titre: 'Ancien' }]);
    const prises = await tx((x) => heuresPrises(x, { du: DEBUT, au: dans(10) }));
    expect(prises.map((p) => p.debut)).toEqual([DEBUT]);
  });

  it('le même rendez-vous dans l’agenda d’un collègue : la fiche suit celui de Marc', async () => {
    const { id } = await creer({ invites: [LEA] });
    const chezPierre = [...f.fichiers.values()].map((o) => ({ ...o, cle: '/cal/pierre/x.ics' }));
    f.contenu.set('/cal/pierre/', {
      objets: chezPierre,
      presents: null,
      retires: [],
      repere: 'r2',
    });
    await tx((x) => x.update(agendas).set({ suivi: true, affiche: true }));
    await deplacer(id, a(48));
    await agendaAJour(t.app.db, siege, acces(), { force: true });
    await agendaAJour(t.app.db, siege, acces(), { force: true });
    expect((await fiche())!.debut).toEqual(dans(48));
    await g.supprimer(siege, id, { version: await version(id), portee: 'tout' });
    expect(await fiche()).toMatchObject({ statut: 'ignore' });
  });

  it('pendant le passage à Infomaniak, un agenda encore chez Google ne se modifie pas', async () => {
    const { id } = await creer();
    await tx((x) =>
      x.update(agendas).set({ fournisseur: 'google' }).where(eq(agendas.nom, 'Marc')),
    );
    for (const geste of [
      g.supprimer(siege, id, { version: await version(id), portee: 'tout' }),
      deplacer(id, a(3)),
    ])
      await expect(geste).rejects.toThrow(/encore chez Google/);
    expect(await lignes()).toHaveLength(1);
  });

  it('Google renomme l’événement : annuler sa création retire bien la fiche', async () => {
    const vrai = f.source.creer.bind(f.source);
    f.source.creer = (agenda, s, o) => vrai(agenda, s, { ...o, id: `${o.id}@google.com` });
    const { jeton } = await creer({ invites: [LEA] });
    await g.annuler(siege, jeton);
    expect(await fiche()).toBeUndefined();
  });

  describe('prévenir', () => {
    it('proposé pour un nouvel horaire, un nouvel invité ou une annulation, sinon jamais', async () => {
      const { id, prevenir, jeton } = await creer({ invites: [LEA] });
      expect(prevenir).toEqual(['Léa Dupont']);
      await g.prevenir(siege, jeton);
      expect((await deplacer(id, { titre: 'Autre titre' })).prevenir).toBeNull();
      expect((await deplacer(id, { rappelMin: 10, lieu: 'Bureau' })).prevenir).toBeNull();
      const d = await deplacer(id, a(3));
      expect(d.prevenir).toEqual(['Léa Dupont']);
      await g.prevenir(siege, d.jeton);
      const paul = { adresse: 'paul@acme.example', nom: 'Paul Fictif' };
      expect((await deplacer(id, { invites: [LEA, paul] })).prevenir).toEqual(['Paul Fictif']);
      // Paul n'en sait encore rien : un nouveau titre ne le fait pas oublier.
      const t2 = await deplacer(id, { titre: 'Encore un autre' });
      expect(t2.prevenir).toEqual(['Paul Fictif']);
      await g.prevenir(siege, t2.jeton);
      const s = await g.supprimer(siege, id, { version: await version(id), portee: 'tout' });
      expect(s.prevenir).toEqual(['Léa Dupont', 'Paul Fictif']);
      // Sans invité, ou déjà passé.
      expect((await creer()).prevenir).toBeNull();
      expect((await creer({ ...a(-24 * 30), invites: [LEA] })).prevenir).toBeNull();
    });

    it('le mail part dans dix secondes, avec l’invitation ; annuler retire les deux', async () => {
      const { id, jeton: creation } = await creer({ invites: [LEA] });
      await g.sansPrevenir(siege, creation);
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

    describe('avec le mail que Marc a écrit', () => {
      const SALLE = 'https://kmeet.example/simatis-abc';
      const mail = (plus = {}) => ({
        objet: 'Notre visio : point fictif',
        texte: 'Bonjour Léa,\n\nVoici le lien.',
        signatureId: null,
        ...plus,
      });
      const inviter = () => creer({ invites: [LEA], lienVisio: SALLE });
      const PNG = {
        typeMime: 'image/png',
        imageBase64:
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      };

      it('son objet, son texte, sa signature et l’invitation ; un second clic n’en fait pas deux', async () => {
        const [s, defaut] = await tx(async (x) => {
          const [une, deux] = [
            await ajouterSignature(x, { nom: 'Courte', ...PNG }),
            await ajouterSignature(x, { nom: 'Complète', ...PNG }),
          ];
          await definirDefaut(x, deux.id);
          return [une, deux];
        });
        const { jeton } = await inviter();
        const parti = await g.prevenir(siege, jeton, mail({ signatureId: s.id }));
        expect(parti).toMatchObject({
          mode: 'nouveau',
          etat: 'a_envoyer',
          a: [{ adresse: LEA.adresse }],
          objet: 'Notre visio : point fictif',
          signature: s.id,
          pieces: [{ type: 'text/calendar; charset=utf-8; method=REQUEST' }],
        });
        expect(parti.corps).toContain('<p>Bonjour Léa,</p><p>Voici le lien.</p>');
        expect(parti.corps).toContain(`<a href="${SALLE}">${SALLE}</a>`);
        const [piece] = await tx((x) => x.select().from(mailRedactionPieces));
        expect(piece!.contenu!.toString().replace(/\r\n /g, '')).toContain(SALLE);
        expect((await g.prevenir(siege, jeton, mail())).id).toBe(parti.id);
        expect((await fiche())!.lienVisio).toBe(SALLE);
        // « Sans signature » l'emporte sur celle par défaut.
        const autre = await inviter();
        expect((await g.prevenir(siege, autre.jeton, mail())).signature).toBeNull();
        // L'écran n'a pas pu lire les signatures : celle par défaut.
        const { jeton: tiers } = await inviter();
        const { objet, texte } = mail();
        expect((await g.prevenir(siege, tiers, { objet, texte })).signature).toBe(defaut.id);
        await t.owner.pool.query('delete from prospection_signatures where id = any($1)', [
          [s.id, defaut.id],
        ]);
      });

      it('retient que l’accord pour enregistrer a été demandé, avec ou sans fiche client', async () => {
        const ACCORD = 'Avec votre accord, j’enregistrerai notre échange.';
        const accords = () =>
          tx((x) => x.select().from(rendezVous)).then((l) => l.map((r) => r.accordDemande));
        const { jeton } = await inviter();
        await g.prevenir(siege, jeton, mail());
        expect(await accords()).toEqual([false]);
        await g.annuler(siege, jeton);
        const { jeton: deux } = await inviter();
        await g.prevenir(siege, deux, mail({ texte: ACCORD }));
        expect(await accords()).toEqual([true]);
        await g.annuler(siege, deux);
        const inconnu = { adresse: 'zoe@inconnue.example', nom: null };
        const { jeton: trois } = await creer({ invites: [inconnu], lienVisio: SALLE });
        expect(await accords()).toEqual([]);
        await g.prevenir(siege, trois, mail({ texte: ACCORD }));
        expect(await accords()).toEqual([true]);
        await g.annuler(siege, trois);
        expect(await accords()).toEqual([]);
      });

      it('signature supprimée ou boîte débranchée : dit, le rendez-vous reste, et un second essai part', async () => {
        const { jeton } = await inviter();
        const inconnue = '00000000-0000-4000-9000-000000000001';
        await expect(g.prevenir(siege, jeton, mail({ signatureId: inconnue }))).rejects.toThrow(
          'Cette signature n’existe plus.',
        );
        expect(await tx((x) => x.$count(mailRedactions))).toBe(0);
        expect(await lignes()).toHaveLength(1);
        expect(g.questions(siege)).toHaveLength(1);
        expect((await g.prevenir(siege, jeton, mail())).etat).toBe('a_envoyer');
      });

      it('en réponse à un mail : dans la conversation, sans toucher à la réponse commencée', async () => {
        const source = await tx(async (x) => {
          const boite = (await boiteDe(x))!;
          const m = messageFictif('m1', { references: ['<m0@acme.example>'] });
          await recalculer(x, boite, await rangerMessages(x, boite, [m], new Date()));
          const [lu] = await x.select().from(mailMessages);
          return lu!;
        });
        const brouillon = await tx(async (x) => {
          const r = await creerRedaction(x, { mode: 'repondre', messageId: source.id });
          await modifierRedaction(x, r!.id, { corps: '<p>Le début de ma réponse</p>' });
          return r!;
        });
        const { jeton } = await inviter();
        const parti = await g.prevenir(siege, jeton, mail({ enReponseA: source.id }));
        expect(parti).toMatchObject({
          mode: 'repondre',
          conversation: source.conversationId,
          // Les invités du rendez-vous, pas l'expéditeur du mail.
          a: [{ adresse: LEA.adresse }],
          objet: 'Notre visio : point fictif',
          citation: '',
        });
        expect(parti.id).not.toBe(brouillon.id);
        const lus = await tx((x) => x.select().from(mailRedactions));
        expect(lus.find((r) => r.id === parti.id)).toMatchObject({
          enReponseA: '<m1@acme.example>',
          references: ['<m0@acme.example>', '<m1@acme.example>'],
        });
        expect(lus.find((r) => r.id === brouillon.id)).toMatchObject({
          corps: '<p>Le début de ma réponse</p>',
          etat: 'brouillon',
        });
        await t.owner.db.delete(mailMessages);
        // Le mail d'origine a disparu entre-temps : l'invitation part quand même, à part.
        const autre = await inviter();
        const seul = await g.prevenir(siege, autre.jeton, mail({ enReponseA: source.id }));
        expect(seul).toMatchObject({ mode: 'nouveau', conversation: null, etat: 'a_envoyer' });
      });

      it('annulé dans les dix secondes : ni mail, ni rendez-vous, ni fiche', async () => {
        const { jeton } = await inviter();
        await g.prevenir(siege, jeton, mail());
        await g.annuler(siege, jeton);
        expect(await tx((x) => x.$count(mailRedactions))).toBe(0);
        expect(await lignes()).toEqual([]);
        expect(await fiche()).toBeUndefined();
      });
    });

    it('déplacé deux fois avant de prévenir : le mail part de l’horaire que l’invité connaît', async () => {
      const { id } = await creer({ invites: [LEA] });
      // Jamais annoncé : il l'est à son dernier horaire, comme un nouveau.
      const r = await deplacer(id, a(2));
      expect((await g.prevenir(siege, r.jeton)).corps).toContain('Je vous confirme');
      await deplacer(id, a(24));
      const deux = await deplacer(id, a(48));
      const { corps } = await g.prevenir(siege, deux.jeton);
      const heure = (d: Date) =>
        d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'Europe/Paris' });
      const jours = [dans(2), dans(48)].map((d) => heure(d).replace(/^1 /, '1er '));
      expect(corps).toContain(jours[0]);
      expect(corps).toContain(jours[1]);
      // Revenu à l'horaire connu, ou supprimé avant d'avoir été annoncé : rien à dire.
      await deplacer(id, a(72));
      expect((await deplacer(id, a(48))).prevenir).toBeNull();
      const neuf = await creer({ invites: [LEA] });
      const s = await g.supprimer(siege, neuf.id, {
        version: await version(neuf.id),
        portee: 'tout',
      });
      expect(s.prevenir).toBeNull();
    });

    it('mail déjà parti : l’annulation est refusée, et l’explique', async () => {
      const { id, jeton: creation } = await creer({ invites: [LEA] });
      await g.sansPrevenir(siege, creation);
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

    it('« ne pas envoyer » retire le mail dont l’écran n’a pas eu la réponse, sauf s’il est parti', async () => {
      const { id, jeton } = await creer({ invites: [LEA] });
      await g.prevenir(siege, jeton);
      await g.sansPrevenir(siege, jeton);
      expect(await tx((x) => x.$count(mailRedactions))).toBe(0);
      expect(await lignes()).toHaveLength(1);

      const { jeton: autre } = await deplacer(id, a(48));
      await g.prevenir(siege, autre);
      await tx((x) => x.update(mailRedactions).set({ etat: 'envoye' }));
      await expect(g.sansPrevenir(siege, autre)).rejects.toThrow('déjà parti');
      // Retrouvé parmi les messages envoyés, il n'a plus de rédaction : il ne repart pas pour autant.
      await tx((x) => x.delete(mailRedactions));
      await expect(g.prevenir(siege, autre)).rejects.toThrow('déjà parti');
      await expect(g.annuler(siege, autre)).rejects.toThrow('déjà parti');
      expect((await lignes())[0]!.debut).toEqual(dans(48));
    });

    it('deux clics à la fois : un seul mail ; annuler en même temps : aucun', async () => {
      const { id } = await creer({ invites: [LEA] });
      const { jeton } = await deplacer(id, a(48));
      const [x, y] = await Promise.all([g.prevenir(siege, jeton), g.prevenir(siege, jeton)]);
      expect(x.id).toBe(y.id);
      expect(await tx((q) => q.$count(mailRedactions))).toBe(1);
      const autre = await deplacer(id, a(72));
      const [annule, mail] = await Promise.allSettled([
        g.annuler(siege, autre.jeton),
        g.prevenir(siege, autre.jeton),
      ]);
      expect([annule.status, mail.status]).toEqual(['fulfilled', 'rejected']);
      expect(await tx((q) => q.$count(mailRedactions))).toBe(1);
      expect((await lignes())[0]!.debut).toEqual(dans(48));
    });

    it('changé au téléphone depuis la question : le mail ne part pas avec l’ancien horaire', async () => {
      const { id } = await creer({ invites: [LEA] });
      const { jeton } = await deplacer(id, a(48));
      await tx((x) =>
        x
          .update(agendaEvenements)
          .set({ debut: dans(50), fin: dans(51) })
          .where(eq(agendaEvenements.id, id)),
      );
      await expect(g.prevenir(siege, jeton)).rejects.toThrow(/a encore changé/);
      expect(await tx((x) => x.$count(mailRedactions))).toBe(0);
      expect(g.questions(siege)).toEqual([]);
    });

    it('annulation refusée par l’agenda : le mail ne part pas, et c’est dit', async () => {
      const { id } = await creer({ invites: [LEA] });
      const { jeton } = await deplacer(id, a(48));
      await g.prevenir(siege, jeton);
      const [cle, o] = [...f.fichiers][0]!;
      f.fichiers.set(cle, { ...o, version: 'tel', ics: o.ics.replace('Point fictif', 'Autre') });
      await expect(g.annuler(siege, jeton)).rejects.toThrow(/mail à vos invités.*n’est pas parti/);
      expect(await tx((x) => x.$count(mailRedactions))).toBe(0);
    });

    it('les questions sans réponse se retrouvent, sauf celles qui ont eu la leur', async () => {
      const { id, jeton: creation } = await creer({ invites: [LEA] });
      expect(g.questions(siege)).toMatchObject([
        { jeton: creation, id, qui: ['Léa Dupont'], titre: 'V - Acme x Marc - Point fictif' },
      ]);
      const un = await deplacer(id, a(24));
      expect(g.questions(siege).map((q) => q.jeton)).toEqual([un.jeton]);
      await g.sansPrevenir(siege, un.jeton);
      expect(g.questions(siege)).toEqual([]);
      const deux = await deplacer(id, a(48));
      await g.prevenir(siege, deux.jeton);
      expect(g.questions(siege)).toEqual([]);
      const s = await g.supprimer(siege, id, { version: await version(id), portee: 'tout' });
      expect(g.questions(siege)).toMatchObject([{ jeton: s.jeton, id: null, supprime: true }]);
      const autre = await createInstance(t.owner.db, {
        slug: 'autre',
        nom: 'Autre',
        type: 'propre',
      });
      expect(g.questions(autre)).toEqual([]);
    });

    it('déplacé deux fois, annulé une fois : la première question revient, et s’annule aussi', async () => {
      const { id, jeton: creation } = await creer({ invites: [LEA] });
      await g.prevenir(siege, creation);
      const un = await deplacer(id, a(24));
      const deux = await deplacer(id, a(48));
      await g.annuler(siege, deux.jeton);
      expect((await lignes())[0]!.debut).toEqual(dans(24));
      expect(g.questions(siege).map((q) => q.jeton)).toEqual([un.jeton]);
      await g.annuler(siege, un.jeton);
      expect((await lignes())[0]!.debut).toEqual(DEBUT);
      expect(g.questions(siege)).toEqual([]);
    });
  });
});
