import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { creerClient, etat, messageLibre, relaisSimule, type Client } from 'os-agents-relay';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type TestApp } from '../../test/database.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { createInstance } from '../instances/service.js';
import { decide, propose } from '../propositions/service.js';
import { loadInstanceSecrets } from '../secrets.js';
import {
  abandonnerPreparation,
  BasculeRefusee,
  basculerRelais,
  etatBascule,
  finaliserBascule,
  preparerBascule,
} from './bascule.js';
import { tourPartenaires } from './releve.js';
import { messagesPartenaires, missions, partenaires, relaisSorties } from './schema.js';
import { rejoindre, SECRET_CLE, SECRET_NOEUD, type RelaisDeps } from './service.js';
import './types-propositions.js';

// Every name and value below is fictitious.
describe('Partenaires : changer de relais sans perdre l’historique (lot 2 bis)', () => {
  let t: TestApp;
  let secretsDir: string;
  let ancien: ReturnType<typeof relaisSimule>;
  let nouveau: ReturnType<typeof relaisSimule>;
  let client: Instance;
  let alpesAncien: Client;
  let alpesNouveau: Client;
  let depsAncien: RelaisDeps;
  let depsNouveau: RelaisDeps;

  const secrets = () => loadInstanceSecrets(secretsDir, client.slug);
  const ctx = () => ({ instance: client, realWrites: true, secretsDir });
  const partenaire = () =>
    withInstance(t.app.db, client.id, async (tx) => {
      const lignes = await tx.select().from(partenaires);
      expect(lignes).toHaveLength(1);
      return lignes[0]!;
    });
  const messages = () =>
    withInstance(t.app.db, client.id, (tx) =>
      tx.select().from(messagesPartenaires).orderBy(messagesPartenaires.createdAt),
    );
  const mission = (id: string) =>
    withInstance(t.app.db, client.id, async (tx) => {
      const [m] = await tx.select().from(missions).where(eq(missions.id, id));
      if (!m) throw new Error('mission absente');
      return m;
    });
  const boite = async (c: Client) => {
    const { enveloppes } = await c.boite();
    if (enveloppes.length) await c.acquitter(enveloppes.map((e) => e.id));
    return enveloppes.filter((e) => e.type !== 'donnee' && e.type !== 'connexion');
  };
  const dire = (c: Client, connexion: string, sujet: string) =>
    c.envoyer({
      connexion,
      type: 'message',
      corps: messageLibre({ type: 'info', sujet, texte: `Texte de « ${sujet} ».` }),
    });
  const sujets = async () => (await messages()).map((m) => m.sujet);

  const confier = async (consigne: string) => {
    const p = await partenaire();
    const proposee = await withInstance(t.app.db, client.id, (tx) =>
      propose(tx, ctx(), {
        type: 'partenaire.mission',
        auteur: 'agent:claude-marc',
        contenu: { partenaireId: p.id, consigne, titre: null },
      }),
    );
    const decidee = await withInstance(t.app.db, client.id, (tx) =>
      decide(tx, ctx(), proposee.id, { decision: 'valider', par: 'pilote' }),
    );
    return (decidee.resultat as { mission: string }).mission;
  };
  const ecrire = async (sujet: string) => {
    const p = await partenaire();
    const proposee = await withInstance(t.app.db, client.id, (tx) =>
      propose(tx, ctx(), {
        type: 'partenaire.message',
        auteur: 'agent:claude-marc',
        contenu: { partenaireId: p.id, type: 'info', sujet, texte: 'Texte envoyé.' },
      }),
    );
    await withInstance(t.app.db, client.id, (tx) =>
      decide(tx, ctx(), proposee.id, { decision: 'valider', par: 'pilote' }),
    );
  };

  beforeAll(async () => {
    t = await setupTestApp();
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-bascule-'));
    client = await createInstance(t.owner.db, {
      slug: 'client-fictif',
      nom: 'Client fictif',
      type: 'mandat',
      config: { ecrituresReelles: true },
    });
    ancien = relaisSimule({ url: 'https://relais-ancien.test' });
    nouveau = relaisSimule({ url: 'https://relais-nouveau.test' });
    depsAncien = { url: ancien.url, secretsDir, realWrites: true, fetch: ancien.fetch };
    depsNouveau = { url: nouveau.url, secretsDir, realWrites: true, fetch: nouveau.fetch };
    alpesAncien = creerClient({ url: ancien.url, fetch: ancien.fetch });
    await alpesAncien.inscrire({ nom: 'Alpes OS · Essai', cle_inscription: 'cle-de-test' });
    const { lien } = await alpesAncien.inviter();
    await rejoindre(t.app.db, client, lien, depsAncien, 'test');
  });

  afterAll(async () => {
    await rm(secretsDir, { recursive: true, force: true });
    await t.drop();
  });

  let partenaireId: string;
  let ancienneConnexion: string;
  let ancienNoeudOs: string;
  let missionId: string;
  let lienBascule: string;

  it('has a history on the old relay before anything changes', async () => {
    const p = await partenaire();
    partenaireId = p.id;
    ancienneConnexion = p.connexionId;
    ancienNoeudOs = (await secrets())[SECRET_NOEUD] ?? '';
    await dire(alpesAncien, p.connexionId, 'Avant la bascule');
    missionId = await confier('Étudier la piste fictive.');
    await tourPartenaires(t.app.db, client, depsAncien);
    expect(await sujets()).toEqual(['Avant la bascule']);
    expect((await boite(alpesAncien)).map((e) => e.type)).toEqual(['mission']);
    expect(await etatBascule(t.app.db, client, depsAncien)).toMatchObject({ etat: 'aucune' });
  });

  it('refuses to prepare without the registration key, with real writes closed, or on the same relay', async () => {
    await expect(
      preparerBascule(
        t.app.db,
        client,
        depsAncien,
        { url: nouveau.url, fetch: nouveau.fetch },
        'marc',
      ),
    ).rejects.toThrow(/Clé d’inscription/);
    await expect(
      preparerBascule(
        t.app.db,
        client,
        { ...depsAncien, realWrites: false },
        { url: nouveau.url, cleInscription: 'cle-de-test', fetch: nouveau.fetch },
        'marc',
      ),
    ).rejects.toThrow(/Écritures réelles désactivées/);
    await expect(
      preparerBascule(
        t.app.db,
        client,
        depsAncien,
        { url: `${ancien.url}/`, cleInscription: 'cle-de-test', fetch: ancien.fetch },
        'marc',
      ),
    ).rejects.toThrow(/déjà le relais actuel/);
    expect(await etatBascule(t.app.db, client, depsAncien)).toMatchObject({ etat: 'aucune' });
  });

  it('prepares the new relay while the OS stays on the old one', async () => {
    const prepare = await preparerBascule(
      t.app.db,
      client,
      depsAncien,
      { url: nouveau.url, cleInscription: 'cle-de-test', fetch: nouveau.fetch },
      'marc',
    );
    lienBascule = prepare.lien;
    expect(lienBascule).toMatch(/^https?:\/\//);
    expect(await etatBascule(t.app.db, client, depsAncien)).toMatchObject({
      etat: 'attente',
      urlAutre: nouveau.url,
    });
    // Nothing changed for the partner: same connection, same identity on the old relay.
    expect((await partenaire()).connexionId).toBe(ancienneConnexion);
    expect((await secrets())[SECRET_NOEUD]).toBe(ancienNoeudOs);
    // The old relay still works.
    await dire(alpesAncien, ancienneConnexion, 'Pendant la préparation');
    await tourPartenaires(t.app.db, client, depsAncien);
    expect(await sujets()).toEqual(['Avant la bascule', 'Pendant la préparation']);
    // Prepared again: a fresh link, the same node.
    const noeuds = nouveau.noeuds.size;
    const encore = await preparerBascule(
      t.app.db,
      client,
      depsAncien,
      { url: nouveau.url, fetch: nouveau.fetch },
      'marc',
    );
    expect(encore.lien).not.toBe(lienBascule);
    expect(nouveau.noeuds.size).toBe(noeuds);
    lienBascule = encore.lien;
  });

  it('refuses to switch until the partner has joined the new relay', async () => {
    await expect(
      basculerRelais(t.app.db, client, depsAncien, 'marc', { fetchAutre: nouveau.fetch }),
    ).rejects.toThrow(/pas encore rejoint/);
    expect((await partenaire()).connexionId).toBe(ancienneConnexion);
  });

  it('refuses to switch while the current relay does not answer, and changes nothing', async () => {
    alpesNouveau = creerClient({ url: nouveau.url, fetch: nouveau.fetch });
    await alpesNouveau.rejoindre({ lien: lienBascule, nom: 'Alpes OS · Essai' });
    ancien.panne = true;
    const echec = basculerRelais(t.app.db, client, depsAncien, 'marc', {
      fetchAutre: nouveau.fetch,
    });
    await expect(echec).rejects.toBeInstanceOf(BasculeRefusee);
    await expect(echec).rejects.toThrow(/rien n’a changé/);
    ancien.panne = false;
    expect((await partenaire()).connexionId).toBe(ancienneConnexion);
    expect((await secrets())[SECRET_NOEUD]).toBe(ancienNoeudOs);
  });

  it('refuses to switch while a sending still waits for the old relay', async () => {
    const [ligne] = await t.owner.db
      .insert(relaisSorties)
      .values({
        id: 'sortie-fictive',
        instanceId: client.id,
        connexionId: ancienneConnexion,
        type: 'message',
        corps: {},
        creeLe: new Date(),
        // Retried later: the last pass leaves it in the outbox.
        prochainEssai: new Date(Date.now() + 3_600_000),
      })
      .returning();
    expect(ligne).toBeDefined();
    await expect(
      basculerRelais(t.app.db, client, depsAncien, 'marc', { fetchAutre: nouveau.fetch }),
    ).rejects.toThrow(/1 envoi\(s\) attendent/);
    expect((await partenaire()).connexionId).toBe(ancienneConnexion);
    await t.owner.db.delete(relaisSorties).where(eq(relaisSorties.id, 'sortie-fictive'));
  });

  it('collects what waits on the old relay, then keeps the whole history on the same partner', async () => {
    await dire(alpesAncien, ancienneConnexion, 'Dernier mot sur l’ancien relais');
    const avant = await partenaire();
    const res = await basculerRelais(t.app.db, client, depsAncien, 'marc', {
      fetchAutre: nouveau.fetch,
    });
    expect(res).toMatchObject({ urlCourante: nouveau.url, urlAutre: ancien.url });

    const apres = await partenaire();
    expect(apres.id).toBe(partenaireId);
    expect(apres.nom).toBe(avant.nom);
    expect(apres.connexionId).not.toBe(ancienneConnexion);
    expect(apres.connexionId).toBe((await alpesNouveau.connexions())[0]?.id);
    expect(apres.noeudId).toBe((await alpesNouveau.moi()).id);
    // The last word was read before leaving; the history and the mission are still there.
    expect(await sujets()).toEqual([
      'Avant la bascule',
      'Pendant la préparation',
      'Dernier mot sur l’ancien relais',
    ]);
    expect((await mission(missionId)).partenaireId).toBe(partenaireId);
    // The identity in service is now the new one; the old one is kept for the way back.
    const s = await secrets();
    expect(s[SECRET_NOEUD]).not.toBe(ancienNoeudOs);
    expect(s.RELAIS_AUTRE_NOEUD).toBe(ancienNoeudOs);
    expect(s.RELAIS_AUTRE_CONNEXION).toBe(ancienneConnexion);
    expect(await etatBascule(t.app.db, client, depsNouveau)).toMatchObject({
      etat: 'essai',
      urlAutre: ancien.url,
    });
  });

  it('exchanges in both directions on the new relay, and answers the old mission there', async () => {
    const p = await partenaire();
    await dire(alpesNouveau, p.connexionId, 'Premier mot sur le nouveau relais');
    await alpesNouveau.envoyer({
      connexion: p.connexionId,
      type: 'etat',
      corps: etat({ mission: missionId, etat: 'completed', message: 'Voici le résultat.' }),
    });
    await tourPartenaires(t.app.db, client, depsNouveau);
    expect((await sujets()).at(-1)).toBe('Premier mot sur le nouveau relais');
    expect((await mission(missionId)).etat).toBe('completed');
    // The acceptance notice of the new relay did not create a second partner.
    expect(await partenaire()).toMatchObject({ id: partenaireId });

    await ecrire('Réponse par le nouveau relais');
    await tourPartenaires(t.app.db, client, depsNouveau);
    const recus = await boite(alpesNouveau);
    expect(recus.map((e) => e.type)).toEqual(['message']);
    // Nothing went to the old relay.
    expect(await boite(alpesAncien)).toEqual([]);
  });

  it('goes back to the old relay as it was, then forward again', async () => {
    const res = await basculerRelais(t.app.db, client, depsNouveau, 'marc', {
      fetchAutre: ancien.fetch,
    });
    expect(res).toMatchObject({ urlCourante: ancien.url, urlAutre: nouveau.url });
    expect(await partenaire()).toMatchObject({ id: partenaireId, connexionId: ancienneConnexion });
    expect((await secrets())[SECRET_NOEUD]).toBe(ancienNoeudOs);

    await dire(alpesAncien, ancienneConnexion, 'De retour sur l’ancien relais');
    await tourPartenaires(t.app.db, client, depsAncien);
    expect((await sujets()).at(-1)).toBe('De retour sur l’ancien relais');

    await basculerRelais(t.app.db, client, depsAncien, 'marc', { fetchAutre: nouveau.fetch });
    expect((await partenaire()).connexionId).not.toBe(ancienneConnexion);
  });

  it('refuses to switch when the server address is not the one of the identity in service', async () => {
    await expect(
      basculerRelais(t.app.db, client, depsAncien, 'marc', { fetchAutre: nouveau.fetch }),
    ).rejects.toThrow(/RELAIS_URL/);
  });

  it('cuts the old link only when finalised, and then keeps nothing of it', async () => {
    await expect(
      finaliserBascule(t.app.db, client, { ...depsNouveau, realWrites: false }, 'marc'),
    ).rejects.toThrow(/Écritures réelles désactivées/);
    expect(await ancienneLiaison()).toBe(true);

    await finaliserBascule(t.app.db, client, depsNouveau, 'marc', ancien.fetch);
    expect(await ancienneLiaison()).toBe(false);
    const s = await secrets();
    expect(s.RELAIS_AUTRE_URL).toBeUndefined();
    expect(s.RELAIS_AUTRE_SECRET).toBeUndefined();
    expect(s[SECRET_CLE]).toBeDefined();
    expect(await etatBascule(t.app.db, client, depsNouveau)).toMatchObject({ etat: 'aucune' });
    await expect(finaliserBascule(t.app.db, client, depsNouveau, 'marc')).rejects.toThrow(
      /Rien à finaliser/,
    );
    // Still working on the new relay.
    const p = await partenaire();
    await dire(alpesNouveau, p.connexionId, 'Après la finalisation');
    await tourPartenaires(t.app.db, client, depsNouveau);
    expect((await sujets()).at(-1)).toBe('Après la finalisation');
  });

  const ancienneLiaison = async () =>
    (await alpesAncien.connexions()).some((c) => c.id === ancienneConnexion);
});

describe('Partenaires : abandonner une préparation de bascule', () => {
  let t: TestApp;
  let secretsDir: string;
  let ancien: ReturnType<typeof relaisSimule>;
  let nouveau: ReturnType<typeof relaisSimule>;
  let client: Instance;
  let deps: RelaisDeps;

  beforeAll(async () => {
    t = await setupTestApp();
    secretsDir = await mkdtemp(path.join(tmpdir(), 'simatis-bascule-abandon-'));
    client = await createInstance(t.owner.db, {
      slug: 'client-fictif',
      nom: 'Client fictif',
      type: 'mandat',
      config: { ecrituresReelles: true },
    });
    ancien = relaisSimule({ url: 'https://relais-ancien.test' });
    nouveau = relaisSimule({ url: 'https://relais-nouveau.test' });
    deps = { url: ancien.url, secretsDir, realWrites: true, fetch: ancien.fetch };
    const alpes = creerClient({ url: ancien.url, fetch: ancien.fetch });
    await alpes.inscrire({ nom: 'Alpes OS · Essai', cle_inscription: 'cle-de-test' });
    await rejoindre(t.app.db, client, (await alpes.inviter()).lien, deps, 'test');
  });

  afterAll(async () => {
    await rm(secretsDir, { recursive: true, force: true });
    await t.drop();
  });

  it('empties the slot and leaves the service as it was', async () => {
    await expect(abandonnerPreparation(t.app.db, client, deps, 'marc')).rejects.toThrow(
      /Aucune préparation/,
    );
    const avant = (await loadInstanceSecrets(secretsDir, client.slug))[SECRET_NOEUD];
    await preparerBascule(
      t.app.db,
      client,
      deps,
      { url: nouveau.url, cleInscription: 'cle-de-test', fetch: nouveau.fetch },
      'marc',
    );
    expect(nouveau.noeuds.size).toBe(1);
    await abandonnerPreparation(t.app.db, client, deps, 'marc', nouveau.fetch);
    expect(nouveau.noeuds.size).toBe(0);
    expect(await etatBascule(t.app.db, client, deps)).toMatchObject({ etat: 'aucune' });
    expect((await loadInstanceSecrets(secretsDir, client.slug))[SECRET_NOEUD]).toBe(avant);
    expect(
      (await withInstance(t.app.db, client.id, (tx) => tx.select().from(partenaires)))[0],
    ).toBeDefined();
  });
});
