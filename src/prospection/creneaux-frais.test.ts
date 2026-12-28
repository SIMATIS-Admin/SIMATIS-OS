import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { configureConnexion, registerConnector } from '../connexions/service.js';
import { taches } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { creneauxCites, libelleCreneau } from '../mail/creneaux-cites.js';
import { propositions } from '../propositions/schema.js';
import { reglageParDefaut } from './campagnes.js';
import { entretenirMailsEnAttente, renouvelerCreneaux } from './creneaux-frais.js';
import { finaliserCampagne } from './finalisation.js';
import {
  prospectionBrouillons,
  prospectionCampagnes,
  type EtatBrouillon,
  type StatutCampagne,
} from './schema.js';
import { titreRelanceFroide } from './taches-froides.js';

const jour = 86_400_000;
const hier = libelleCreneau(new Date(Date.now() - jour));
const dansDixJours = libelleCreneau(new Date(Date.now() + 10 * jour));
const mail = (...creneaux: string[]) =>
  `<p>Bonjour Alice,</p><ul>${creneaux.map((c) => `<li>${c}</li>`).join('')}</ul><p>Bien à vous,</p>`;

describe('Créneaux des mails en attente', () => {
  let t: TestApp;
  let avecAgenda: Instance;
  let sansAgenda: Instance;
  let secretsDir: string;

  beforeAll(async () => {
    t = await setupTestApp();
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-creneaux-'));
    // Seul un espace de démonstration accepte l'agenda fictif, toujours libre.
    avecAgenda = await createInstance(t.owner.db, { slug: 'agenda', nom: 'A', type: 'prospect' });
    sansAgenda = await createInstance(t.owner.db, { slug: 'sans', nom: 'B', type: 'prospect' });
    await withInstance(t.app.db, avecAgenda.id, (tx) =>
      configureConnexion(tx, { kind: 'agenda', fournisseur: 'fake' }),
    );
  });
  afterAll(async () => {
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await t.owner.db.delete(prospectionCampagnes);
    await t.owner.db.delete(propositions);
    await t.owner.db.delete(taches);
  });

  const deps = () => ({
    db: t.app.db,
    pool: t.app.pool,
    lectureRole: t.lectureRole,
    realWrites: false,
    secretsDir,
  });
  const brouillon = async (
    corps: string,
    {
      instance = avecAgenda,
      statut = 'relecture',
      etat = 'pret',
      mode = 'froid',
      creneaux = true,
      ...reste
    }: {
      instance?: Instance;
      mode?: 'froid' | 'reponse';
      creneaux?: boolean;
      statut?: StatutCampagne;
      etat?: EtatBrouillon;
      note?: string;
      contactNom?: string;
    } = {},
  ) => {
    const [c] = await t.owner.db
      .insert(prospectionCampagnes)
      .values({
        instanceId: instance.id,
        mode,
        statut,
        reglage: { ...reglageParDefaut(), creneaux },
      })
      .returning();
    const [b] = await t.owner.db
      .insert(prospectionBrouillons)
      .values({
        instanceId: instance.id,
        campagneId: c!.id,
        contactNom: 'Alice Fictive',
        contactEmail: 'alice@exemple.test',
        objet: 'Suite',
        corps,
        etat,
        ...reste,
      })
      .returning();
    return b!.id;
  };
  const lire = async (id: string) =>
    (
      await t.owner.db.select().from(prospectionBrouillons).where(eq(prospectionBrouillons.id, id))
    )[0]!;
  const debuts = (corps: string | null) =>
    creneauxCites(corps ?? '', new Date()).map((c) => c.debut.getTime());

  it('remplace les créneaux passés d’un mail, sans toucher aux autres ni au reste', async () => {
    const id = await brouillon(mail(hier, dansDixJours), {
      note: `Ce mail propose un créneau passé : ${hier}.`,
    });
    expect(await renouvelerCreneaux(deps(), avecAgenda)).toBe(1);
    const apres = await lire(id);
    expect(debuts(apres.corps)).toHaveLength(2);
    expect(debuts(apres.corps).every((d) => d > Date.now())).toBe(true);
    expect(apres.corps).toContain(`<li>${dansDixJours}</li>`);
    expect(apres.corps).toMatch(/^<p>Bonjour Alice,<\/p><ul>.*<\/ul><p>Bien à vous,<\/p>$/);
    // Le refus d'envoi ne vaut plus.
    expect(apres.note).toBeNull();
    expect(apres.etat).toBe('pret');
  });

  it('garde la note de Claude et laisse les mails dont les créneaux sont à venir', async () => {
    const note = 'Fonction à vérifier.';
    const perime = await brouillon(mail(hier), { etat: 'a_verifier', note });
    const aJour = await brouillon(mail(dansDixJours));
    expect(await renouvelerCreneaux(deps(), avecAgenda)).toBe(1);
    expect(await lire(perime)).toMatchObject({ etat: 'a_verifier', note });
    expect((await lire(aJour)).corps).toBe(mail(dansDixJours));
  });

  it('ne touche ni un mail écarté, ni un mail parti, ni une campagne en cours de rédaction', async () => {
    const ids = [
      await brouillon(mail(hier), { etat: 'ecarte' }),
      await brouillon(mail(hier), { etat: 'cree', statut: 'terminee' }),
      await brouillon(mail(hier), { statut: 'redaction' }),
    ];
    expect(await renouvelerCreneaux(deps(), avecAgenda)).toBe(0);
    for (const id of ids) expect((await lire(id)).corps).toBe(mail(hier));
  });

  it('ne change jamais la date d’une réponse, ni d’un mail sans créneaux demandés', async () => {
    const ids = [
      await brouillon(mail(hier), { mode: 'reponse' }),
      await brouillon(mail(hier), { creneaux: false }),
    ];
    await t.owner.db.insert(propositions).values({
      instanceId: avecAgenda.id,
      type: 'email.brouillon',
      contenu: { to: 'alice@exemple.test', objet: 'Re', corps: mail(hier), tacheId: null },
      auteur: 'agent:routine',
      niveau: 'L1',
    });
    expect(await renouvelerCreneaux(deps(), avecAgenda)).toBe(0);
    for (const id of ids) expect((await lire(id)).corps).toBe(mail(hier));
  });

  it('laisse tranquille une campagne en cours d’envoi : aucun mail ne part deux fois', async () => {
    const reel = await createInstance(t.owner.db, {
      slug: 'envoi',
      nom: 'C',
      type: 'mandat',
      config: { ecrituresReelles: true },
    });
    const partis: unknown[] = [];
    let commence = () => {};
    let liberer = () => {};
    const enEnvoi = new Promise<void>((r) => (commence = r));
    const attente = new Promise<void>((r) => (liberer = r));
    registerConnector({
      fournisseur: 'boite-lente',
      sync: () => Promise.resolve({ lus: 0, crees: 0, maj: 0, erreurs: [] }),
      write: async (_ctx, op) => {
        partis.push(op.data.to);
        commence();
        await attente;
        return { simulation: false, id: 'm1' };
      },
    });
    await withInstance(t.app.db, reel.id, async (tx) => {
      await configureConnexion(tx, { kind: 'messagerie', fournisseur: 'boite-lente' });
      await configureConnexion(tx, { kind: 'agenda', fournisseur: 'fake' });
    });
    const premier = await brouillon(mail(hier), { instance: reel, contactNom: 'Zoé' });
    const { campagneId } = await lire(premier);
    const autres = [
      ['Bruno', '<p>Bonjour,</p>'],
      ['Alice', mail(hier)],
    ] as const;
    await t.owner.db.insert(prospectionBrouillons).values(
      autres.map(([contactNom, corps]) => ({
        instanceId: reel.id,
        campagneId,
        contactNom,
        contactEmail: `${contactNom.toLowerCase()}@exemple.test`,
        objet: 'Suite',
        corps,
        etat: 'pret' as const,
      })),
    );
    await t.owner.db
      .update(prospectionCampagnes)
      .set({ mode: 'relance' })
      .where(eq(prospectionCampagnes.id, campagneId));
    const reglages = { secretsDir, realWrites: true };
    const envoi = finaliserCampagne(t.app.db, reel, campagneId, reglages, { envoi: true });
    await enEnvoi;
    // L'agenda fictif n'est admis que dans un espace de démonstration.
    expect(await renouvelerCreneaux(deps(), { ...reel, type: 'prospect' })).toBe(0);
    liberer();
    expect(await envoi).toMatchObject({ brouillons: 1, echecs: 2, restants: 2 });
    expect(partis).toEqual(['bruno@exemple.test']);
    // Une fois l'envoi fini, le passage suivant reprend la main.
    expect(await renouvelerCreneaux(deps(), { ...reel, type: 'prospect' })).toBe(2);
  });

  it('renouvelle aussi les mails préparés par la routine, pas ceux déjà décidés', async () => {
    const proposition = async (statut: 'proposee' | 'ecartee', liens: object) => {
      const [p] = await t.owner.db
        .insert(propositions)
        .values({
          instanceId: avecAgenda.id,
          type: 'email.brouillon',
          contenu: {
            to: 'alice@exemple.test',
            objet: 'Suite',
            corps: mail(hier),
            ...liens,
          },
          auteur: 'agent:routine',
          statut,
          niveau: 'L1',
        })
        .returning();
      return p!.id;
    };
    const seule = { tacheId: crypto.randomUUID() };
    const attend = await proposition('proposee', seule);
    const duLot = await proposition('proposee', { tacheIds: [crypto.randomUUID()] });
    const ecartee = await proposition('ecartee', seule);
    expect(await renouvelerCreneaux(deps(), avecAgenda)).toBe(2);
    const contenu = async (id: string) =>
      (await t.owner.db.select().from(propositions).where(eq(propositions.id, id)))[0]?.contenu as {
        to: string;
        objet: string;
        corps: string;
      };
    const apres = await contenu(attend);
    expect(apres).toMatchObject({ to: 'alice@exemple.test', objet: 'Suite' });
    for (const { corps } of [apres, await contenu(duLot)])
      expect(debuts(corps).every((d) => d > Date.now())).toBe(true);
    expect((await contenu(ecartee)).corps).toBe(mail(hier));
  });

  it('sans agenda, le mail garde ses créneaux : le refus d’envoi le protège', async () => {
    const id = await brouillon(mail(hier), { instance: sansAgenda });
    expect(await renouvelerCreneaux(deps(), sansAgenda)).toBe(0);
    expect((await lire(id)).corps).toBe(mail(hier));
  });

  it('le passage régulier relie aussi les tâches, et un espace en échec n’arrête pas les autres', async () => {
    const id = await brouillon(mail(hier), { contactNom: 'Bruno Fictif' });
    const [tache] = await t.owner.db
      .insert(taches)
      .values({
        instanceId: avecAgenda.id,
        titre: titreRelanceFroide(2, 'Bruno Fictif'),
        canal: 'email',
      })
      .returning();
    const erreurs: string[] = [];
    await entretenirMailsEnAttente(
      deps(),
      [{ ...avecAgenda, id: 'pas-un-identifiant', slug: 'casse' }, avecAgenda],
      (_e, slug) => erreurs.push(slug),
    );
    expect(erreurs).toEqual(['casse']);
    const apres = await lire(id);
    expect(apres.tacheId).toBe(tache!.id);
    expect(debuts(apres.corps).every((d) => d > Date.now())).toBe(true);
  });
});
