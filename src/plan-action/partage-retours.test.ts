import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { withInstance } from '../db/context.js';
import { sujets } from '../inbox/schema.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import { propositions } from '../propositions/schema.js';
import { decide } from '../propositions/service.js';
import { ajouterElement } from './elements.js';
import { creerAcces, revoquerAcces } from './partage.js';
import { listerRetours, releverRetours } from './partage-retours.js';
import { planActions, planHistorique, planRetoursExternes } from './schema.js';
import { createPlan, getPlanComplet, updatePlan } from './service.js';

const T0 = new Date('2027-03-10T12:00:00Z');
const SITE = { url: 'https://site.exemple', token: 'x'.repeat(40), realWrites: false };

// Faux site : sert une file de retours et note les accusés de suppression.
const fauxSite = (retours: unknown[]) => {
  const acquittes: string[] = [];
  const fetch = ((url: string, init?: RequestInit) => {
    if (init?.method === 'DELETE') {
      acquittes.push(...(new URL(url).searchParams.get('ids') ?? '').split(','));
      return Promise.resolve(new Response('{}', { status: 200 }));
    }
    return Promise.resolve(Response.json({ retours }));
  }) as typeof globalThis.fetch;
  return { fetch, acquittes };
};

describe("Plan d'action : retours du client par le site", () => {
  let t: TestApp;
  let mandat: Instance;
  const db = () => t.app.db;

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'pr-m', nom: 'M', type: 'mandat' });
    mandat = await setModule(t.owner.db, 'pr-m', 'plan-action', true);
  });
  afterAll(async () => {
    await t.drop();
  });

  // Une dirigeante R de l'action 1, un membre I de l'action 1, un conseiller A.
  const monde = async () => {
    const p = await createPlan(db(), mandat, { titre: 'Plan fictif', nature: 'formel' });
    const ch = await ajouterElement(db(), mandat, p.id, 'chantiers', { titre: 'Offre' });
    const act = await ajouterElement(db(), mandat, p.id, 'actions', {
      titre: 'Écrire l’offre',
      chantierId: ch.id,
      debut: '2027-03-01',
      fin: '2027-04-01',
    });
    const resp = await ajouterElement(db(), mandat, p.id, 'acteurs', {
      camp: 'client',
      libelle: 'Responsable',
      profil: 'membre',
    });
    const obs = await ajouterElement(db(), mandat, p.id, 'acteurs', {
      camp: 'client',
      libelle: 'Observateur',
      profil: 'membre',
    });
    const dir = await ajouterElement(db(), mandat, p.id, 'acteurs', {
      camp: 'client',
      libelle: 'Dirigeante',
      profil: 'dirigeant',
    });
    await ajouterElement(db(), mandat, p.id, 'responsabilites', {
      actionId: act.id,
      acteurId: resp.id,
      role: 'R',
    });
    await ajouterElement(db(), mandat, p.id, 'responsabilites', {
      actionId: act.id,
      acteurId: obs.id,
      role: 'I',
    });
    await ajouterElement(db(), mandat, p.id, 'responsabilites', {
      actionId: act.id,
      acteurId: dir.id,
      role: 'A',
    });
    await updatePlan(db(), mandat, p.id, { statut: 'valide' });
    const aResp = await creerAcces(db(), mandat, p.id, { acteurId: resp.id }, T0);
    const aObs = await creerAcces(db(), mandat, p.id, { acteurId: obs.id }, T0);
    const aDir = await creerAcces(db(), mandat, p.id, { acteurId: dir.id }, T0);
    return { planId: p.id, action: act.id, resp: aResp, obs: aObs, dir: aDir };
  };
  const action = async (planId: string, id: string) =>
    (await getPlanComplet(db(), mandat, planId)).actions.find((a) => a.id === id)!;
  const avancement = (accesId: string, actionId: string, extra = {}) => ({
    id: `r-${Math.random().toString(36).slice(2)}`,
    accesId,
    recuLe: '2027-03-10T10:00:00Z',
    type: 'avancement',
    actionId,
    statut: 'en_cours',
    avancement: 30,
    ...extra,
  });

  it("applique l'avancement signalé par la personne responsable, le trace et accuse réception", async () => {
    const m = await monde();
    const r = avancement(m.resp.id, m.action, { statut: 'en_cours', avancement: 35 });
    const site = fauxSite([r]);
    const bilan = await releverRetours(db(), { ...SITE, fetch: site.fetch }, T0);
    expect(bilan).toMatchObject({ recus: 1, appliques: 1 });
    expect(await action(m.planId, m.action)).toMatchObject({ statut: 'en_cours', avancement: 35 });
    const histo = await withInstance(db(), mandat.id, (tx) =>
      tx.select().from(planHistorique).where(eq(planHistorique.planId, m.planId)),
    );
    expect(histo.map((h) => h.resume).join('\n')).toMatch(/Responsable.*Écrire l’offre.*en cours/);
    expect(site.acquittes).toEqual([r.id]);
  });

  it("« faite » met l'avancement à 100 %", async () => {
    const m = await monde();
    const site = fauxSite([
      avancement(m.resp.id, m.action, { statut: 'faite', avancement: undefined }),
    ]);
    await releverRetours(db(), { ...SITE, fetch: site.fetch }, T0);
    expect(await action(m.planId, m.action)).toMatchObject({ statut: 'faite', avancement: 100 });
  });

  it("un retour reçu deux fois n'agit qu'une fois", async () => {
    const m = await monde();
    const r = avancement(m.resp.id, m.action, { avancement: 10 });
    await releverRetours(db(), { ...SITE, fetch: fauxSite([r]).fetch }, T0);
    await withInstance(db(), mandat.id, (tx) =>
      tx.update(planActions).set({ avancement: 77 }).where(eq(planActions.id, m.action)),
    );
    const bilan = await releverRetours(db(), { ...SITE, fetch: fauxSite([r]).fetch }, T0);
    expect(bilan.appliques).toBe(0);
    expect((await action(m.planId, m.action)).avancement).toBe(77);
  });

  it("refuse l'avancement d'une personne qui n'est pas responsable (R) de l'action", async () => {
    const m = await monde();
    const r = avancement(m.obs.id, m.action, { statut: 'faite' });
    const site = fauxSite([r]);
    const bilan = await releverRetours(db(), { ...SITE, fetch: site.fetch }, T0);
    expect(bilan).toMatchObject({ recus: 1, appliques: 0, refuses: 1 });
    expect((await action(m.planId, m.action)).statut).toBe('a_venir');
    expect(site.acquittes).toEqual([r.id]);
    const [ligne] = await withInstance(db(), mandat.id, (tx) =>
      tx.select().from(planRetoursExternes).where(eq(planRetoursExternes.accesId, m.obs.id)),
    );
    expect(ligne).toMatchObject({ resultat: 'refuse' });
    expect(ligne!.detail).toMatch(/responsable/i);
  });

  it("refuse un retour sur l'action d'un autre plan, un accès révoqué ou un statut interdit", async () => {
    const m = await monde();
    const autre = await monde();
    const bilan = await releverRetours(
      db(),
      {
        ...SITE,
        fetch: fauxSite([
          avancement(m.resp.id, autre.action),
          avancement(m.resp.id, m.action, { statut: 'abandonnee' }),
        ]).fetch,
      },
      T0,
    );
    // Le deuxième est mal formé (statut hors liste) : écarté sans effet.
    expect(bilan.appliques).toBe(0);
    expect((await action(autre.planId, autre.action)).statut).toBe('a_venir');
    expect((await action(m.planId, m.action)).statut).toBe('a_venir');

    await revoquerAcces(db(), mandat, m.planId, m.resp.id, T0);
    const apres = await releverRetours(
      db(),
      { ...SITE, fetch: fauxSite([avancement(m.resp.id, m.action)]).fetch },
      T0,
    );
    expect(apres).toMatchObject({ appliques: 0, refuses: 1 });
  });

  it('un accès inconnu ou un retour mal formé est acquitté sans rien changer', async () => {
    const site = fauxSite([
      avancement('00000000-0000-4000-8000-000000000000', '00000000-0000-4000-8000-000000000001', {
        id: 'inconnu',
      }),
      { id: 'abime', type: 'nimportequoi' },
    ]);
    const bilan = await releverRetours(db(), { ...SITE, fetch: site.fetch }, T0);
    expect(bilan.appliques).toBe(0);
    expect(site.acquittes.sort()).toEqual(['abime', 'inconnu']);
  });

  it("une proposition de date devient une proposition à valider dans l'Inbox ; l'accepter décale la fin et revient sur la page", async () => {
    const m = await monde();
    const r = {
      id: 'prop-1',
      accesId: m.dir.id,
      recuLe: '2027-03-10T10:00:00Z',
      type: 'proposition',
      actionId: m.action,
      nouvelleFin: '2027-04-15',
      motif: 'Le prestataire est en retard',
    };
    const bilan = await releverRetours(db(), { ...SITE, fetch: fauxSite([r]).fetch }, T0);
    expect(bilan).toMatchObject({ propositions: 1 });
    // Rien ne change tant que Marc n'a pas décidé.
    expect((await action(m.planId, m.action)).fin).toBe('2027-04-01');

    const { prop, sujet } = await withInstance(db(), mandat.id, async (tx) => {
      const [prop] = await tx
        .select()
        .from(propositions)
        .where(eq(propositions.type, 'plan.proposition-client'));
      const [sujet] = await tx
        .select()
        .from(sujets)
        .where(and(eq(sujets.propositionId, prop!.id), eq(sujets.type, 'a_valider')));
      return { prop: prop!, sujet };
    });
    expect(prop).toMatchObject({ statut: 'proposee', niveau: 'L1' });
    expect(sujet!.titre).toMatch(/Dirigeante.*Écrire l’offre.*15/);
    expect((await listerRetours(db(), mandat, m.planId))[0]?.resultat).toBe('en_attente');

    await withInstance(db(), mandat.id, (tx) =>
      decide(tx, { instance: mandat, realWrites: false }, prop.id, {
        decision: 'valider',
        par: 'marc',
      }),
    );
    expect((await action(m.planId, m.action)).fin).toBe('2027-04-15');
    // La liste des retours suit la décision de Marc.
    expect((await listerRetours(db(), mandat, m.planId))[0]?.resultat).toBe('accepte');
    const histo = await withInstance(db(), mandat.id, (tx) =>
      tx.select().from(planHistorique).where(eq(planHistorique.planId, m.planId)),
    );
    expect(histo.map((h) => h.resume).join('\n')).toMatch(/15\/04\/2027/);
  });

  it('une proposition écartée par Marc est montrée comme écartée, sans toucher la date', async () => {
    const m = await monde();
    const r = {
      id: 'prop-ecartee',
      accesId: m.dir.id,
      recuLe: '2027-03-10T10:00:00Z',
      type: 'proposition',
      actionId: m.action,
      nouvelleFin: '2027-05-01',
      motif: 'Trop tard',
    };
    await releverRetours(db(), { ...SITE, fetch: fauxSite([r]).fetch }, T0);
    const prop = await withInstance(db(), mandat.id, async (tx) => {
      const lignes = await tx
        .select()
        .from(propositions)
        .where(eq(propositions.type, 'plan.proposition-client'));
      return lignes.at(-1)!;
    });
    await withInstance(db(), mandat.id, (tx) =>
      decide(tx, { instance: mandat, realWrites: false }, prop.id, {
        decision: 'ecarter',
        par: 'marc',
      }),
    );
    expect((await listerRetours(db(), mandat, m.planId))[0]?.resultat).toBe('ecarte');
    expect((await action(m.planId, m.action)).fin).toBe('2027-04-01');
  });

  it("refuse la proposition d'une personne sans rôle R ou A, ou une date avant le début", async () => {
    const m = await monde();
    const base = {
      accesId: m.obs.id,
      recuLe: '2027-03-10T10:00:00Z',
      type: 'proposition',
      actionId: m.action,
      motif: 'x',
    };
    const bilan = await releverRetours(
      db(),
      {
        ...SITE,
        fetch: fauxSite([
          { ...base, id: 'p-a', nouvelleFin: '2027-05-01' },
          { ...base, id: 'p-b', accesId: m.dir.id, nouvelleFin: '2027-01-01' },
        ]).fetch,
      },
      T0,
    );
    expect(bilan).toMatchObject({ propositions: 0, refuses: 2 });
  });

  it('un site qui refuse la lecture lève une erreur claire', async () => {
    const fetch = (() =>
      Promise.resolve(new Response('', { status: 401 }))) as typeof globalThis.fetch;
    await expect(releverRetours(db(), { ...SITE, fetch }, T0)).rejects.toThrow(/401/);
  });
});
