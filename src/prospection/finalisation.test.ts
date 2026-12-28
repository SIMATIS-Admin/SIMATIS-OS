import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { insererFiche } from '../../test/fiche-base.js';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { configureConnexion, registerConnector } from '../connexions/service.js';
import { contacts, entreprises, taches } from '../crm/schema.js';
import { withInstance } from '../db/context.js';
import { createInstance } from '../instances/service.js';
import type { Instance } from '../instances/schema.js';
import { libelleCreneau } from '../mail/creneaux-cites.js';
import {
  CampagneInvalide,
  creerCampagneRelance,
  lireCampagne,
  reglageParDefaut,
} from './campagnes.js';
import { finaliserCampagne, modifierBrouillon, raisonSuivi, suiviDates } from './finalisation.js';
import { creerCampagneFroid } from './froid.js';
import { demanderReformulation, demarrerCampagne, deposerBrouillons } from './redaction.js';
import {
  prospectionBrouillons,
  prospectionCampagnes,
  prospectionOccurrences,
  prospectionSuiviFroid,
  type ReglageCampagne,
} from './schema.js';
import { statsProspection } from './stats.js';
import { ajouterSignature } from './signatures.js';

const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(40, 3)]);
const ecrits: { op: string; data: Record<string, unknown> }[] = [];

registerConnector({
  fournisseur: 'boite-test',
  sync: () => Promise.resolve({ lus: 0, crees: 0, maj: 0, erreurs: [] }),
  write: (ctx, op) => {
    if (!ctx.reel) return Promise.resolve({ simulation: true });
    ecrits.push(op);
    return Promise.resolve({ simulation: false, id: `draft-${ecrits.length}` });
  },
});

describe('raisonSuivi', () => {
  const base = {
    aujourdhui: '2026-11-02',
    jour: '2026-11-16',
    type: 'delai' as const,
    reponse: false,
    froid: false,
    touche: 1,
    touchesMax: 4,
  };
  it('dit le délai et la cause', () => {
    expect(raisonSuivi(base)).toBe(
      'Pourquoi : revue dans 14 jours, délai habituel de relance, sans réponse à ce jour.',
    );
    expect(raisonSuivi({ ...base, froid: true })).toContain(
      'touche 2 sur 4 de la séquence à froid',
    );
    expect(raisonSuivi({ ...base, type: 'citee', jour: '2026-11-03' })).toBe(
      'Pourquoi : revue dans 1 jour, date citée dans le mail envoyé.',
    );
    expect(raisonSuivi({ ...base, reponse: true })).toBe(
      'Pourquoi : le contact a répondu, suite à donner.',
    );
  });
});

describe('suiviDates', () => {
  it('étale n échéances sur les jours ouvrés de la plage', () => {
    const d = suiviDates(6, [14, 28], '2026-11-02');
    expect(d).toHaveLength(6);
    expect(new Set(d).size).toBeGreaterThanOrEqual(4);
    for (const j of d) {
      const w = new Date(`${j}T12:00:00Z`).getUTCDay();
      expect(w).toBeGreaterThanOrEqual(1);
      expect(w).toBeLessThanOrEqual(5);
      expect(j >= '2026-11-16' && j <= '2026-11-30').toBe(true);
    }
    expect([...d].sort()).toEqual(d);
  });
});

describe('Relecture et finalisation d’une campagne', () => {
  let t: TestApp;
  let instance: Instance;
  let secretsDir: string;

  beforeAll(async () => {
    t = await setupTestApp();
    instance = await createInstance(t.owner.db, {
      slug: 'final-a',
      nom: 'A',
      type: 'mandat',
      config: { ecrituresReelles: true },
    });
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-final-'));
    await withInstance(t.app.db, instance.id, (tx) =>
      configureConnexion(tx, { kind: 'messagerie', fournisseur: 'boite-test' }),
    );
  });
  afterAll(async () => {
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });

  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, instance.id, fn);
  const deps = (realWrites = true) => ({ secretsDir, realWrites });

  // Campagne en relecture : un brouillon prêt par nom, déposé comme Claude le ferait.
  async function enRelecture(noms: string[], reglage: ReglageCampagne = reglageParDefaut()) {
    const tacheIds: string[] = [];
    for (const nom of noms) {
      const [e] = await t.owner.db
        .insert(entreprises)
        .values({ instanceId: instance.id, nom: `Société ${nom}` })
        .returning({ id: entreprises.id });
      const [c] = await t.owner.db
        .insert(contacts)
        .values({
          instanceId: instance.id,
          nom,
          entrepriseId: e!.id,
          email: `${nom.toLowerCase()}@exemple.test`,
        })
        .returning({ id: contacts.id });
      const [tc] = await t.owner.db
        .insert(taches)
        .values({
          instanceId: instance.id,
          titre: `Relancer ${nom}`,
          canal: 'email',
          contactId: c!.id,
          echeance: new Date(),
        })
        .returning({ id: taches.id });
      tacheIds.push(tc!.id);
    }
    const { campagneId } = await dans(async (tx) => {
      const r = await creerCampagneRelance(tx, { tacheIds, reglage });
      await demarrerCampagne(tx, r.campagneId);
      return r;
    });
    const c = await dans((tx) => lireCampagne(tx, campagneId));
    await dans((tx) =>
      deposerBrouillons(
        tx,
        campagneId,
        c.brouillons.map((b) => ({
          id: b.id,
          objet: `Re: ${b.contactNom}`,
          corps: `<p>Bonjour ${b.contactNom},</p><p>Bien à vous,</p>`,
          threadId: `fil-${b.contactNom}`,
        })),
      ),
    );
    return {
      campagneId,
      tacheIds,
      brouillons: (await dans((tx) => lireCampagne(tx, campagneId))).brouillons,
    };
  }

  it('pendant la reformulation d’un mail, les autres restent modifiables et la création est bloquée', async () => {
    const { campagneId, brouillons } = await enRelecture(['Ariane', 'Bastien']);
    const [reformule, autre] = brouillons;
    await dans((tx) => demanderReformulation(tx, campagneId, reformule!.id, 'Plus court'));
    expect(
      (await dans((tx) => modifierBrouillon(tx, autre!.id, { objet: 'Autre objet' }))).objet,
    ).toBe('Autre objet');
    await expect(
      dans((tx) => modifierBrouillon(tx, reformule!.id, { objet: 'Trop tôt' })),
    ).rejects.toThrow(/reformuler/i);
    await expect(
      finaliserCampagne(t.app.db, instance, campagneId, deps(), { envoi: false }),
    ).rejects.toBeInstanceOf(CampagneInvalide);
  });

  it('modifie le texte (nettoyé), écarte, et règle le suivi', async () => {
    const { brouillons } = await enRelecture(['Alice']);
    const b = brouillons[0]!;
    const m = await dans((tx) =>
      modifierBrouillon(tx, b.id, {
        corps: '<p>Salut</p><script>x</script>',
        objet: 'Nouvel objet',
      }),
    );
    expect(m.corps).not.toContain('script');
    expect(m.objet).toBe('Nouvel objet');
    expect((await dans((tx) => modifierBrouillon(tx, b.id, { etat: 'ecarte' }))).etat).toBe(
      'ecarte',
    );
    expect(
      (await dans((tx) => modifierBrouillon(tx, b.id, { etat: 'pret', suiviType: 'clos' })))
        .suiviType,
    ).toBe('clos');
    await expect(
      dans((tx) => modifierBrouillon(tx, b.id, { suiviType: 'citee' })),
    ).rejects.toBeInstanceOf(CampagneInvalide);
    await expect(
      dans((tx) => modifierBrouillon(tx, b.id, { suiviType: 'citee', suiviDate: '2020-01-01' })),
    ).rejects.toBeInstanceOf(CampagneInvalide);
    const citee = await dans((tx) =>
      modifierBrouillon(tx, b.id, { suiviType: 'citee', suiviDate: '2099-01-15' }),
    );
    expect(citee.suiviType).toBe('citee');
  });

  it('en simulation : aucune occurrence ni tâche, la campagne reste en relecture', async () => {
    ecrits.length = 0;
    const { campagneId } = await enRelecture(['Bruno', 'Carole']);
    const avant = (await t.owner.db.select().from(taches).where(eq(taches.instanceId, instance.id)))
      .length;
    const r = await finaliserCampagne(t.app.db, instance, campagneId, deps(false));
    expect(r.simulation).toBe(true);
    expect(ecrits).toHaveLength(0);
    expect(
      (await t.owner.db.select().from(taches).where(eq(taches.instanceId, instance.id))).length,
    ).toBe(avant);
    const c = await dans((tx) => lireCampagne(tx, campagneId));
    expect(c.statut).toBe('relecture');
    expect(c.brouillons.every((b) => b.etat === 'pret')).toBe(true);
  });

  it('réel : brouillons créés avec signature et fil, occurrences, suivis, tâches faites', async () => {
    ecrits.length = 0;
    const sig = await dans((tx) =>
      ajouterSignature(tx, {
        nom: 'Signature réelle',
        typeMime: 'image/png',
        imageBase64: png.toString('base64'),
      }),
    );
    const { campagneId, tacheIds, brouillons } = await enRelecture(
      ['Denis', 'Emma', 'Farid', 'Gaëlle'],
      {
        ...reglageParDefaut(),
        signatureId: sig.id,
      },
    );
    const [denis, emma, farid, gaelle] = brouillons;
    await dans(async (tx) => {
      await modifierBrouillon(tx, emma!.id, { suiviType: 'citee', suiviDate: '2099-01-15' });
      await modifierBrouillon(tx, farid!.id, { suiviType: 'clos' });
      await modifierBrouillon(tx, gaelle!.id, { etat: 'ecarte' });
    });
    const r = await finaliserCampagne(t.app.db, instance, campagneId, deps());
    expect(r).toEqual({
      brouillons: 3,
      simulation: false,
      suivisCrees: 2,
      suivisNonCrees: 0,
      clos: 1,
      faites: 3,
      echecs: 0,
      restants: 0,
      envoye: false,
    });

    expect(ecrits).toHaveLength(3);
    const un = ecrits.find((e) => e.data.to === 'denis@exemple.test')!;
    expect(un.op).toBe('draft.create');
    expect(un.data).toMatchObject({ subject: 'Re: Denis', threadId: 'fil-Denis' });
    expect(String(un.data.html)).toContain('cid:signature');
    expect((un.data.images as { base64: string }[])[0]?.base64).toBe(png.toString('base64'));

    const c = await dans((tx) => lireCampagne(tx, campagneId));
    expect(c.statut).toBe('terminee');
    expect(c.brouillons.map((b) => b.etat).sort()).toEqual(['cree', 'cree', 'cree', 'ecarte']);
    expect(c.resultat).toEqual(r);

    const occ = await t.owner.db
      .select()
      .from(prospectionOccurrences)
      .where(eq(prospectionOccurrences.lot, campagneId));
    expect(occ).toHaveLength(3);
    expect(occ.every((o) => o.etat === 'envoye' && o.mode === 'relance' && o.touche === 2)).toBe(
      true,
    );
    expect(occ.find((o) => o.contactNom === 'Denis')?.threadId).toBe('fil-Denis');

    const suivis = await t.owner.db
      .select()
      .from(taches)
      .where(and(eq(taches.instanceId, instance.id), eq(taches.canal, 'email')));
    const titres = suivis.map((s) => s.titre);
    expect(titres).toContain('RELANCE de prospection (MAIL) : Denis');
    expect(titres).toContain('RELANCE de prospection (MAIL) : Emma');
    expect(titres).not.toContain('RELANCE de prospection (MAIL) : Farid');
    const emmaSuivi = suivis.find((s) => s.titre === 'RELANCE de prospection (MAIL) : Emma')!;
    expect(emmaSuivi.echeance?.toISOString().slice(0, 10)).toBe('2099-01-15');
    expect(emmaSuivi.notes).toMatch(/^Pourquoi : revue dans \d+ jours?, /);
    expect(denis).toBeDefined();

    const faites = await t.owner.db
      .select({ id: taches.id, faitAt: taches.faitAt })
      .from(taches)
      .where(eq(taches.instanceId, instance.id));
    const fait = (id: string) => faites.find((f) => f.id === id)?.faitAt;
    expect(fait(tacheIds[0]!)).not.toBeNull();
    expect(fait(tacheIds[3]!)).toBeNull();
  });

  it('refuse de finaliser deux fois la même campagne', async () => {
    const { campagneId } = await enRelecture(['Hugo']);
    await finaliserCampagne(t.app.db, instance, campagneId, deps());
    await expect(finaliserCampagne(t.app.db, instance, campagneId, deps())).rejects.toBeInstanceOf(
      CampagneInvalide,
    );
  });

  it('crée les mails prêts, garde les autres à relire, et additionne les lots', async () => {
    const { campagneId, brouillons } = await enRelecture(['Inès', 'Jules']);
    const etat = (id: string, valeur: 'a_verifier' | 'pret') =>
      t.owner.db
        .update(prospectionBrouillons)
        .set({ etat: valeur })
        .where(eq(prospectionBrouillons.id, id));
    await etat(brouillons[0]!.id, 'a_verifier');
    await etat(brouillons[1]!.id, 'a_verifier');
    await expect(finaliserCampagne(t.app.db, instance, campagneId, deps())).rejects.toThrow(
      /aucun mail prêt/i,
    );
    await etat(brouillons[1]!.id, 'pret');
    const premier = await finaliserCampagne(t.app.db, instance, campagneId, deps());
    expect(premier).toMatchObject({ brouillons: 1, restants: 1 });
    const apres = await dans((tx) => lireCampagne(tx, campagneId));
    expect(apres.statut).toBe('relecture');
    expect(apres.brouillons.find((b) => b.id === brouillons[0]!.id)?.etat).toBe('a_verifier');

    await etat(brouillons[0]!.id, 'pret');
    const second = await finaliserCampagne(t.app.db, instance, campagneId, deps());
    expect(second).toMatchObject({ brouillons: 1, restants: 0 });
    const [fin] = await t.owner.db
      .select()
      .from(prospectionCampagnes)
      .where(eq(prospectionCampagnes.id, campagneId));
    expect(fin).toMatchObject({ statut: 'terminee', resultat: { brouillons: 2, suivisCrees: 2 } });
  });

  it('ne crée que les mails choisis', async () => {
    const { campagneId, brouillons } = await enRelecture(['Karim', 'Lina', 'Marta']);
    const choisi = brouillons[1]!.id;
    const r = await finaliserCampagne(t.app.db, instance, campagneId, deps(), { ids: [choisi] });
    expect(r).toMatchObject({ brouillons: 1, restants: 2 });
    const c = await dans((tx) => lireCampagne(tx, campagneId));
    expect(c.brouillons.filter((b) => b.etat === 'cree').map((b) => b.id)).toEqual([choisi]);
    // Déjà créé : le redemander ne crée pas un second mail.
    await expect(
      finaliserCampagne(t.app.db, instance, campagneId, deps(), { ids: [choisi] }),
    ).rejects.toThrow(/aucun mail prêt/i);
  });

  it('écarter le dernier mail qui attendait termine la campagne, si un autre est parti', async () => {
    const { campagneId, brouillons } = await enRelecture(['Nora', 'Oscar']);
    const statut = async () => (await dans((tx) => lireCampagne(tx, campagneId))).statut;
    const [parti, autre] = brouillons;
    await finaliserCampagne(t.app.db, instance, campagneId, deps(), { ids: [parti!.id] });
    expect(await statut()).toBe('relecture');
    await dans((tx) => modifierBrouillon(tx, autre!.id, { etat: 'ecarte' }));
    expect(await statut()).toBe('terminee');
    // Rien n'est parti : la campagne reste ouverte, un mail peut être rétabli.
    const seule = await enRelecture(['Paula']);
    await dans((tx) => modifierBrouillon(tx, seule.brouillons[0]!.id, { etat: 'ecarte' }));
    expect((await dans((tx) => lireCampagne(tx, seule.campagneId))).statut).toBe('relecture');
  });

  it('un mail que Claude n’a pas rédigé ne peut pas être déclaré relu', async () => {
    const { brouillons } = await enRelecture(['Quentin']);
    const id = brouillons[0]!.id;
    await t.owner.db
      .update(prospectionBrouillons)
      .set({ etat: 'a_verifier', objet: null, corps: null })
      .where(eq(prospectionBrouillons.id, id));
    await expect(dans((tx) => modifierBrouillon(tx, id, { etat: 'pret' }))).rejects.toThrow(
      /pas rédigé/,
    );
    const ecrit = await dans((tx) =>
      modifierBrouillon(tx, id, { objet: 'Suite', corps: '<p>Bonjour,</p>' }),
    );
    expect(ecrit.etat).toBe('pret');
  });

  it('refuse de finaliser sans messagerie branchée', async () => {
    const sans = await createInstance(t.owner.db, {
      slug: 'final-sans',
      nom: 'Sans',
      type: 'mandat',
    });
    const [c] = await t.owner.db
      .insert(contacts)
      .values({ instanceId: sans.id, nom: 'Léa', email: 'lea@exemple.test' })
      .returning({ id: contacts.id });
    const [tc] = await t.owner.db
      .insert(taches)
      .values({ instanceId: sans.id, titre: 'Relancer Léa', canal: 'email', contactId: c!.id })
      .returning({ id: taches.id });
    const campagneId = await withInstance(t.app.db, sans.id, async (tx) => {
      const r = await creerCampagneRelance(tx, { tacheIds: [tc!.id], reglage: reglageParDefaut() });
      await demarrerCampagne(tx, r.campagneId);
      const [b] = (await lireCampagne(tx, r.campagneId)).brouillons;
      await deposerBrouillons(tx, r.campagneId, [{ id: b!.id, objet: 'x', corps: '<p>x</p>' }]);
      return r.campagneId;
    });
    await expect(finaliserCampagne(t.app.db, sans, campagneId, deps())).rejects.toThrow(
      /Aucune messagerie/,
    );
  });

  it('HubSpot en lecture seule : le suivi est créé dans l’OS et compté comme non créé dans HubSpot', async () => {
    await dans((tx) =>
      configureConnexion(tx, {
        kind: 'crm',
        fournisseur: 'hubspot',
        reglages: { sens: 'lecture', objets: ['taches'] },
      }),
    );
    const { campagneId } = await enRelecture(['Karim']);
    const r = await finaliserCampagne(t.app.db, instance, campagneId, deps());
    expect(r.suivisCrees).toBe(0);
    expect(r.suivisNonCrees).toBe(1);
    const os = await t.owner.db
      .select()
      .from(taches)
      .where(
        and(
          eq(taches.instanceId, instance.id),
          eq(taches.titre, 'RELANCE de prospection (MAIL) : Karim'),
        ),
      );
    expect(os).toHaveLength(1);
    expect(os[0]?.source).toBe('natif');
  });
});

describe('Envoi direct', () => {
  let t: TestApp;
  let instance: Instance;
  let secretsDir: string;

  beforeAll(async () => {
    t = await setupTestApp();
    instance = await createInstance(t.owner.db, {
      slug: 'final-envoi',
      nom: 'Envoi',
      type: 'mandat',
      config: { ecrituresReelles: true },
    });
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-envoi-'));
    await withInstance(t.app.db, instance.id, (tx) =>
      configureConnexion(tx, { kind: 'messagerie', fournisseur: 'boite-test' }),
    );
  });
  afterAll(async () => {
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });
  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, instance.id, fn);

  async function enRelecture(nom: string) {
    const [c] = await t.owner.db
      .insert(contacts)
      .values({ instanceId: instance.id, nom, email: `${nom.toLowerCase()}@exemple.test` })
      .returning({ id: contacts.id });
    const [tc] = await t.owner.db
      .insert(taches)
      .values({
        instanceId: instance.id,
        titre: `Relancer ${nom}`,
        canal: 'email',
        contactId: c!.id,
        echeance: new Date(),
      })
      .returning({ id: taches.id });
    return dans(async (tx) => {
      const r = await creerCampagneRelance(tx, { tacheIds: [tc!.id], reglage: reglageParDefaut() });
      await demarrerCampagne(tx, r.campagneId);
      const [b] = (await lireCampagne(tx, r.campagneId)).brouillons;
      await deposerBrouillons(tx, r.campagneId, [
        {
          id: b!.id,
          objet: `Re: ${nom}`,
          corps: '<p>Bonjour,</p><p>Bien à vous,</p>',
          threadId: `fil-${nom}`,
        },
      ]);
      return r.campagneId;
    });
  }

  it('envoie les mails (message.send), enregistre des occurrences « envoyé » et fait monter le compteur', async () => {
    ecrits.length = 0;
    const id = await enRelecture('Alice');
    const avant = (await dans((tx) => statsProspection(tx))).jour;
    const r = await finaliserCampagne(
      t.app.db,
      instance,
      id,
      { secretsDir, realWrites: true },
      { envoi: true },
    );
    expect(r).toMatchObject({ brouillons: 1, simulation: false, envoye: true });
    expect(ecrits.map((e) => e.op)).toEqual(['message.send']);
    expect(ecrits[0]?.data).toMatchObject({ to: 'alice@exemple.test', threadId: 'fil-Alice' });
    const [o] = await t.owner.db
      .select()
      .from(prospectionOccurrences)
      .where(eq(prospectionOccurrences.lot, id));
    expect(o?.etat).toBe('envoye');
    expect(o?.envoyeAt).not.toBeNull();
    expect((await dans((tx) => statsProspection(tx))).jour).toBe(avant + 1);
    expect((await dans((tx) => lireCampagne(tx, id))).statut).toBe('terminee');
  });

  it('refuse l’envoi direct quand un des deux verrous est fermé, sans rien envoyer', async () => {
    ecrits.length = 0;
    const id = await enRelecture('Bruno');
    await expect(
      finaliserCampagne(t.app.db, instance, id, { secretsDir, realWrites: false }, { envoi: true }),
    ).rejects.toThrow(/verrous/);
    const ferme = { ...instance, config: { ...instance.config, ecrituresReelles: false } };
    await expect(
      finaliserCampagne(t.app.db, ferme, id, { secretsDir, realWrites: true }, { envoi: true }),
    ).rejects.toThrow(/verrous/);
    expect(ecrits).toHaveLength(0);
    expect((await dans((tx) => lireCampagne(tx, id))).statut).toBe('relecture');
  });

  it('crée un brouillon Gmail et comptabilise la relance validée', async () => {
    ecrits.length = 0;
    const id = await enRelecture('Carole');
    const r = await finaliserCampagne(t.app.db, instance, id, { secretsDir, realWrites: true });
    expect(r.envoye).toBe(false);
    expect(ecrits.map((e) => e.op)).toEqual(['draft.create']);
    const [o] = await t.owner.db
      .select()
      .from(prospectionOccurrences)
      .where(eq(prospectionOccurrences.lot, id));
    expect(o?.etat).toBe('envoye');
  });
});

describe('Finalisation d’une campagne à froid', () => {
  let t: TestApp;
  let instance: Instance;
  let secretsDir: string;

  beforeAll(async () => {
    t = await setupTestApp();
    instance = await createInstance(t.owner.db, {
      slug: 'final-froid',
      nom: 'Froid',
      type: 'mandat',
      config: { ecrituresReelles: true },
    });
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-froid-'));
    await withInstance(t.app.db, instance.id, (tx) =>
      configureConnexion(tx, { kind: 'messagerie', fournisseur: 'boite-test' }),
    );
  });
  afterAll(async () => {
    await t.drop();
    await rm(secretsDir, { recursive: true, force: true });
  });
  const dans = <T>(fn: Parameters<typeof withInstance<T>>[2]) =>
    withInstance(t.app.db, instance.id, fn);

  async function enRelecture(
    noms: string[],
    reglage: ReglageCampagne = { ...reglageParDefaut(), touchesMax: 3 },
  ) {
    const baseIds: string[] = [];
    for (const nom of noms) {
      const id = await insererFiche(t.owner.db, {
        instanceId: instance.id,
        zone: 'prospectable',
        entreprise: `Atelier ${nom}`,
        prenom: nom,
        nom: 'Fictif',
        email: `${nom.toLowerCase()}@fictif.test`,
        provenance: 'Salon fictif',
      });
      baseIds.push(id);
    }
    const campagneId = await dans(async (tx) => {
      const r = await creerCampagneFroid(tx, { baseIds, reglage });
      await demarrerCampagne(tx, r.campagneId);
      const c = await lireCampagne(tx, r.campagneId);
      await deposerBrouillons(
        tx,
        r.campagneId,
        c.brouillons.map((b) => ({
          id: b.id,
          objet: `Objet ${b.contactNom}`,
          corps: '<p>Bonjour,</p><p>Bien à vous,</p>',
        })),
      );
      return r.campagneId;
    });
    return {
      campagneId,
      baseIds,
      brouillons: (await dans((tx) => lireCampagne(tx, campagneId))).brouillons,
    };
  }

  it('crée les brouillons, les occurrences à froid, le suivi des touches et des tâches de suivi dans l’OS', async () => {
    ecrits.length = 0;
    const { campagneId, baseIds, brouillons } = await enRelecture(['Alice', 'Bruno', 'Carole']);
    await dans((tx) => modifierBrouillon(tx, brouillons[2]!.id, { suiviType: 'clos' }));
    const r = await finaliserCampagne(t.app.db, instance, campagneId, {
      secretsDir,
      realWrites: true,
    });
    expect(r).toEqual({
      brouillons: 3,
      simulation: false,
      suivisCrees: 2,
      suivisNonCrees: 0,
      clos: 1,
      faites: 0,
      echecs: 0,
      restants: 0,
      envoye: false,
    });
    expect(ecrits).toHaveLength(3);
    expect(ecrits[0]?.data).not.toHaveProperty('threadId');

    const occ = await t.owner.db
      .select()
      .from(prospectionOccurrences)
      .where(eq(prospectionOccurrences.lot, campagneId));
    expect(occ).toHaveLength(3);
    expect(
      occ.every(
        (o) =>
          o.mode === 'froid' &&
          o.touche === 1 &&
          o.contactId === null &&
          baseIds.includes(o.baseId ?? ''),
      ),
    ).toBe(true);

    const suivis = await t.owner.db
      .select()
      .from(prospectionSuiviFroid)
      .where(eq(prospectionSuiviFroid.instanceId, instance.id));
    expect(suivis).toHaveLength(3);
    expect(
      suivis.every((x) => x.touches === 1 && x.touchesMax === 3 && x.derniereLe !== null),
    ).toBe(true);
    // « Dossier clos » : Marc l'a décidé, le contact ne revient plus.
    expect(suivis.filter((x) => x.statut === 'epuise').map((x) => x.baseId)).toEqual([baseIds[2]]);

    const taches_ = await t.owner.db
      .select()
      .from(taches)
      .where(eq(taches.instanceId, instance.id));
    expect(taches_.map((x) => x.titre).sort()).toEqual([
      'Relance à froid (MAIL), touche 2 : Alice Fictif',
      'Relance à froid (MAIL), touche 2 : Bruno Fictif',
    ]);
    expect(
      taches_.every((x) => x.source === 'natif' && x.canal === 'email' && x.echeance !== null),
    ).toBe(true);
  });

  it('garde dans la campagne un mail dont un créneau est passé, et envoie les autres', async () => {
    ecrits.length = 0;
    const { campagneId, brouillons } = await enRelecture(['Farid', 'Gaëlle']);
    const passe = libelleCreneau(new Date(Date.now() - 86_400_000));
    await dans((tx) =>
      modifierBrouillon(tx, brouillons[0]!.id, {
        corps: `<p>Bonjour,</p><ul><li>${passe}</li></ul>`,
      }),
    );
    const r = await finaliserCampagne(t.app.db, instance, campagneId, {
      secretsDir,
      realWrites: true,
    });
    expect(r).toMatchObject({ brouillons: 1, echecs: 1 });
    expect(ecrits).toHaveLength(1);
    const c = await dans((tx) => lireCampagne(tx, campagneId));
    expect(c.statut).toBe('relecture');
    expect(c.brouillons.find((b) => b.id === brouillons[0]!.id)).toMatchObject({
      etat: 'pret',
      note: `Ce mail propose un créneau passé : ${passe}.`,
    });
    // Le texte repris, le refus ne vaut plus.
    const repris = await dans((tx) =>
      modifierBrouillon(tx, brouillons[0]!.id, { corps: '<p>Bonjour,</p>' }),
    );
    expect(repris).toMatchObject({ etat: 'pret', note: null });
  });

  it('un contact déjà parti reste relançable, même si sa campagne a encore des mails à relire', async () => {
    const { campagneId, baseIds, brouillons } = await enRelecture(['Hana', 'Ivan']);
    await finaliserCampagne(
      t.app.db,
      instance,
      campagneId,
      { secretsDir, realWrites: true },
      { ids: [brouillons.find((b) => b.contactNom.startsWith('Hana'))!.id] },
    );
    await t.owner.db
      .update(prospectionSuiviFroid)
      .set({ derniereLe: new Date(Date.now() - 20 * 86400_000) })
      .where(eq(prospectionSuiviFroid.baseId, baseIds[0]!));
    const suite = await dans((tx) =>
      creerCampagneFroid(tx, { baseIds, reglage: reglageParDefaut() }),
    );
    expect(suite.refusees.map((r) => r.baseId)).toEqual([baseIds[1]]);
  });

  it('en simulation, aucune trace : ni suivi ni tâche', async () => {
    const { campagneId, baseIds } = await enRelecture(['Denis']);
    const r = await finaliserCampagne(t.app.db, instance, campagneId, {
      secretsDir,
      realWrites: false,
    });
    expect(r.simulation).toBe(true);
    expect(
      await t.owner.db
        .select()
        .from(prospectionSuiviFroid)
        .where(eq(prospectionSuiviFroid.baseId, baseIds[0]!)),
    ).toHaveLength(0);
  });

  it('une deuxième campagne ajoute une touche au même contact', async () => {
    const { campagneId, baseIds } = await enRelecture(['Emma']);
    await finaliserCampagne(t.app.db, instance, campagneId, { secretsDir, realWrites: true });
    // Plus tard : la touche suivante (le délai entre touches est simulé en reculant la date).
    await t.owner.db
      .update(prospectionSuiviFroid)
      .set({ derniereLe: new Date(Date.now() - 20 * 86400_000) })
      .where(eq(prospectionSuiviFroid.baseId, baseIds[0]!));
    const suite = await dans(async (tx) => {
      const r = await creerCampagneFroid(tx, { baseIds, reglage: reglageParDefaut() });
      await demarrerCampagne(tx, r.campagneId);
      const c = await lireCampagne(tx, r.campagneId);
      await deposerBrouillons(
        tx,
        r.campagneId,
        c.brouillons.map((b) => ({ id: b.id, objet: 'Suite', corps: '<p>Bonjour,</p>' })),
      );
      return { id: r.campagneId, touche: c.brouillons[0]?.touche };
    });
    expect(suite.touche).toBe(2);
    const r2 = await finaliserCampagne(t.app.db, instance, suite.id, {
      secretsDir,
      realWrites: true,
    });
    // La tâche « touche 2 » est faite : seule la suivante reste ouverte.
    expect(r2.faites).toBe(1);
    const ouvertes = await t.owner.db
      .select({ titre: taches.titre })
      .from(taches)
      .where(and(eq(taches.instanceId, instance.id), isNull(taches.faitAt)));
    expect(ouvertes.map((x) => x.titre).filter((x) => x.endsWith('Emma Fictif'))).toEqual([
      'Relance à froid (MAIL), touche 3 : Emma Fictif',
    ]);
    const [l] = await t.owner.db
      .select()
      .from(prospectionSuiviFroid)
      .where(eq(prospectionSuiviFroid.baseId, baseIds[0]!));
    expect(l?.touches).toBe(2);
    expect(l?.touchesMax).toBe(4);
  });
});
