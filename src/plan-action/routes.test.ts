import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { eq } from 'drizzle-orm';
import { entreprises } from '../crm/schema.js';
import { instances } from '../instances/schema.js';
import { createInstance, setModule } from '../instances/service.js';
import { registerPlanActionRoutes } from './routes.js';

describe("Plan d'action : routes", () => {
  let t: TestApp;
  const app = () => {
    const f = Fastify();
    registerPlanActionRoutes(f, { db: t.app.db });
    return f;
  };
  const url = (slug: string, suite = '') => `/api/i/${slug}/plans-action${suite}`;
  const POST = (u: string, payload: unknown) =>
    app().inject({ method: 'POST', url: u, payload: payload as object });

  beforeAll(async () => {
    t = await setupTestApp();
    await createInstance(t.owner.db, { slug: 'pr-ok', nom: 'A', type: 'mandat' });
    await setModule(t.owner.db, 'pr-ok', 'plan-action', true);
    await createInstance(t.owner.db, { slug: 'pr-sans', nom: 'B', type: 'mandat' });
  });
  afterAll(async () => {
    await t.drop();
  });

  const creerPlan = async () =>
    (await POST(url('pr-ok'), { titre: 'Plan fictif', nature: 'formel' })).json<{ id: string }>();

  it('GET renvoie 403 sans le module plan-action', async () => {
    expect((await app().inject({ method: 'GET', url: url('pr-sans') })).statusCode).toBe(403);
  });

  it('instance inconnue : 404', async () => {
    expect((await app().inject({ method: 'GET', url: url('inconnue') })).statusCode).toBe(404);
  });

  it('POST crée un plan formel puis GET le liste', async () => {
    const crea = await POST(url('pr-ok'), { titre: 'Plan fictif', nature: 'formel' });
    expect(crea.statusCode).toBe(200);
    const liste = await app().inject({ method: 'GET', url: url('pr-ok') });
    expect(liste.json<{ id: string }[]>().map((p) => p.id)).toContain(
      crea.json<{ id: string }>().id,
    );
  });

  it('POST avec un titre vide ou une nature inconnue : 400 avec un message', async () => {
    const vide = await POST(url('pr-ok'), { titre: '  ', nature: 'formel' });
    expect(vide.statusCode).toBe(400);
    expect(vide.json<{ error: string }>().error).toBe('Titre requis');
    expect((await POST(url('pr-ok'), { titre: 'X', nature: 'autre' })).statusCode).toBe(400);
  });

  it("POST d'un plan commercial dans un mandat : 400", async () => {
    const res = await POST(url('pr-ok'), { titre: 'X', nature: 'commercial' });
    expect(res.statusCode).toBe(400);
  });

  it('GET du plan renvoie le plan complet ; PATCH le modifie', async () => {
    const { id } = await creerPlan();
    const complet = await app().inject({ method: 'GET', url: url('pr-ok', `/${id}`) });
    expect(complet.json<{ plan: { id: string }; chantiers: unknown[] }>()).toMatchObject({
      plan: { id },
      chantiers: [],
    });
    const maj = await app().inject({
      method: 'PATCH',
      url: url('pr-ok', `/${id}`),
      payload: { statut: 'valide' },
    });
    expect(maj.json<{ statut: string }>().statut).toBe('valide');
  });

  it("POST d'une action avec une fin avant le début : 400 et le message de la règle", async () => {
    const { id } = await creerPlan();
    const chantier = await POST(url('pr-ok', `/${id}/chantiers`), { titre: 'Chantier fictif' });
    expect(chantier.statusCode).toBe(200);
    const res = await POST(url('pr-ok', `/${id}/actions`), {
      chantierId: chantier.json<{ id: string }>().id,
      titre: 'Action',
      debut: '2027-03-10',
      fin: '2027-03-01',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ error: string }>().error).toBe('La fin précède le début');
  });

  it('PATCH puis DELETE d’un élément', async () => {
    const { id } = await creerPlan();
    const chantier = (await POST(url('pr-ok', `/${id}/chantiers`), { titre: 'C' })).json<{
      id: string;
    }>();
    const maj = await app().inject({
      method: 'PATCH',
      url: url('pr-ok', `/${id}/chantiers/${chantier.id}`),
      payload: { titre: 'Renommé' },
    });
    expect(maj.statusCode).toBe(200);
    const sup = await app().inject({
      method: 'DELETE',
      url: url('pr-ok', `/${id}/chantiers/${chantier.id}`),
    });
    expect(sup.json()).toEqual({ ok: true });
    const encore = await app().inject({
      method: 'DELETE',
      url: url('pr-ok', `/${id}/chantiers/${chantier.id}`),
    });
    expect(encore.statusCode).toBe(404);
  });

  it('un identifiant qui n’est pas un UUID : 404 ; un genre inconnu : 404', async () => {
    const { id } = await creerPlan();
    expect(
      (await app().inject({ method: 'GET', url: url('pr-ok', '/pas-un-uuid') })).statusCode,
    ).toBe(404);
    expect((await POST(url('pr-ok', `/${id}/inconnu`), { titre: 'X' })).statusCode).toBe(404);
    expect(
      (
        await app().inject({
          method: 'DELETE',
          url: url('pr-ok', `/${id}/chantiers/pas-un-uuid`),
        })
      ).statusCode,
    ).toBe(404);
  });

  it('GET d’un plan inexistant : 404', async () => {
    const res = await app().inject({
      method: 'GET',
      url: url('pr-ok', '/00000000-0000-4000-8000-000000000000'),
    });
    expect(res.statusCode).toBe(404);
  });

  it('DELETE du plan renvoie ok et le plan disparaît', async () => {
    const { id } = await creerPlan();
    const sup = await app().inject({ method: 'DELETE', url: url('pr-ok', `/${id}`) });
    expect(sup.json()).toEqual({ ok: true });
    expect((await app().inject({ method: 'GET', url: url('pr-ok', `/${id}`) })).statusCode).toBe(
      404,
    );
  });

  describe('POST /decaler', () => {
    const planAvecDemarrage = async (demarrage?: string) => {
      const p = (
        await POST(url('pr-ok'), {
          titre: 'Plan fictif',
          nature: 'formel',
          ...(demarrage ? { demarrage } : {}),
        })
      ).json<{ id: string }>();
      return p.id;
    };

    it('décale le plan et répond avec le nombre de jours', async () => {
      const id = await planAvecDemarrage('2027-01-04');
      const r = await POST(url('pr-ok', `/${id}/decaler`), { demarrage: '2027-01-11' });
      expect(r.statusCode).toBe(200);
      expect(r.json<{ jours: number; plan: { demarrage: string } }>()).toMatchObject({
        jours: 7,
        plan: { demarrage: '2027-01-11' },
      });
    });

    it('refuse un plan sans démarrage : 400 avec un message', async () => {
      const id = await planAvecDemarrage();
      const r = await POST(url('pr-ok', `/${id}/decaler`), { demarrage: '2027-01-11' });
      expect(r.statusCode).toBe(400);
      expect(r.json<{ error: string }>().error).toMatch(/démarrage/);
    });

    it('refuse une date invalide ou absente : 400', async () => {
      const id = await planAvecDemarrage('2027-01-04');
      expect((await POST(url('pr-ok', `/${id}/decaler`), { demarrage: 'demain' })).statusCode).toBe(
        400,
      );
      expect((await POST(url('pr-ok', `/${id}/decaler`), {})).statusCode).toBe(400);
    });

    it('identifiant non UUID : 404 ; sans le module : 403', async () => {
      expect(
        (await POST(url('pr-ok', '/pas-un-uuid/decaler'), { demarrage: '2027-01-11' })).statusCode,
      ).toBe(404);
      expect(
        (
          await POST(url('pr-sans', '/00000000-0000-4000-8000-000000000000/decaler'), {
            demarrage: '2027-01-11',
          })
        ).statusCode,
      ).toBe(403);
    });
  });

  describe('versions', () => {
    const PATCH = (u: string, payload: unknown) =>
      app().inject({ method: 'PATCH', url: u, payload: payload as object });
    const GET = (u: string) => app().inject({ method: 'GET', url: u });

    it('valider fige la v1 ; GET la liste ; GET /1 renvoie le contenu', async () => {
      const { id } = await creerPlan();
      expect((await GET(url('pr-ok', `/${id}/versions`))).json()).toEqual([]);
      expect((await PATCH(url('pr-ok', `/${id}`), { statut: 'valide' })).statusCode).toBe(200);
      const liste = (await GET(url('pr-ok', `/${id}/versions`))).json<{ numero: number }[]>();
      expect(liste.map((v) => v.numero)).toEqual([1]);
      const v1 = await GET(url('pr-ok', `/${id}/versions/1`));
      expect(v1.statusCode).toBe(200);
      expect(v1.json<{ contenu: { plan: { titre: string } } }>().contenu.plan.titre).toBe(
        'Plan fictif',
      );
    });

    it('POST /versions fige une version de plus avec son libellé', async () => {
      const { id } = await creerPlan();
      await PATCH(url('pr-ok', `/${id}`), { statut: 'valide' });
      const r = await POST(url('pr-ok', `/${id}/versions`), { libelle: 'Après la revue' });
      expect(r.statusCode).toBe(200);
      expect(r.json<{ numero: number }>().numero).toBe(2);
    });

    it('refus clairs : brouillon 400, numéro inexistant ou invalide 404, statut interdit 400', async () => {
      const { id } = await creerPlan();
      const brouillon = await POST(url('pr-ok', `/${id}/versions`), {});
      expect(brouillon.statusCode).toBe(400);
      expect(brouillon.json<{ error: string }>().error).toMatch(/Validez le plan/);
      expect((await GET(url('pr-ok', `/${id}/versions/7`))).statusCode).toBe(404);
      expect((await GET(url('pr-ok', `/${id}/versions/abc`))).statusCode).toBe(404);
      expect((await GET(url('pr-ok', '/pas-un-uuid/versions'))).statusCode).toBe(404);
      const saut = await PATCH(url('pr-ok', `/${id}`), { statut: 'clos' });
      expect(saut.statusCode).toBe(400);
    });
  });

  describe('du plan commercial au plan formel', () => {
    const GET = (u: string) => app().inject({ method: 'GET', url: u });
    const PATCH = (u: string, payload: unknown) =>
      app().inject({ method: 'PATCH', url: u, payload: payload as object });

    // Un plan commercial envoyé dans l'espace SIMATIS, un mandat lié à son entreprise.
    const monter = async (suffixe: string) => {
      await createInstance(t.owner.db, { slug: `pc-s-${suffixe}`, nom: 'S', type: 'propre' });
      const s = await setModule(t.owner.db, `pc-s-${suffixe}`, 'plan-action', true);
      const [e] = await t.owner.db
        .insert(entreprises)
        .values({ instanceId: s.id, nom: 'Entreprise Fictive' })
        .returning({ id: entreprises.id });
      await createInstance(t.owner.db, { slug: `pc-m-${suffixe}`, nom: 'M', type: 'mandat' });
      const m = await setModule(t.owner.db, `pc-m-${suffixe}`, 'plan-action', true);
      await t.owner.db
        .update(instances)
        .set({ config: { ...m.config, origine: { opportuniteId: 'o', entrepriseId: e!.id } } })
        .where(eq(instances.id, m.id));
      const plan = (
        await POST(url(s.slug), {
          titre: 'Plan commercial fictif',
          nature: 'commercial',
          entrepriseId: e!.id,
          demarrage: '2027-01-04',
        })
      ).json<{ id: string }>();
      return { s: s.slug, m: m.slug, planId: plan.id };
    };

    it('liste les plans envoyés, puis crée le plan formel à la signature', async () => {
      const { s, m, planId } = await monter('a');
      expect((await GET(url(m, '/commerciaux'))).json()).toEqual([]);
      await PATCH(url(s, `/${planId}`), { statut: 'valide' });
      await PATCH(url(s, `/${planId}`), { statut: 'envoye' });
      const liste = (await GET(url(m, '/commerciaux'))).json<{ id: string }[]>();
      expect(liste.map((p) => p.id)).toEqual([planId]);
      const r = await POST(url(m, '/depuis-commercial'), {
        planCommercialId: planId,
        demarrage: '2027-02-01',
      });
      expect(r.statusCode).toBe(200);
      expect(r.json<{ nature: string; demarrage: string; originePlanId: string }>()).toMatchObject({
        nature: 'formel',
        demarrage: '2027-02-01',
        originePlanId: planId,
      });
      const encore = await POST(url(m, '/depuis-commercial'), { planCommercialId: planId });
      expect(encore.statusCode).toBe(400);
      expect(encore.json<{ error: string }>().error).toMatch(/déjà donné/);
    });

    it('refus : corps invalide 400, plan non envoyé 400, plan inconnu 404', async () => {
      const { m, planId } = await monter('b');
      expect((await POST(url(m, '/depuis-commercial'), { planCommercialId: 'x' })).statusCode).toBe(
        400,
      );
      const brouillon = await POST(url(m, '/depuis-commercial'), { planCommercialId: planId });
      expect(brouillon.statusCode).toBe(400);
      expect(brouillon.json<{ error: string }>().error).toMatch(/envoyé/);
      const inconnu = await POST(url(m, '/depuis-commercial'), {
        planCommercialId: '00000000-0000-4000-8000-000000000000',
      });
      expect(inconnu.statusCode).toBe(404);
    });
  });
  describe('premier jet', () => {
    const GET = (u: string) => app().inject({ method: 'GET', url: u });
    const DELETE = (u: string) => app().inject({ method: 'DELETE', url: u });
    const atelier = {
      schema: 'simatis-os/plan-action-brouillon',
      taches: [
        {
          titre: 'Écrire la grille',
          echeance: '2027-03-31',
          bloc: 'Méthode',
          responsable: 'Consultant',
        },
      ],
    };

    it('importe l’export de l’atelier dans un plan vide, puis refuse un second import', async () => {
      const { id } = await creerPlan();
      const r = await POST(url('pr-ok', `/${id}/import-atelier`), atelier);
      expect(r.statusCode).toBe(200);
      const plan = (await GET(url('pr-ok', `/${id}`))).json<{ chantiers: { titre: string }[] }>();
      expect(plan.chantiers.map((c) => c.titre)).toEqual(['Méthode']);
      const encore = await POST(url('pr-ok', `/${id}/import-atelier`), atelier);
      expect(encore.statusCode).toBe(400);
      expect(encore.json<{ error: string }>().error).toMatch(/déjà du travail/);
    });

    it('refuse un fichier qui n’est pas un export de l’atelier', async () => {
      const { id } = await creerPlan();
      const r = await POST(url('pr-ok', `/${id}/import-atelier`), { schema: 'autre' });
      expect(r.statusCode).toBe(400);
      expect(r.json<{ error: string }>().error).toMatch(/export de l.atelier/);
    });

    it('demande un premier jet à Claude depuis des notes, puis l’annule', async () => {
      const { id } = await creerPlan();
      const sans = await POST(url('pr-ok', `/${id}/brouillon`), { source: 'notes' });
      expect(sans.statusCode).toBe(400);
      const mauvais = await POST(url('pr-ok', `/${id}/brouillon`), { source: 'autre' });
      expect(mauvais.statusCode).toBe(400);
      const ok = await POST(url('pr-ok', `/${id}/brouillon`), {
        source: 'notes',
        texte: 'Notes de réunion fictives.',
        consigne: 'Sur six mois',
      });
      expect(ok.statusCode).toBe(200);
      const plan = (await GET(url('pr-ok', `/${id}`))).json<{
        plan: { brouillon: { statut: string } };
      }>();
      expect(plan.plan.brouillon.statut).toBe('demandee');
      expect((await DELETE(url('pr-ok', `/${id}/brouillon`))).statusCode).toBe(200);
      const apres = (await GET(url('pr-ok', `/${id}`))).json<{ plan: { brouillon: unknown } }>();
      expect(apres.plan.brouillon).toBeNull();
    });

    it('plan inconnu ou identifiant invalide : 404', async () => {
      const inconnu = '00000000-0000-4000-8000-000000000000';
      expect((await POST(url('pr-ok', `/${inconnu}/import-atelier`), atelier)).statusCode).toBe(
        404,
      );
      expect(
        (await POST(url('pr-ok', '/x/brouillon'), { source: 'notes', texte: 'a' })).statusCode,
      ).toBe(404);
      expect((await DELETE(url('pr-ok', '/x/brouillon'))).statusCode).toBe(404);
    });
  });
  describe('conversation de modification', () => {
    const GET = (u: string) => app().inject({ method: 'GET', url: u });
    const DELETE = (u: string) => app().inject({ method: 'DELETE', url: u });
    const rempli = async () => {
      const { id } = await creerPlan();
      await POST(url('pr-ok', `/${id}/chantiers`), { titre: 'Chantier fictif' });
      return id;
    };

    it('une demande part vers Claude, puis s’annule ; texte vide : 400', async () => {
      const id = await rempli();
      const vide = await POST(url('pr-ok', `/${id}/conversation`), { texte: ' ' });
      expect(vide.statusCode).toBe(400);
      const ok = await POST(url('pr-ok', `/${id}/conversation`), {
        texte: 'Ajoute un chantier Suivi',
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.json<{ enCours: unknown }>().enCours).not.toBeNull();
      const double = await POST(url('pr-ok', `/${id}/conversation`), { texte: 'Autre' });
      expect(double.statusCode).toBe(400);
      expect(double.json<{ error: string }>().error).toMatch(/Claude répond encore/);
      expect((await DELETE(url('pr-ok', `/${id}/conversation`))).statusCode).toBe(200);
      const plan = (await GET(url('pr-ok', `/${id}`))).json<{
        plan: { conversation: { enCours: unknown } };
      }>();
      expect(plan.plan.conversation.enCours).toBeNull();
    });

    it('appliquer et écarter : codes de refus clairs', async () => {
      const id = await rempli();
      const inconnu = '00000000-0000-4000-8000-000000000000';
      const a = await POST(url('pr-ok', `/${id}/conversation/${inconnu}/appliquer`), {});
      expect(a.statusCode).toBe(400);
      expect(a.json<{ error: string }>().error).toMatch(/Message introuvable/);
      const e = await POST(url('pr-ok', `/${id}/conversation/${inconnu}/ecarter`), {});
      expect(e.statusCode).toBe(400);
      expect((await POST(url('pr-ok', `/${id}/conversation/x/appliquer`), {})).statusCode).toBe(
        404,
      );
      expect((await POST(url('pr-ok', `/x/conversation`), { texte: 'a' })).statusCode).toBe(404);
      const mauvais = await POST(url('pr-ok', `/${id}/conversation/${inconnu}/appliquer`), {
        indices: 'x',
      });
      expect(mauvais.statusCode).toBe(400);
    });
  });
});
