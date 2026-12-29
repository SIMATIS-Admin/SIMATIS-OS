import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { fauxAgendaGoogle, oublierReleves } from '../../test/google-agenda.js';
import { connexions } from '../connexions/schema.js';
import { configureConnexion } from '../connexions/service.js';
import { contacts, rendezVous, taches } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import {
  planActeurs,
  planActions,
  planChantiers,
  planIndicateurs,
  planJalons,
  planReleves,
  planResponsabilites,
  plansAction,
} from '../plan-action/schema.js';
import { writeGoogleAppSecret } from '../secrets.js';
import type { CockpitClient } from './client.js';
import { registerCockpitRoutes } from './routes.js';

// Mardi 12 janvier 2027, 10 h à Paris. Données fictives.
const JOUR = '2027-01-12';
const MIDI = new Date('2027-01-12T11:00:00Z');
const evt = (id: string, summary: string, jour: string, h: string, invite?: string) => ({
  id,
  summary,
  start: { dateTime: `${jour}T${h}:00:00+01:00` },
  end: { dateTime: `${jour}T${h}:45:00+01:00` },
  ...(invite ? { attendees: [{ email: invite }] } : {}),
});

describe('Cockpit d’un client', () => {
  let t: TestApp;
  let app: FastifyInstance;
  let secretsDir: string;
  let propre: Instance;
  let mandat: Instance;
  let autre: Instance;
  let demo: Instance;
  let evenements: unknown[] = [];
  let panne = false;

  const appel = async <T>(method: 'GET' | 'POST', url: string, payload?: object, slug = 'cl-a') => {
    const r = await app.inject({
      method,
      url: `/api/i/${slug}/cockpit/client${url}`,
      ...(payload ? { payload } : {}),
    });
    return { status: r.statusCode, body: r.json<T>() };
  };
  const lire = async (slug = 'cl-a') =>
    (await appel<CockpitClient>('GET', '', undefined, slug)).body;
  const creer = async (
    instance: Instance,
    titre: string,
    v: Partial<typeof taches.$inferInsert> = {},
  ) => {
    const [l] = await withInstance(t.owner.db, instance.id, (tx) =>
      tx
        .insert(taches)
        .values({
          instanceId: instance.id,
          source: 'os',
          sourceId: titre,
          titre,
          canal: 'tache',
          type: 'tache',
          echeance: MIDI,
          ...v,
        })
        .returning({ id: taches.id }),
    );
    return l!.id;
  };
  const tache = async (id: string) => {
    const [l] = await withInstance(t.owner.db, mandat.id, (tx) =>
      tx.select().from(taches).where(eq(taches.id, id)),
    );
    return l!;
  };

  type Action = Partial<typeof planActions.$inferInsert> & {
    qui?: string;
    role?: 'R' | 'A';
    sous?: string;
    // Période de la responsabilité.
    du?: string;
    au?: string;
    // Les personnes suivantes, chacune avec sa période.
    puis?: { qui: string; du?: string; au?: string }[];
  };
  // Un plan formel avec ses actions ; `qui` nomme un des acteurs ci-dessous.
  const plan = async (
    statut: 'brouillon' | 'valide' | 'actif',
    actions: Record<string, Action>,
  ): Promise<string> =>
    withInstance(t.owner.db, mandat.id, async (tx) => {
      const ici = { instanceId: mandat.id };
      const [p] = await tx
        .insert(plansAction)
        .values({ ...ici, nature: 'formel', titre: 'Plan fictif', statut })
        .returning();
      const planId = p!.id;
      const [lea] = await tx
        .insert(contacts)
        .values({ ...ici, nom: 'Fontaine', prenom: 'Léa' })
        .returning();
      const acteurs = await tx
        .insert(planActeurs)
        .values([
          { ...ici, planId, camp: 'simatis', libelle: 'Marc' },
          { ...ici, planId, camp: 'client', libelle: 'Léa Fontaine', contactId: lea!.id },
          { ...ici, planId, camp: 'client', libelle: 'Direction commerciale' },
          { ...ici, planId, camp: 'tiers', libelle: 'Cabinet fictif' },
        ])
        .returning();
      const [c] = await tx
        .insert(planChantiers)
        .values({ ...ici, planId, numero: 1, titre: 'Chantier' })
        .returning();
      const ids = new Map<string, string>();
      for (const [ref, { qui, role = 'R', sous, du, au, puis = [], ...a }] of Object.entries(
        actions,
      )) {
        const [l] = await tx
          .insert(planActions)
          .values({
            ...ici,
            planId,
            chantierId: c!.id,
            ref,
            titre: `Action ${ref}`,
            notePrivee: 'À ne jamais montrer',
            ...(sous ? { parentId: ids.get(sous) } : {}),
            ...a,
          })
          .returning();
        ids.set(ref, l!.id);
        for (const r of qui ? [{ qui, du, au }, ...puis] : [])
          await tx.insert(planResponsabilites).values({
            ...ici,
            actionId: l!.id,
            acteurId: acteurs.find((x) => x.libelle === r.qui)!.id,
            role,
            du: r.du,
            au: r.au,
          });
      }
      return planId;
    });

  beforeAll(async () => {
    t = await setupTestApp();
    const creerInstance = (
      slug: string,
      nom: string,
      type: 'propre' | 'mandat' | 'prospect',
      config = {},
    ) => createInstance(t.owner.db, { slug, nom, type, config });
    propre = await creerInstance('cl-propre', 'Activité fictive', 'propre');
    mandat = await creerInstance('cl-a', 'Mandat Alpha', 'mandat', {
      modules: ['plan-action'],
      agenda: { nom: 'Alpha' },
    });
    autre = await creerInstance('cl-b', 'Mandat Bêta', 'mandat');
    demo = await creerInstance('cl-demo', 'Démo fictive', 'prospect');
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-client-'));
    await writeGoogleAppSecret(secretsDir, 'GOCSPX-fictif');
    await writeFile(path.join(secretsDir, 'cl-propre.google.json'), '{"refresh_token":"r"}');
    await withInstance(t.owner.db, propre.id, (tx) =>
      configureConnexion(tx, { kind: 'agenda', fournisseur: 'google-agenda', reglages: {} }),
    );
    app = Fastify();
    registerCockpitRoutes(app, {
      db: t.app.db,
      connexionDeps: { secretsDir, realWrites: false },
      googleFetch: (url) =>
        panne && !url.includes('oauth2')
          ? Promise.resolve(new Response('{}', { status: 500 }))
          : fauxAgendaGoogle(() => evenements)(url),
      maintenant: () => new Date('2027-01-12T09:00:00Z'),
    });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    evenements = [];
    panne = false;
    await oublierReleves(t.owner.db);
    for (const i of [propre, mandat, autre, demo])
      await withInstance(t.owner.db, i.id, async (tx) => {
        await tx.delete(plansAction).where(eq(plansAction.instanceId, i.id));
        await tx.delete(taches).where(eq(taches.instanceId, i.id));
        await tx.delete(rendezVous).where(eq(rendezVous.instanceId, i.id));
        await tx.delete(contacts).where(eq(contacts.instanceId, i.id));
      });
  });

  it('ne montre que le travail de ce client', async () => {
    await creer(mandat, 'Préparer le comité');
    await creer(mandat, 'La semaine prochaine', { echeance: new Date('2027-01-19T11:00:00Z') });
    await creer(autre, 'Chez un autre client');
    await creer(propre, 'Mon activité');
    const lu = await lire();
    expect(lu.selection.candidats.map((c) => c.titre)).toEqual(['Préparer le comité']);
    expect(lu.selection.candidats[0]?.espace).toBe('cl-a');
    expect(lu).toMatchObject({
      agenda: 'ok',
      plan: null,
      rdv: [],
      dates: [],
      selection: { enCours: null, reporterAu: '2027-01-13' },
      attente: { inbox: { n: 0 }, mails: { n: 0, noms: [] }, campagnes: [] },
    });
  });

  it('reconnaît ses rendez-vous dans l’agenda : par le nom, un invité, ou créés chez lui', async () => {
    await withInstance(t.owner.db, mandat.id, async (tx) => {
      await tx.insert(contacts).values({
        instanceId: mandat.id,
        nom: 'Fictive',
        prenom: 'Ana',
        email: 'ana@exemple.test',
      });
      await tx.insert(rendezVous).values({
        instanceId: mandat.id,
        eventId: 'os:1',
        titre: 'Visite de l’atelier',
        debut: new Date('2027-01-12T15:00:00Z'),
        fin: new Date('2027-01-12T16:00:00Z'),
        statut: 'commercial',
      });
    });
    evenements = [
      evt('e1', 'V - Alpha x Marc - Comité commercial', JOUR, '14'),
      evt('e2', 'Point sur les relances', JOUR, '11', 'Ana@exemple.test'),
      evt('e3', 'V - Alphabet x Marc - Autre société', JOUR, '12'),
      evt('e4', 'P - Alpha x Marc', JOUR, '08'),
      evt('e5', 'V - Alpha x Marc - Restitution', '2027-01-26', '09'),
    ];
    const lu = await lire();
    expect(lu.rdv.map((r) => [r.titre, r.lien])).toEqual([
      ['Point sur les relances', '#/cl-propre/fiche/rdv/e2'],
      ['V - Alpha x Marc - Comité commercial', '#/cl-propre/fiche/rdv/e1'],
      ['Visite de l’atelier', '#/cl-a/fiche/rdv/os%3A1'],
    ]);
    expect(lu.dates.map((d) => [d.genre, d.titre])).toEqual([
      ['rdv', 'Point sur les relances'],
      ['rdv', 'V - Alpha x Marc - Comité commercial'],
      ['rdv', 'Visite de l’atelier'],
      ['rdv', 'V - Alpha x Marc - Restitution'],
    ]);
    // Une démonstration ne voit pas l'agenda du pilote.
    expect(await lire('cl-demo')).toMatchObject({ rdv: [], agenda: 'non_configure' });
  });

  it('ne prend pas le rendez-vous d’un autre client : ni un nom plus long, ni un invité commun', async () => {
    await withInstance(t.owner.db, mandat.id, (tx) =>
      tx.insert(contacts).values({
        instanceId: mandat.id,
        nom: 'Partenaire commun',
        email: 'partenaire@exemple.test',
      }),
    );
    evenements = [
      evt('n1', 'V - Alpha Conseil x Marc - Audit', JOUR, '11'),
      evt('n2', 'V - Mandat Bêta x Marc - Comité', JOUR, '12', 'partenaire@exemple.test'),
      evt('n3', 'Mandat Bêta : point mensuel', JOUR, '13', 'partenaire@exemple.test'),
      evt('n4', 'V - Partenaire commun x Marc - Point', JOUR, '14', 'partenaire@exemple.test'),
      evt('n5', 'Visite chez Alpha', JOUR, '15'),
    ];
    expect((await lire()).rdv.map((r) => r.titre)).toEqual([
      'V - Partenaire commun x Marc - Point',
      'Visite chez Alpha',
    ]);
  });

  it('un rendez-vous dont la fiche ne s’ouvrirait pas se lit sans lien', async () => {
    const long = (id: string, summary: string, jour: string) => ({
      ...evt(id, summary, jour, '09'),
      end: { dateTime: `${jour}T12:30:00+01:00` },
    });
    await withInstance(t.owner.db, propre.id, (tx) =>
      tx.insert(rendezVous).values({ instanceId: propre.id, eventId: 'f3', titre: 'Déjà connu' }),
    );
    evenements = [
      long('f1', 'V - Alpha x Marc - Atelier', '2027-01-13'),
      evt('f2', 'V - Alpha x Marc - Point', '2027-01-26', '09'),
      long('f3', 'V - Alpha x Marc - Séminaire', '2027-01-27'),
      evt('f4', 'V - Alpha x Marc - Restitution', '2027-02-04', '09'),
    ];
    expect((await lire()).dates.map((d) => d.lien)).toEqual([
      null,
      '#/cl-propre/fiche/rdv/f2',
      '#/cl-propre/fiche/rdv/f3',
      null,
    ]);
  });

  it('voit le rendez-vous créé dans Mon activité que Google n’a pas reçu', async () => {
    await withInstance(t.owner.db, propre.id, (tx) =>
      tx.insert(rendezVous).values({
        instanceId: propre.id,
        eventId: 'os:9',
        titre: 'V - Alpha x Marc - Cadrage',
        debut: new Date('2027-01-12T15:00:00Z'),
        fin: new Date('2027-01-12T16:00:00Z'),
        statut: 'commercial',
      }),
    );
    expect((await lire()).rdv).toMatchObject([{ lien: '#/cl-propre/fiche/rdv/os%3A9' }]);
  });

  it('l’agenda du client pas encore relié n’est pas une panne', async () => {
    await withInstance(t.owner.db, mandat.id, (tx) =>
      configureConnexion(tx, {
        kind: 'agenda',
        fournisseur: 'google-agenda',
        etat: 'non_configuree',
      }),
    );
    expect((await lire()).agenda).toBe('ok');
    await withInstance(t.owner.db, mandat.id, (tx) =>
      tx.delete(connexions).where(eq(connexions.instanceId, mandat.id)),
    );
  });

  it('résume le plan : retards d’abord, puis le mois à venir, avec qui tient l’action', async () => {
    const id = await plan('actif', {
      '1.1': { statut: 'faite', fin: '2026-12-01' },
      '1.2': { statut: 'abandonnee', fin: '2026-12-01' },
      '1.3': { fin: '2027-01-15', debut: '2027-01-04', qui: 'Marc' },
      '1.4': { fin: '2026-12-31', qui: 'Léa Fontaine' },
      '1.5': { fin: '2027-01-08', statut: 'bloquee', qui: 'Direction commerciale' },
      '1.6': { fin: '2027-06-30', debut: '2027-06-01' },
      '1.7': { fin: '2027-02-10' },
      '1.8': { fin: '2027-01-20', role: 'A', qui: 'Cabinet fictif' },
      '1.9': { continue: true, debut: '2027-01-01', fin: '2027-01-18' },
      '2': { fin: '2027-01-09' },
      '2.1': { sous: '2', fin: '2027-01-29', statut: 'en_cours', qui: 'Léa Fontaine' },
    });
    const { plan: p } = await lire();
    expect(p).toMatchObject({ id, faites: 1, total: 10, retards: 2 });
    expect(p!.actions.map((a) => [a.ref, a.retard, a.qui])).toEqual([
      ['1.4', 12, { nom: 'Léa Fontaine', prenom: 'Léa', camp: 'client' }],
      ['1.5', 4, { nom: 'Direction commerciale', prenom: null, camp: 'client' }],
      ['1.3', 0, { nom: 'Marc', prenom: null, camp: 'pilote' }],
      ['1.8', 0, { nom: 'Cabinet fictif', prenom: null, camp: 'autre' }],
      ['2.1', 0, { nom: 'Léa Fontaine', prenom: 'Léa', camp: 'client' }],
    ]);
    expect(p!.actions[1]?.bloquee).toBe(true);
    expect(JSON.stringify(p)).not.toContain('À ne jamais montrer');
  });

  it('garde le responsable d’une période passée, et suit une action dont les sous-actions sont finies', async () => {
    await plan('actif', {
      '1.1': { fin: '2026-12-31', qui: 'Léa Fontaine', du: '2026-12-01', au: '2026-12-31' },
      '1.2': { fin: '2027-01-29', qui: 'Marc', du: '2027-01-20' },
      '1.3': {
        fin: '2027-01-30',
        qui: 'Léa Fontaine',
        au: '2026-12-15',
        puis: [
          { qui: 'Marc', du: '2026-12-16', au: '2026-12-31' },
          { qui: 'Cabinet fictif', du: '2027-01-20' },
        ],
      },
      '3': { fin: '2027-01-08', statut: 'en_cours' },
      '3.1': { sous: '3', fin: '2027-01-05', statut: 'faite' },
      '3.2': { sous: '3', fin: '2027-01-05', statut: 'abandonnee' },
    });
    const { plan: p } = await lire();
    expect(p!.actions.map((a) => [a.ref, a.qui?.nom ?? null])).toEqual([
      ['1.1', 'Léa Fontaine'],
      ['3', null],
      ['1.2', 'Marc'],
      ['1.3', 'Marc'],
    ]);
    expect(p!.retards).toBe(2);
  });

  it('de deux plans en cours, montre toujours le même : l’actif, puis le plus récent', async () => {
    const actif = await plan('actif', { '1.1': { fin: '2027-01-15' } });
    const valide = await plan('valide', { '1.1': { fin: '2027-01-15' } });
    const toucher = (id: string) =>
      withInstance(t.owner.db, mandat.id, (tx) =>
        tx
          .update(plansAction)
          .set({ updatedAt: new Date('2027-01-12T08:59:00Z') })
          .where(eq(plansAction.id, id)),
      );
    await toucher(valide);
    expect((await lire()).plan?.id).toBe(actif);
    const recent = await plan('actif', { '1.1': { fin: '2027-01-15' } });
    await toucher(actif);
    expect((await lire()).plan?.id).toBe(recent);
  });

  it('montre jusqu’à trois indicateurs mesurés et les prochains jalons', async () => {
    const planId = await plan('valide', { '1.1': { fin: '2027-01-15' } });
    await withInstance(t.owner.db, mandat.id, async (tx) => {
      const ici = { instanceId: mandat.id, planId };
      const inds = await tx
        .insert(planIndicateurs)
        .values(
          ['Sans relevé', 'Rendez-vous', 'Offres', 'Signatures', 'Quatrième'].map((libelle, n) => ({
            ...ici,
            libelle,
            mesure: 'manuelle' as const,
            cible: libelle === 'Offres' ? null : 12,
            valeurDepart: 4,
            debut: '2026-10-01',
            createdAt: new Date(Date.UTC(2026, 9, 1, n)),
          })),
        )
        .returning();
      await tx.insert(planReleves).values(
        inds.slice(1).map((i) => ({
          instanceId: mandat.id,
          indicateurId: i.id,
          periode: '2026-12-01',
          valeur: 8,
          origine: 'manuel' as const,
        })),
      );
      await tx.insert(planJalons).values([
        { ...ici, date: '2027-01-10', libelle: 'Passé' },
        { ...ici, date: '2027-01-20', libelle: 'Lancement' },
        { ...ici, date: '2027-01-15', libelle: 'Atteint', atteintLe: '2027-01-10' },
      ]);
    });
    evenements = [evt('e5', 'V - Alpha x Marc - Restitution', '2027-01-26', '09')];
    const lu = await lire();
    expect(lu.plan!.indicateurs).toEqual([
      expect.objectContaining({ libelle: 'Rendez-vous', valeur: 8, cible: 12, progression: 50 }),
      expect.objectContaining({ libelle: 'Offres', valeur: 8, cible: null, progression: null }),
      expect.objectContaining({ libelle: 'Signatures' }),
    ]);
    expect(lu.dates.map((d) => [d.genre, d.titre, d.date.slice(0, 10)])).toEqual([
      ['jalon', 'Lancement', '2027-01-20'],
      ['rdv', 'V - Alpha x Marc - Restitution', '2027-01-26'],
    ]);
  });

  it('un brouillon de plan ne se montre pas ; un agenda en panne se dit', async () => {
    await plan('brouillon', { '1.1': { fin: '2026-12-15' } });
    panne = true;
    expect(await lire()).toMatchObject({ plan: null, agenda: 'erreur', rdv: [] });
  });

  it('reporte, change une durée et annule chez ce client seulement', async () => {
    const fixe = await creer(mandat, 'Appel à 15 h', {
      echeance: new Date('2027-01-12T14:00:00Z'),
      avecHeure: true,
    });
    const ailleurs = await creer(autre, 'Chez un autre client');
    expect((await appel('POST', '/reporter', { au: '2027-01-13', taches: [fixe] })).status).toBe(
      200,
    );
    expect(await tache(fixe)).toMatchObject({
      echeance: new Date('2027-01-13T14:00:00Z'),
      echeanceChoisie: true,
    });
    const avant = [
      { slug: 'cl-a', id: fixe, echeance: '2027-01-12T14:00:00.000Z', choisie: false },
    ];
    expect((await appel('POST', '/reporter/annuler', { taches: avant })).status).toBe(200);
    expect(await tache(fixe)).toMatchObject({
      echeance: new Date('2027-01-12T14:00:00Z'),
      echeanceChoisie: false,
    });
    expect((await appel('POST', '/duree', { id: fixe, minutes: 45 })).status).toBe(200);
    expect((await tache(fixe)).dureeMinutes).toBe(45);

    expect(
      (await appel('POST', '/reporter', { au: '2027-01-13', taches: [ailleurs] })).status,
    ).toBe(400);
    expect((await appel('POST', '/duree', { id: ailleurs, minutes: 45 })).status).toBe(400);
  });

  it('Mon activité garde son propre cockpit', async () => {
    expect((await appel('GET', '', undefined, 'cl-propre')).status).toBe(404);
    expect((await appel('GET', '', undefined, 'inconnu')).status).toBe(404);
  });
});
