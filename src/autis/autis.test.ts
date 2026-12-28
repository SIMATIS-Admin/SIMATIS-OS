/* eslint-disable @typescript-eslint/require-await -- Les doublures conservent les interfaces asynchrones des services. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { NotesAutis } from './store.js';
import { TravailleurAutis } from './worker.js';
import { registerAutisRoutes } from './routes.js';
import { registerOriginGuard } from '../origin-guard.js';

const ID = 'b7216363-b54c-48af-a312-144c96586684';
let dossier: string;
let notes: NotesAutis;
beforeEach(async () => {
  dossier = await mkdtemp(path.join(tmpdir(), 'autis-test-'));
  notes = new NotesAutis(dossier);
});
afterEach(async () => {
  await rm(dossier, { recursive: true, force: true });
});

// Faux moteur : le « son » fictif est directement le texte entendu.
const ecouter = (sons: { audio: Buffer }[]) => sons.map((s) => s.audio.toString()).join(' ');

describe('notes durables et transcription', () => {
  it('conserve le brouillon et le son après un redémarrage, sans dupliquer un morceau renvoyé', async () => {
    await notes.sauver(ID, 'Note de démonstration', '', 0);
    await notes.ajouterAudio(ID, 0, 'audio/mp4', Buffer.from('son fictif'));
    await notes.ajouterAudio(ID, 0, 'audio/mp4', Buffer.from('son fictif'));
    const autre = new NotesAutis(dossier);
    expect((await autre.lire(ID)).morceaux).toHaveLength(1);
    expect(await readFile(autre.audio(ID, 0), 'utf8')).toBe('son fictif');
    await expect(
      notes.ajouterAudio(ID, 0, 'audio/mp4', Buffer.from('autre')),
    ).rejects.toMatchObject({ statut: 409 });
  });
  it('refuse la perte d’une modification faite sur un autre appareil', async () => {
    await notes.sauver(ID, 'Titre', 'Texte conservé', 0);
    await expect(notes.sauver(ID, 'Titre', 'Ancienne version', 0)).rejects.toMatchObject({
      statut: 409,
    });
    expect((await notes.lire(ID)).texte).toBe('Texte conservé');
    await expect(notes.ajouterAudio(ID, 0, 'audio/mp4', Buffer.from('son'))).rejects.toMatchObject({
      statut: 409,
    });
  });
  it('reprend le travail interrompu et assemble les morceaux dans leur ordre', async () => {
    await notes.sauver(ID, 'Démo', '', 0);
    await notes.ajouterAudio(ID, 0, 'audio/mp4', Buffer.from('a'));
    await notes.ajouterAudio(ID, 1, 'audio/mp4', Buffer.from('b'));
    await notes.terminer(ID, 2);
    await notes.modifier(ID, (n) => ({
      ...n!,
      morceaux: n!.morceaux.map((m) => ({ ...m, etat: 'en_cours' })),
    }));
    const w = new TravailleurAutis(notes, async (sons) => ecouter(sons).toUpperCase(), null);
    await w.reprendre();
    await w.passer();
    expect((await notes.lire(ID)).texte).toBe('A B');
    await expect(notes.ajouterAudio(ID, 2, 'audio/mp4', Buffer.from('c'))).rejects.toMatchObject({
      statut: 409,
    });
    await notes.sauver(ID, 'Démo', 'Texte corrigé', (await notes.lire(ID)).revision);
    await w.passer();
    expect((await notes.lire(ID)).texte).toBe('Texte corrigé');
  });
  it('transcrit ensemble jusqu’à trois morceaux en attente, sans dépasser la fenêtre du moteur', async () => {
    await notes.sauver(ID, 'Démo', '', 0);
    for (const [rang, son] of ['un', 'deux', 'trois', 'quatre'].entries())
      await notes.ajouterAudio(ID, rang, 'audio/mp4', Buffer.from(son));
    const lots: number[] = [];
    const w = new TravailleurAutis(
      notes,
      async (sons) => {
        lots.push(sons.length);
        return ecouter(sons);
      },
      null,
    );
    await w.passer();
    await w.passer();
    expect(lots).toEqual([3, 1]);
    const n = await notes.lire(ID);
    expect(n.morceaux.every((m) => m.etat === 'pret')).toBe(true);
    expect(n.texte).toBe('un deux trois\n\nquatre');
  });
  it('ne regroupe que des morceaux qui se suivent', async () => {
    await notes.sauver(ID, 'Démo', '', 0);
    for (const [rang, son] of ['un', 'deux', 'trois'].entries())
      await notes.ajouterAudio(ID, rang, 'audio/mp4', Buffer.from(son));
    await notes.modifier(ID, (n) => ({
      ...n!,
      morceaux: n!.morceaux.map((m) =>
        m.rang === 1 ? { ...m, etat: 'pret' as const, texte: 'deux' } : m,
      ),
    }));
    const w = new TravailleurAutis(notes, async (sons) => ecouter(sons), null);
    await w.passer();
    expect((await notes.lire(ID)).morceaux.map((m) => m.etat)).toEqual(['pret', 'pret', 'attente']);
    await w.passer();
    expect((await notes.lire(ID)).texte).toBe('un\n\ndeux\n\ntrois');
  });
  it('isole le morceau illisible d’un lot sans perdre ses voisins', async () => {
    await notes.sauver(ID, 'Démo', '', 0);
    for (const [rang, son] of ['un', 'illisible', 'trois'].entries())
      await notes.ajouterAudio(ID, rang, 'audio/mp4', Buffer.from(son));
    const w = new TravailleurAutis(
      notes,
      async (sons) => {
        if (ecouter(sons).includes('illisible')) throw new Error('son abîmé');
        return ecouter(sons);
      },
      null,
    );
    await w.passer();
    const n = await notes.lire(ID);
    expect(n.morceaux.map((m) => m.etat)).toEqual(['pret', 'echec', 'pret']);
    expect(n.texte).toBe('un\n\ntrois');
  });
  it('garde le son lors d’une erreur de transcription et n’envoie rien spontanément', async () => {
    await notes.sauver(ID, 'Démo', '', 0);
    await notes.ajouterAudio(ID, 0, 'audio/mp4', Buffer.from('a'));
    await notes.terminer(ID, 1);
    let exports = 0;
    const w = new TravailleurAutis(
      notes,
      async () => {
        throw new Error('moteur arrêté');
      },
      async () => {
        exports++;
        return 'note.md';
      },
    );
    await w.passer();
    expect((await notes.lire(ID)).morceaux[0]?.etat).toBe('echec');
    expect(exports).toBe(0);
    expect(await readFile(notes.audio(ID, 0), 'utf8')).toBe('a');
  });
  it('envoie une seule fois après une demande et conserve le texte après un échec', async () => {
    await notes.sauver(ID, 'Démo', 'Texte relu', 0);
    await notes.envoyer(ID, 1);
    let exports = 0;
    const w = new TravailleurAutis(notes, null, async (n) => {
      exports++;
      expect(n.envoi?.texte).toBe('Texte relu');
      return 'brain/inbox/demo.md';
    });
    await w.passer();
    await notes.envoyer(ID, 1);
    await w.passer();
    expect(exports).toBe(1);
    expect((await notes.lire(ID)).envoi?.etat).toBe('envoye');
    await notes.sauver(ID, 'Démo', 'Texte mis à jour', 1);
    await notes.envoyer(ID, 2);
    const panne = new TravailleurAutis(notes, null, async () => {
      throw new Error('réseau');
    });
    await panne.passer();
    expect((await notes.lire(ID)).envoi?.etat).toBe('echec');
    expect((await notes.lire(ID)).texte).toBe('Texte mis à jour');
  });
  it('ne ferme pas une prise incomplète et conserve une archive récupérable', async () => {
    await notes.sauver(ID, 'Démo', '', 0);
    await notes.ajouterAudio(ID, 0, 'audio/mp4', Buffer.from('a'));
    await expect(notes.terminer(ID, 2)).rejects.toMatchObject({ statut: 409 });
    await notes.modifier(ID, (n) => ({ ...n!, archive: true }));
    expect((await notes.liste())[0]?.archive).toBe(true);
    await expect(notes.lire('../../secret')).rejects.toBeDefined();
  });
});

describe('API privée Autis', () => {
  it('protège les écritures, exige le bouton de confirmation et ne cache aucune note', async () => {
    const a = Fastify();
    registerOriginGuard(a);
    registerAutisRoutes(a, notes, () => ({ transcription: true, cerveau: true }));
    const url = `/api/autis/notes/${ID}`;
    const payload = { titre: 'Démo', texte: 'Note', revision: 0 };
    expect(
      (
        await a.inject({
          method: 'PUT',
          url,
          headers: { origin: 'https://ailleurs.test' },
          payload,
        })
      ).statusCode,
    ).toBe(403);
    expect((await a.inject({ method: 'PUT', url, payload })).statusCode).toBe(200);
    expect(
      (await a.inject({ method: 'POST', url: `${url}/envoi`, payload: { revision: 1 } }))
        .statusCode,
    ).toBe(400);
    const envoi = await a.inject({
      method: 'POST',
      url: `${url}/envoi`,
      payload: { revision: 1, confirmer: true },
    });
    expect(envoi.statusCode).toBe(200);
    expect(envoi.headers['cache-control']).toBe('no-store');
    expect(
      (await a.inject({ method: 'POST', url: `${url}/archive`, payload: { archive: true } })).json<{
        archive: boolean;
      }>().archive,
    ).toBe(true);
    await a.close();
  });
  it('annonce la version de chaque note et ne rend que les notes demandées', async () => {
    const AUTRE = 'c7216363-b54c-48af-a312-144c96586684';
    const a = Fastify();
    registerAutisRoutes(a, notes, () => ({ transcription: true, cerveau: false }));
    await notes.sauver(ID, 'Démo', 'Texte fictif', 0);
    await notes.sauver(AUTRE, 'Autre', 'Autre texte fictif', 0);
    type Version = { id: string; version: string };
    const versions = async () =>
      new Map(
        (await a.inject('/api/autis/notes/versions'))
          .json<Version[]>()
          .map((n) => [n.id, n.version]),
      );
    const lire = (ids: string[]) =>
      a.inject({ method: 'POST', url: '/api/autis/notes/lire', payload: { ids } });
    const avant = await versions();
    expect([...avant.keys()].sort()).toEqual([ID, AUTRE].sort());
    expect((await a.inject('/api/autis/notes/versions')).body).not.toContain('Texte fictif');
    expect(await versions()).toEqual(avant);
    // Un changement sans nouvelle révision, comme une transcription en cours, doit aussi se voir.
    await notes.modifier(ID, (n) => ({ ...n!, dossierId: AUTRE }));
    const apres = await versions();
    expect(apres.get(ID)).not.toBe(avant.get(ID));
    expect(apres.get(AUTRE)).toBe(avant.get(AUTRE));
    const lues = (await lire([ID])).json<(Version & { texte: string })[]>();
    expect(lues).toHaveLength(1);
    expect(lues[0]).toMatchObject({ id: ID, texte: 'Texte fictif', version: apres.get(ID) });
    // Supprimée entre les deux demandes : elle est simplement absente.
    await notes.supprimer(ID, 1);
    expect((await lire([ID, AUTRE])).json<Version[]>().map((n) => n.id)).toEqual([AUTRE]);
    expect((await lire(['../secret'])).statusCode).toBe(400);
    await a.close();
  });
  it('refuse l’export lorsque le verrou serveur est fermé et borne l’audio', async () => {
    const a = Fastify();
    registerAutisRoutes(a, notes, () => ({ transcription: false, cerveau: false }));
    await notes.sauver(ID, 'Démo', '', 0);
    const url = `/api/autis/notes/${ID}`;
    expect(
      (
        await a.inject({
          method: 'POST',
          url: `${url}/envoi`,
          payload: { revision: 1, confirmer: true },
        })
      ).statusCode,
    ).toBe(503);
    expect(
      (
        await a.inject({
          method: 'POST',
          url: `${url}/morceaux/0`,
          headers: { 'content-type': 'audio/mp4' },
          payload: Buffer.alloc(12_000_001),
        })
      ).statusCode,
    ).toBe(413);
    await a.close();
  });
});

describe('relecture contextuelle de la note assemblée', () => {
  async function dictee() {
    notes = new NotesAutis(dossier, true);
    await notes.sauver(ID, 'Une idée fictive', '', 0);
    // Quatre morceaux : deux lots, donc un premier passage qui ne finit pas la note.
    for (const [rang, son] of ['Une', 'idée', 'fictive', 'à corriger.'].entries())
      await notes.ajouterAudio(ID, rang, 'audio/mp4', Buffer.from(son));
    await notes.terminer(ID, 4);
  }
  it('attend tous les morceaux, conserve le brut et n’envoie rien au second cerveau', async () => {
    await dictee();
    const appels: string[] = [];
    const w = new TravailleurAutis(
      notes,
      async (sons) => ecouter(sons),
      null,
      async (texte) => {
        appels.push(texte);
        return 'Une idée à corriger.';
      },
    );
    await w.passer();
    expect(appels).toEqual([]);
    await expect(notes.envoyer(ID, (await notes.lire(ID)).revision)).rejects.toMatchObject({
      statut: 409,
    });
    await w.passer();
    expect(appels).toEqual(['Une idée fictive\n\nà corriger.']);
    const n = await notes.lire(ID);
    expect(n.texte).toBe('Une idée à corriger.');
    expect(n.relecture).toEqual({ etat: 'corrige', brut: appels[0] });
    expect(n.morceaux.map((m) => m.texte)).toEqual(['Une idée fictive', '', '', 'à corriger.']);
    expect(n.envoi).toBeUndefined();
    await notes.sauver(ID, n.titre, 'Mon texte personnel.', n.revision);
    await w.passer();
    expect((await notes.lire(ID)).texte).toBe('Mon texte personnel.');
  });
  it('reprend une relecture interrompue, garde le brut en cas de panne puis accepte une nouvelle tentative', async () => {
    await dictee();
    const w = new TravailleurAutis(
      notes,
      async (sons) => ecouter(sons),
      null,
      async () => {
        throw new Error('panne privée');
      },
    );
    await w.passer();
    await w.passer();
    expect((await notes.lire(ID)).relecture?.etat).toBe('echec');
    const a = Fastify();
    registerAutisRoutes(a, notes, () => ({ transcription: true, cerveau: false, relecture: true }));
    const r = await a.inject({ method: 'POST', url: `/api/autis/notes/${ID}/reprendre` });
    expect(r.statusCode).toBe(200);
    await notes.modifier(ID, (n) => ({ ...n!, relecture: { ...n!.relecture!, etat: 'en_cours' } }));
    const reprise = new TravailleurAutis(notes, null, null, async () => 'Une idée corrigée.');
    await reprise.reprendre();
    await reprise.passer();
    expect((await notes.lire(ID)).relecture?.etat).toBe('corrige');
    expect((await notes.lire(ID)).relecture?.brut).toBe('Une idée fictive\n\nà corriger.');
    await a.close();
  });
  it('ne remplace pas une nouvelle version arrivée pendant la réponse IA', async () => {
    await dictee();
    const w = new TravailleurAutis(
      notes,
      async (sons) => ecouter(sons),
      null,
      async () => {
        await notes.modifier(ID, (n) => ({
          ...n!,
          revision: n!.revision + 1,
          texte: 'Version prioritaire.',
          relecture: { ...n!.relecture!, etat: 'manuelle' },
        }));
        return 'Réponse IA devenue ancienne.';
      },
    );
    await w.passer();
    await w.passer();
    expect((await notes.lire(ID)).texte).toBe('Version prioritaire.');
  });
});
