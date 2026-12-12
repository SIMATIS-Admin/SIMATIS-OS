import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setEcrituresReelles, setModule } from '../instances/service.js';
import { ajouterElement } from './elements.js';
import { creerAcces, listerAcces, publierTous, renouvelerAcces, revoquerAcces } from './partage.js';
import { planAccesExternes } from './schema.js';
import { createPlan, deletePlan, PlanIndisponible, PlanInvalide, updatePlan } from './service.js';
import { supprimerElement } from './elements.js';

const at = (iso: string) => new Date(iso);
const T0 = at('2027-03-10T12:00:00Z');

// Faux site : garde ce qu'on lui envoie, répond 200 (ou l'état voulu).
type Appel = { methode: string; url: string; corps: unknown; auth: string | null };
const fauxSite = (statut = 200) => {
  const appels: Appel[] = [];
  const fetch = ((url: string, init?: RequestInit) => {
    appels.push({
      methode: init?.method ?? 'GET',
      url: String(url),
      corps: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      auth: new Headers(init?.headers).get('authorization'),
    });
    return Promise.resolve(new Response('{}', { status: statut }));
  }) as typeof globalThis.fetch;
  return { appels, fetch };
};
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

describe("Plan d'action : accès externes et publication (mode dégradé)", () => {
  let t: TestApp;
  let mandat: Instance;
  const db = () => t.app.db;
  const SITE = { url: 'https://site.exemple', token: 'x'.repeat(40) };

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'pa-m', nom: 'M', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'pa-m', 'plan-action', true);
  });
  afterAll(async () => {
    await t.drop();
  });
  const reel = async (on: boolean) => {
    mandat = await setEcrituresReelles(t.owner.db, 'pa-m', on);
  };

  // Un plan formel validé avec une dirigeante et un membre du client, un conseiller SIMATIS.
  const plan = async (statut: 'brouillon' | 'valide' | 'actif' = 'valide') => {
    const p = await createPlan(db(), mandat, { titre: 'Plan fictif', nature: 'formel' });
    const chantier = await ajouterElement(db(), mandat, p.id, 'chantiers', { titre: 'Offre' });
    const action = await ajouterElement(db(), mandat, p.id, 'actions', {
      titre: 'Écrire l’offre',
      chantierId: chantier.id,
      fin: '2027-04-01',
    });
    const dir = await ajouterElement(db(), mandat, p.id, 'acteurs', {
      camp: 'client',
      libelle: 'Dirigeante',
      profil: 'dirigeant',
    });
    const mem = await ajouterElement(db(), mandat, p.id, 'acteurs', {
      camp: 'client',
      libelle: 'Membre',
      profil: 'membre',
    });
    const sim = await ajouterElement(db(), mandat, p.id, 'acteurs', {
      camp: 'simatis',
      libelle: 'Conseiller',
    });
    if (statut !== 'brouillon') await updatePlan(db(), mandat, p.id, { statut: 'valide' });
    if (statut === 'actif') await updatePlan(db(), mandat, p.id, { statut: 'actif' });
    return { planId: p.id, action: action.id, dir: dir.id, mem: mem.id, sim: sim.id };
  };
  const ligne = (accesId: string) =>
    withInstance(db(), mandat.id, async (tx) => {
      const [r] = await tx
        .select()
        .from(planAccesExternes)
        .where(eq(planAccesExternes.id, accesId));
      return r!;
    });

  it("crée un accès : jeton montré une fois, seule l'empreinte est gardée", async () => {
    const p = await plan();
    const a = await creerAcces(db(), mandat, p.planId, { acteurId: p.dir }, T0);
    expect(a.jeton).toMatch(/^[0-9a-f]{64}$/);
    const l = await ligne(a.id);
    expect(l.jetonHash).toBe(sha(a.jeton!));
    expect(JSON.stringify(l)).not.toContain(a.jeton);
    expect(l.expireLe.toISOString()).toBe('2027-06-08T12:00:00.000Z'); // 90 jours
    expect(l.etat).toBe('jamais');
  });

  it('refuse un acteur SIMATIS, un plan brouillon et un deuxième accès actif', async () => {
    const p = await plan();
    await expect(creerAcces(db(), mandat, p.planId, { acteurId: p.sim }, T0)).rejects.toThrow(
      PlanInvalide,
    );
    const b = await plan('brouillon');
    await expect(creerAcces(db(), mandat, b.planId, { acteurId: b.dir }, T0)).rejects.toThrow(
      PlanInvalide,
    );
    await creerAcces(db(), mandat, p.planId, { acteurId: p.mem }, T0);
    await expect(creerAcces(db(), mandat, p.planId, { acteurId: p.mem }, T0)).rejects.toThrow(
      /renouvel/i,
    );
  });

  it('le module doit être activé', async () => {
    const sans = await createInstance(t.owner.db, { slug: 'pa-x', nom: 'X', type: 'mandat' });
    await expect(creerAcces(db(), sans, 'x', { acteurId: 'y' }, T0)).rejects.toThrow(
      PlanIndisponible,
    );
  });

  it('à blanc par défaut : rien n’est envoyé, l’état le dit', async () => {
    await reel(false);
    const p = await plan();
    const a = await creerAcces(db(), mandat, p.planId, { acteurId: p.dir }, T0);
    const site = fauxSite();
    await publierTous(db(), { ...SITE, realWrites: true, fetch: site.fetch }, T0);
    expect(site.appels).toEqual([]);
    expect((await ligne(a.id)).etat).toBe('a_blanc');
    const [vue] = await listerAcces(db(), mandat, p.planId, T0);
    expect(vue).toMatchObject({
      id: a.id,
      personne: 'Dirigeante',
      profil: 'dirigeant',
      etat: 'a_blanc',
    });
  });

  it('sans le verrou du serveur, même un espace réel reste à blanc', async () => {
    await reel(true);
    const p = await plan();
    const a = await creerAcces(db(), mandat, p.planId, { acteurId: p.dir }, T0);
    const site = fauxSite();
    await publierTous(db(), { ...SITE, realWrites: false, fetch: site.fetch }, T0);
    expect(site.appels).toEqual([]);
    expect((await ligne(a.id)).etat).toBe('a_blanc');
  });

  it('double verrou ouvert : dépose le contenu filtré sur le site, une seule fois tant que rien ne change', async () => {
    await reel(true);
    const p = await plan();
    const a = await creerAcces(db(), mandat, p.planId, { acteurId: p.mem }, T0);
    const site = fauxSite();
    const deps = { ...SITE, realWrites: true, fetch: site.fetch };
    await publierTous(db(), deps, T0);
    const mien = site.appels.filter((x) => x.url.endsWith(`/api/plan/acces/${a.id}`));
    expect(mien).toHaveLength(1);
    expect(mien[0]).toMatchObject({
      methode: 'PUT',
      auth: `Bearer ${SITE.token}`,
      corps: { jetonHash: sha(a.jeton!), libelle: 'Membre' },
    });
    const corps = JSON.stringify(mien[0]!.corps);
    expect(corps).not.toContain(a.jeton);
    expect(corps).not.toContain('notePrivee');
    expect((await ligne(a.id)).etat).toBe('publie');

    const avant = site.appels.length;
    await publierTous(db(), deps, T0);
    expect(site.appels.length).toBe(avant);

    // Un changement dans le plan (ici le titre) est republié.
    await updatePlan(db(), mandat, p.planId, { titre: 'Plan fictif v2' });
    await publierTous(db(), deps, T0);
    expect(site.appels.length).toBe(avant + 1);
  });

  it('passer du à blanc au réel publie même si le contenu n’a pas changé', async () => {
    await reel(false);
    const p = await plan();
    const a = await creerAcces(db(), mandat, p.planId, { acteurId: p.dir }, T0);
    const site = fauxSite();
    const deps = { ...SITE, realWrites: true, fetch: site.fetch };
    await publierTous(db(), deps, T0);
    expect((await ligne(a.id)).etat).toBe('a_blanc');
    await reel(true);
    await publierTous(db(), deps, T0);
    expect((await ligne(a.id)).etat).toBe('publie');
    expect(site.appels.some((x) => x.methode === 'PUT')).toBe(true);
  });

  it('révoquer efface la copie du site ; un lien expiré aussi ; renouveler republie sous un autre jeton', async () => {
    await reel(true);
    const p = await plan('actif');
    const a = await creerAcces(db(), mandat, p.planId, { acteurId: p.dir }, T0);
    const site = fauxSite();
    const deps = { ...SITE, realWrites: true, fetch: site.fetch };
    await publierTous(db(), deps, T0);
    await revoquerAcces(db(), mandat, p.planId, a.id, T0);
    await publierTous(db(), deps, T0);
    const de = (id: string) => site.appels.filter((x) => x.url.endsWith(`/${id}`));
    expect(
      de(a.id)
        .filter((x) => x.methode === 'DELETE')
        .map((x) => x.url),
    ).toEqual([`${SITE.url}/api/plan/acces/${a.id}`]);
    expect((await ligne(a.id)).etat).toBe('jamais');

    const b = await creerAcces(db(), mandat, p.planId, { acteurId: p.mem }, T0);
    await publierTous(db(), deps, T0);
    const loin = at('2027-07-01T12:00:00Z');
    await publierTous(db(), deps, loin);
    expect(de(b.id).filter((x) => x.methode === 'DELETE')).toHaveLength(1);

    const c = await renouvelerAcces(db(), mandat, p.planId, b.id, loin);
    expect(c.jeton).not.toBe(b.jeton);
    expect((await ligne(b.id)).jetonHash).toBe(sha(c.jeton!));
    await publierTous(db(), deps, loin);
    expect(de(b.id).at(-1)).toMatchObject({ methode: 'PUT' });
  });

  it('clore le plan retire la page du site', async () => {
    await reel(true);
    const p = await plan('actif');
    const a = await creerAcces(db(), mandat, p.planId, { acteurId: p.dir }, T0);
    const site = fauxSite();
    const deps = { ...SITE, realWrites: true, fetch: site.fetch };
    await publierTous(db(), deps, T0);
    await updatePlan(db(), mandat, p.planId, { statut: 'clos' });
    await publierTous(db(), deps, T0);
    const siens = site.appels.filter((x) => x.url.endsWith(`/${a.id}`));
    expect(siens.map((x) => x.methode)).toEqual(['PUT', 'DELETE']);
  });

  it("une réponse d'erreur du site est notée sans empêcher les autres accès", async () => {
    await reel(true);
    const p = await plan();
    const a = await creerAcces(db(), mandat, p.planId, { acteurId: p.dir }, T0);
    const b = await creerAcces(db(), mandat, p.planId, { acteurId: p.mem }, T0);
    const erreurs: unknown[] = [];
    const site = fauxSite(503);
    await publierTous(db(), { ...SITE, realWrites: true, fetch: site.fetch }, T0, (e) =>
      erreurs.push(e),
    );
    expect(site.appels.filter((x) => x.methode === 'PUT').length).toBeGreaterThanOrEqual(2);
    expect((await ligne(a.id)).erreur).toMatch(/503/);
    expect((await ligne(b.id)).erreur).toMatch(/503/);
    expect((await ligne(a.id)).etat).toBe('jamais');
  });

  it('refuse de supprimer un plan ou une personne dont la page est encore en ligne', async () => {
    await reel(true);
    const p = await plan();
    const a = await creerAcces(db(), mandat, p.planId, { acteurId: p.dir }, T0);
    const site = fauxSite();
    const deps = { ...SITE, realWrites: true, fetch: site.fetch };
    await publierTous(db(), deps, T0);
    await expect(deletePlan(db(), mandat, p.planId)).rejects.toThrow(/révoquez/i);
    await expect(supprimerElement(db(), mandat, p.planId, 'acteurs', p.dir)).rejects.toThrow(
      /révoquez/i,
    );
    // Une fois la page retirée du site, la suppression passe.
    await revoquerAcces(db(), mandat, p.planId, a.id, T0);
    await publierTous(db(), deps, T0);
    await expect(
      supprimerElement(db(), mandat, p.planId, 'acteurs', p.dir),
    ).resolves.toBeUndefined();
    await expect(deletePlan(db(), mandat, p.planId)).resolves.toBeUndefined();
  });
});
