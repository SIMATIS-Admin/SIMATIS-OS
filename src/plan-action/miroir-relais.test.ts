import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import {
  creerClient,
  messageLibre,
  relaisSimule,
  type Client,
  type Enveloppe,
  type Message,
} from 'os-agents-relay';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { buildApp } from '../app.js';
import { withInstance } from '../db/context.js';
import { sujets } from '../inbox/schema.js';
import type { Instance } from '../instances/schema.js';
import { createInstance, getInstanceBySlug, setModule } from '../instances/service.js';
import { tourPartenaires } from '../partenaires/releve.js';
import { partenaires } from '../partenaires/schema.js';
import { propositions } from '../propositions/schema.js';
import { decide } from '../propositions/service.js';
import { ajouterElement, modifierElement } from './elements.js';
import { assemblerInstantane, estMessagePlan, PROFIL_PLAN, type PartiePlan } from './miroir.js';
import { creerAcces, publierInstance, revoquerAcces } from './partage.js';
import { planAccesExternes, planRetoursExternes } from './schema.js';
import { createPlan, deletePlan, getPlanComplet, updatePlan } from './service.js';

const T0 = new Date('2027-03-10T12:00:00Z');

// Tous les noms et valeurs sont fictifs.
describe("Plan d'action : miroir chez le client, par le relais", () => {
  let t: TestApp;
  let app: FastifyInstance;
  let secretsDir: string;
  let relais: ReturnType<typeof relaisSimule>;
  let intranet: Client;
  let connexionId: string;
  let mandat: Instance;
  const dejaLus = new Set<string>();
  let compteur = 0;
  const db = () => t.app.db;

  const tour = async (slug = 'mi-client') => {
    const instance = await getInstanceBySlug(db(), slug);
    if (!instance) throw new Error('instance absente');
    await tourPartenaires(db(), instance, {
      url: relais.url,
      secretsDir,
      realWrites: true,
      fetch: relais.fetch,
    });
  };
  const publier = (reel = true) => publierInstance(db(), mandat, { realWrites: reel }, T0);

  // Ce que le CRM du client a reçu de l'OS depuis la dernière lecture, messages du profil seulement.
  const recus = async (client: Client = intranet) => {
    const { enveloppes } = await client.boite();
    const neufs = enveloppes.filter((e: Enveloppe) => !dejaLus.has(`${client.noeud}:${e.id}`));
    for (const e of neufs) dejaLus.add(`${client.noeud}:${e.id}`);
    return neufs
      .filter((e: Enveloppe) => e.type === 'message' && estMessagePlan(e.corps as Message))
      .map((e: Enveloppe) => e.corps as Message);
  };
  const donnees = (m: Message) => {
    const part = m.parts.find((p) => p.kind === 'data');
    if (part?.kind !== 'data') throw new Error('partie data absente');
    return part.data;
  };
  const instantane = (msgs: Message[]) =>
    assemblerInstantane(msgs.map((m) => donnees(m) as unknown as PartiePlan));

  // Ce que ferait la brique : un retour dans un message libre du profil.
  const envoyerRetour = async (data: Record<string, unknown>) => {
    const m = messageLibre({ type: 'info', sujet: 'Retour du plan', texte: 'Retour du plan' });
    m.parts.push({ kind: 'data', data: { profil: PROFIL_PLAN, genre: 'retour', ...data } });
    m.metadata = { ...m.metadata, profil: PROFIL_PLAN };
    await intranet.envoyer({ connexion: connexionId, type: 'message', corps: m });
  };

  // Un plan validé : une action dont « Responsable » est R, « Observateur » est I, « Dirigeante » est A.
  const planNu = async () => {
    compteur++;
    const p = await createPlan(db(), mandat, { titre: 'Plan fictif', nature: 'formel' });
    const ch = await ajouterElement(db(), mandat, p.id, 'chantiers', { titre: 'Offre' });
    const act = await ajouterElement(db(), mandat, p.id, 'actions', {
      titre: 'Écrire l’offre',
      chantierId: ch.id,
      debut: '2027-03-01',
      fin: '2027-04-01',
      notePrivee: 'note interne fictive',
    });
    const acteur = (libelle: string, profil: 'membre' | 'dirigeant') =>
      ajouterElement(db(), mandat, p.id, 'acteurs', { camp: 'client', libelle, profil });
    const resp = await acteur('Responsable', 'membre');
    const obs = await acteur('Observateur', 'membre');
    const dir = await acteur('Dirigeante', 'dirigeant');
    for (const [a, role] of [
      [resp, 'R'],
      [obs, 'I'],
      [dir, 'A'],
    ] as const) {
      await ajouterElement(db(), mandat, p.id, 'responsabilites', {
        actionId: act.id,
        acteurId: a.id,
        role,
      });
    }
    await updatePlan(db(), mandat, p.id, { statut: 'valide' });
    return { p, act, resp, obs, dir };
  };
  const monde = async () => {
    const { p, act, resp, obs, dir } = await planNu();
    const ref = (nom: string) => `u-${compteur}-${nom}`;
    const aResp = await creerAcces(
      db(),
      mandat,
      p.id,
      { acteurId: resp.id, refClient: ref('resp') },
      T0,
    );
    const aObs = await creerAcces(
      db(),
      mandat,
      p.id,
      { acteurId: obs.id, refClient: ref('obs') },
      T0,
    );
    const aDir = await creerAcces(
      db(),
      mandat,
      p.id,
      { acteurId: dir.id, refClient: ref('dir') },
      T0,
    );
    return {
      planId: p.id,
      action: act.id,
      resp: { id: aResp.id, ref: ref('resp') },
      obs: { id: aObs.id, ref: ref('obs') },
      dir: { id: aDir.id, ref: ref('dir') },
    };
  };
  const action = async (planId: string, id: string) =>
    (await getPlanComplet(db(), mandat, planId)).actions.find((a) => a.id === id)!;
  const retours = (accesId: string) =>
    withInstance(db(), mandat.id, (tx) =>
      tx.select().from(planRetoursExternes).where(eq(planRetoursExternes.accesId, accesId)),
    );
  const acces = (id: string) =>
    withInstance(db(), mandat.id, async (tx) => {
      const [a] = await tx.select().from(planAccesExternes).where(eq(planAccesExternes.id, id));
      return a!;
    });
  const avancement = (m: { planId: string; action: string }, personne: string, extra = {}) => ({
    id: `r-${Math.random().toString(36).slice(2)}`,
    planId: m.planId,
    personne,
    recuLe: '2027-03-10T10:00:00Z',
    type: 'avancement',
    actionId: m.action,
    statut: 'en_cours',
    avancement: 30,
    ...extra,
  });

  beforeAll(async () => {
    t = await setupTestApp();
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-miroir-'));
    await createInstance(t.owner.db, {
      slug: 'mi-client',
      nom: 'Client fictif',
      type: 'mandat',
      config: { ecrituresReelles: true },
    });
    await setModule(t.owner.db, 'mi-client', 'plan-action', true);
    relais = relaisSimule({ cle: 'cle-fictive' });
    app = buildApp({
      pool: t.app.pool,
      db: t.app.db,
      version: 'test',
      secretsDir,
      realWrites: true,
      relais: { url: relais.url, fetch: relais.fetch, cleInscription: 'cle-fictive' },
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/i/mi-client/partenaires/invitations',
      payload: { mode: 'client' },
    });
    expect(res.statusCode).toBe(200);
    const { invitation } = res.json<{ invitation: { lien: string } }>();
    intranet = creerClient({ url: relais.url, fetch: relais.fetch });
    const rejoint = await intranet.rejoindre({ lien: invitation.lien, nom: 'Intranet fictif' });
    connexionId = rejoint.connexion.id;
    await tour();
    mandat = (await getInstanceBySlug(db(), 'mi-client'))!;
  });
  afterAll(async () => {
    await app.close();
    await rm(secretsDir, { recursive: true, force: true });
    await t.drop();
  });

  describe('publication', () => {
    it('envoie au CRM du client le plan de la personne, sans note privée ni action hors périmètre', async () => {
      const m = await monde();
      const bilan = await publier();
      expect(bilan.publies).toBe(3);
      await tour();
      const msgs = await recus();
      const deResp = msgs.filter((x) => (donnees(x)['personne'] as string) === m.resp.ref);
      expect(deResp.length).toBeGreaterThan(0);
      const contenu = instantane(deResp);
      expect(contenu.actions.map((a) => a.titre)).toEqual(['Écrire l’offre']);
      expect(contenu.personne).toMatchObject({ libelle: 'Responsable', profil: 'membre' });
      expect(JSON.stringify(msgs)).not.toContain('note interne fictive');
      const ligne = await acces(m.resp.id);
      expect(ligne).toMatchObject({ etat: 'publie', canal: 'relais' });
      expect(ligne.contenuHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it("ne renvoie rien tant que le contenu ne change pas, puis renvoie l'instantané à jour", async () => {
      const m = await monde();
      await publier();
      await tour();
      await recus();
      expect((await publier()).publies).toBe(0);
      await tour();
      expect(await recus()).toEqual([]);

      await modifierElement(db(), mandat, m.planId, 'actions', m.action, { avancement: 55 });
      expect((await publier()).publies).toBe(3);
      await tour();
      const msgs = await recus();
      const deResp = msgs.filter((x) => (donnees(x)['personne'] as string) === m.resp.ref);
      expect(instantane(deResp).actions[0]).toMatchObject({ avancement: 55 });
    });

    it("reste « à blanc » tant que le verrou n'est pas ouvert : rien ne part", async () => {
      const m = await monde();
      const bilan = await publier(false);
      expect(bilan).toMatchObject({ publies: 0, aBlanc: 3 });
      await tour();
      expect(await recus()).toEqual([]);
      expect(await acces(m.resp.id)).toMatchObject({ etat: 'a_blanc' });
    });

    it("dit au CRM du client de retirer la copie d'un accès révoqué", async () => {
      const m = await monde();
      await publier();
      await tour();
      await recus();
      await revoquerAcces(db(), mandat, m.planId, m.resp.id, T0);
      expect((await publier()).effaces).toBe(1);
      await tour();
      const msgs = await recus();
      expect(msgs).toHaveLength(1);
      expect(donnees(msgs[0]!)).toEqual({
        profil: PROFIL_PLAN,
        genre: 'retrait',
        planId: m.planId,
        personne: m.resp.ref,
      });
      expect(await acces(m.resp.id)).toMatchObject({ etat: 'jamais', contenuHash: null });
    });

    it('refuse de supprimer un plan dont la copie est encore chez le client, tant que ses accès ne sont pas révoqués', async () => {
      const m = await monde();
      await publier();
      await expect(deletePlan(db(), mandat, m.planId)).rejects.toThrow(/CRM du client.*révoquez/i);
      await revoquerAcces(db(), mandat, m.planId, m.resp.id, T0);
      await revoquerAcces(db(), mandat, m.planId, m.obs.id, T0);
      await revoquerAcces(db(), mandat, m.planId, m.dir.id, T0);
      await publier();
      await expect(deletePlan(db(), mandat, m.planId)).resolves.not.toThrow();
      // Les messages de ce plan ne doivent pas gêner les tests suivants.
      await tour();
      await recus();
    });

    it("signale sur l'accès une connexion coupée sans rien envoyer", async () => {
      const m = await monde();
      await withInstance(db(), mandat.id, (tx) =>
        tx
          .update(partenaires)
          .set({ statut: 'coupee' })
          .where(eq(partenaires.connexionId, connexionId)),
      );
      try {
        const bilan = await publier();
        expect(bilan.publies).toBe(0);
        expect((await acces(m.resp.id)).erreur).toMatch(/connexion/i);
        await tour();
        expect(await recus()).toEqual([]);
      } finally {
        await withInstance(db(), mandat.id, (tx) =>
          tx
            .update(partenaires)
            .set({ statut: 'active' })
            .where(eq(partenaires.connexionId, connexionId)),
        );
      }
      await publier();
      expect((await acces(m.resp.id)).erreur).toBeNull();
    });
  });

  describe('retours du client', () => {
    it("applique l'avancement de la personne responsable, une seule fois", async () => {
      const m = await monde();
      const r = avancement(m, m.resp.ref, { statut: 'en_cours', avancement: 60 });
      await envoyerRetour(r);
      await tour();
      expect(await action(m.planId, m.action)).toMatchObject({
        statut: 'en_cours',
        avancement: 60,
      });
      const lignes = await retours(m.resp.id);
      expect(lignes).toHaveLength(1);
      expect(lignes[0]).toMatchObject({ idSite: r.id, resultat: 'applique', type: 'avancement' });

      await envoyerRetour({ ...r, avancement: 10 });
      await tour();
      expect(await retours(m.resp.id)).toHaveLength(1);
      expect(await action(m.planId, m.action)).toMatchObject({ avancement: 60 });
    });

    it("refuse l'avancement d'une personne qui n'est pas responsable de l'action", async () => {
      const m = await monde();
      await envoyerRetour(avancement(m, m.obs.ref, { statut: 'faite' }));
      await tour();
      expect(await action(m.planId, m.action)).toMatchObject({ statut: 'a_venir' });
      const [ligne] = await retours(m.obs.id);
      expect(ligne).toMatchObject({ resultat: 'refuse' });
      expect(ligne!.detail).toMatch(/responsable/i);
    });

    it("une proposition de date attend Marc dans l'Inbox ; l'accepter décale la fin et revient au client", async () => {
      const m = await monde();
      await publier();
      await tour();
      await recus();
      await envoyerRetour({
        id: 'prop-1',
        planId: m.planId,
        personne: m.dir.ref,
        recuLe: '2027-03-10T10:00:00Z',
        type: 'proposition',
        actionId: m.action,
        nouvelleFin: '2027-04-15',
        motif: 'Le prestataire est en retard',
      });
      await tour();
      expect((await action(m.planId, m.action)).fin).toBe('2027-04-01');
      const { prop, sujet } = await withInstance(db(), mandat.id, async (tx) => {
        const lignes = await tx
          .select()
          .from(propositions)
          .where(eq(propositions.type, 'plan.proposition-client'));
        const prop = lignes.find((l) => (l.contenu as { planId?: string }).planId === m.planId)!;
        const [sujet] = await tx
          .select()
          .from(sujets)
          .where(and(eq(sujets.propositionId, prop.id), eq(sujets.type, 'a_valider')));
        return { prop, sujet };
      });
      expect(prop).toMatchObject({ statut: 'proposee', niveau: 'L1' });
      expect(sujet!.titre).toMatch(/Dirigeante.*Écrire l’offre.*15/);

      await withInstance(db(), mandat.id, (tx) =>
        decide(tx, { instance: mandat, realWrites: false }, prop.id, {
          decision: 'valider',
          par: 'marc',
        }),
      );
      expect((await action(m.planId, m.action)).fin).toBe('2027-04-15');
      await publier();
      await tour();
      const msgs = (await recus()).filter((x) => donnees(x)['personne'] === m.dir.ref);
      const vue = instantane(msgs);
      expect(vue.actions[0]).toMatchObject({ fin: '2027-04-15' });
      expect(vue.propositions).toEqual([
        {
          actionId: m.action,
          nouvelleFin: '2027-04-15',
          motif: 'Le prestataire est en retard',
          etat: 'acceptee',
        },
      ]);
    });

    it("refuse le retour d'un accès révoqué", async () => {
      const m = await monde();
      await revoquerAcces(db(), mandat, m.planId, m.resp.id, T0);
      await envoyerRetour(avancement(m, m.resp.ref));
      await tour();
      expect(await action(m.planId, m.action)).toMatchObject({ statut: 'a_venir' });
      expect((await retours(m.resp.id))[0]).toMatchObject({ resultat: 'refuse' });
    });

    it('ignore, sans rien changer ni bloquer la relève, une personne inconnue ou un retour mal formé', async () => {
      const m = await monde();
      await envoyerRetour(avancement(m, 'personne-inconnue'));
      await envoyerRetour({ ...avancement(m, m.resp.ref), statut: 'abandonnee' });
      await envoyerRetour({ ...avancement(m, m.resp.ref), planId: 'pas-un-uuid' });
      await tour();
      expect(await action(m.planId, m.action)).toMatchObject({ statut: 'a_venir' });
      expect(await retours(m.resp.id)).toEqual([]);
      // La relève n'est pas bloquée : un retour valide, envoyé ensuite, passe.
      await envoyerRetour(avancement(m, m.resp.ref, { avancement: 20 }));
      await tour();
      expect(await action(m.planId, m.action)).toMatchObject({ avancement: 20 });
    });

    it('un retour sur une action qui est dans un autre plan ne touche pas cette action', async () => {
      const m = await monde();
      const autre = await monde();
      await envoyerRetour(avancement({ planId: m.planId, action: autre.action }, m.resp.ref));
      await tour();
      expect(await action(autre.planId, autre.action)).toMatchObject({ statut: 'a_venir' });
      expect((await retours(m.resp.id))[0]).toMatchObject({ resultat: 'refuse' });
    });
  });
  describe("API de l'écran Partage", () => {
    const partage = (planId: string) => `/api/i/mi-client/plans-action/${planId}/partage`;
    const lire = async (planId: string) =>
      (await app.inject({ method: 'GET', url: partage(planId) })).json<{
        mode: string;
        canal: string;
        connexion: string | null;
        acces: { canal: string; refClient: string | null; etat: string }[];
      }>();

    it('annonce que le plan part dans le CRM du client, même sans site relié', async () => {
      const { p } = await planNu();
      expect(await lire(p.id)).toMatchObject({
        canal: 'relais',
        connexion: 'Intranet fictif',
        mode: 'reel',
      });
    });

    it("ouvre un accès sans lien avec l'identifiant du client, le publie, et refuse sans identifiant", async () => {
      const { p, resp } = await planNu();
      const sans = await app.inject({
        method: 'POST',
        url: partage(p.id),
        payload: { acteurId: resp.id },
      });
      expect(sans.statusCode).toBe(400);
      expect(sans.json<{ error: string }>().error).toMatch(/identifiant/i);

      const ok = await app.inject({
        method: 'POST',
        url: partage(p.id),
        payload: { acteurId: resp.id, refClient: 'u-api-1' },
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.json()).toMatchObject({ jeton: null, lien: null, canal: 'relais' });

      const pub = await app.inject({ method: 'POST', url: `${partage(p.id)}/publier` });
      expect(pub.statusCode).toBe(200);
      expect((await lire(p.id)).acces[0]).toMatchObject({
        canal: 'relais',
        refClient: 'u-api-1',
        etat: 'publie',
      });
      await tour();
      const msgs = await recus();
      expect(msgs.map((m) => donnees(m)['personne'])).toContain('u-api-1');
    });
  });
});
