/* eslint-disable @typescript-eslint/require-await -- Les doublures conservent les interfaces asynchrones des services. */
import { describe, expect, it } from 'vitest';
import { BibliothequeAutis } from './bibliotheque.js';
import { ErreurAPI, type Audio, type Brouillon, type Note } from './types.js';
import type { Stockage } from './stockage.js';
class Memoire implements Stockage {
  n = new Map<string, Brouillon>();
  a = new Map<string, Audio>();
  async notes() {
    return [...this.n.values()].map((n) => structuredClone(n));
  }
  async sauver(n: Brouillon) {
    this.n.set(n.id, structuredClone(n));
  }
  async audio() {
    return [...this.a.values()];
  }
  async piece(n: Brouillon, a: Audio) {
    await this.sauver(n);
    this.a.set(a.cle, a);
  }
  async supprimer(id: string) {
    this.n.delete(id);
    for (const [cle, a] of this.a) if (a.note === id) this.a.delete(cle);
  }
  async retirer(cle: string) {
    this.a.delete(cle);
  }
}
function serveur() {
  let disponible = true;
  const notes = new Map<string, Note>();
  const morceaux: string[] = [];
  let envois = 0;
  // Ce qui passe réellement sur le réseau : les notes entières demandées, appel par appel.
  const telecharges: string[][] = [];
  const version = (n: Note) => JSON.stringify(n);
  const appeler = async <T>(url: string, options: RequestInit = {}): Promise<T> => {
    if (!disponible) throw new TypeError('Hors ligne');
    if (url === '/dossiers') return { revision: 0, dossiers: [] } as T;
    if (url === '/etat') return { transcription: true, cerveau: true } as T;
    if (url === '/notes/versions')
      return [...notes.values()].map((n) => ({ id: n.id, version: version(n) })) as T;
    if (url === '/notes/lire') {
      const { ids } = JSON.parse(options.body as string) as { ids: string[] };
      telecharges.push(ids);
      return [...notes.values()]
        .filter((n) => ids.includes(n.id))
        .map((n) => ({ ...structuredClone(n), version: version(n) })) as T;
    }
    const id = url.split('/')[2]!;
    const n = notes.get(id);
    if (options.method === 'PUT') {
      const corps = JSON.parse(options.body as string) as {
        titre: string;
        texte: string;
        revision: number;
      };
      if ((n?.revision ?? 0) !== corps.revision) throw new ErreurAPI('Conflit', 409);
      const valeur: Note = {
        id,
        ...corps,
        revision: corps.revision + 1,
        creeLe: new Date().toISOString(),
        modifieLe: new Date().toISOString(),
        archive: false,
        termine: true,
        morceaux: [],
        envoi: null,
      };
      notes.set(id, valeur);
      return structuredClone(valeur) as T;
    }
    if (url.includes('/morceaux/')) {
      morceaux.push(url);
      n!.morceaux.push({ rang: Number(url.split('/').at(-1)), etat: 'attente', texte: '' });
      return n as T;
    }
    if (url.endsWith('/terminer')) {
      n!.termine = true;
      return n as T;
    }
    if (url.endsWith('/envoi')) {
      envois++;
      n!.envoi = { etat: 'attente', empreinte: 'fictive' };
      return n as T;
    }
    throw new Error(url);
  };
  return {
    appeler,
    notes,
    morceaux,
    telecharges,
    ajouter: (id: string, texte: string) =>
      notes.set(id, {
        id,
        titre: id,
        texte,
        revision: 1,
        creeLe: '2026-12-01',
        modifieLe: '2026-12-01',
        archive: false,
        termine: true,
        morceaux: [],
        envoi: null,
      }),
    get envois() {
      return envois;
    },
    panne: () => {
      disponible = false;
    },
    retour: () => {
      disponible = true;
    },
  };
}
describe('synchronisation Autis', () => {
  it('conserve une note écrite hors connexion et la transmet au retour du réseau sans envoi au cerveau', async () => {
    const stockage = new Memoire();
    const s = serveur();
    s.panne();
    const b = new BibliothequeAutis(stockage, () => {}, s.appeler);
    const id = await b.nouvelle();
    b.modifier(id, { titre: 'Idée fictive', texte: 'Mon brouillon.' });
    await b.sauver();
    expect((await stockage.notes())[0]?.texte).toBe('Mon brouillon.');
    expect(b.connecte).toBe(false);
    s.retour();
    await b.synchroniser();
    expect(s.notes.get(id)?.texte).toBe('Mon brouillon.');
    expect(b.notes.get(id)?.local).toBeFalsy();
    expect(s.envois).toBe(0);
    await b.envoyer(id);
    expect(s.envois).toBe(1);
  });
  it('récupère les morceaux après fermeture du navigateur et les envoie dans l’ordre', async () => {
    const stockage = new Memoire();
    const s = serveur();
    s.panne();
    const b = new BibliothequeAutis(stockage, () => {}, s.appeler);
    const id = await b.nouvelle();
    await b.debut(id);
    await b.piece(id, new Blob(['a'], { type: 'audio/mp4' }));
    await b.piece(id, new Blob(['b'], { type: 'audio/mp4' }));
    await b.sauver();
    expect((await stockage.audio()).length).toBe(2);
    s.retour();
    const reprise = new BibliothequeAutis(stockage, () => {}, s.appeler);
    await reprise.charger();
    expect(s.morceaux.map((url) => url.split('/').at(-1))).toEqual(['0', '1']);
    expect(await stockage.audio()).toHaveLength(0);
    expect(reprise.notes.get(id)?.capture).toBeUndefined();
    expect(reprise.message).toContain('interrompue');
  });
  it('préserve le brouillon lors d’une modification concurrente et permet de le copier en nouvelle note', async () => {
    const stockage = new Memoire();
    const s = serveur();
    const b = new BibliothequeAutis(stockage, () => {}, s.appeler);
    const id = await b.nouvelle();
    await b.sauver();
    s.notes.get(id)!.revision++;
    b.modifier(id, { titre: 'Démo', texte: 'Correction locale' });
    await b.sauver();
    expect(b.notes.get(id)?.conflit).toBe(true);
    expect(b.notes.get(id)?.texte).toBe('Correction locale');
    await expect(b.envoyer(id)).rejects.toThrow('sauvegardée');
    const copie = await b.dupliquer(id);
    await b.sauver();
    expect(s.notes.get(copie)?.texte).toBe('Correction locale');
  });
  it('ne télécharge que les notes nouvelles ou modifiées', async () => {
    const s = serveur();
    s.ajouter('a', 'Texte A');
    s.ajouter('b', 'Texte B');
    const b = new BibliothequeAutis(new Memoire(), () => {}, s.appeler);
    await b.synchroniser();
    await b.synchroniser();
    expect(s.telecharges).toEqual([['a', 'b']]);
    s.notes.get('b')!.texte = 'Texte B corrigé';
    await b.synchroniser();
    await b.synchroniser();
    expect(s.telecharges).toEqual([['a', 'b'], ['b']]);
    expect(b.notes.get('b')?.texte).toBe('Texte B corrigé');
    s.notes.delete('a');
    await b.synchroniser();
    expect([...b.notes.keys()]).toEqual(['b']);
    expect(s.telecharges).toHaveLength(2);
  });
  it('repart des notes gardées sur l’appareil sans les retélécharger', async () => {
    const s = serveur();
    s.ajouter('a', 'Texte A');
    const stockage = new Memoire();
    await new BibliothequeAutis(stockage, () => {}, s.appeler).synchroniser();
    const reprise = new BibliothequeAutis(stockage, () => {}, s.appeler);
    await reprise.charger();
    expect(reprise.notes.get('a')?.texte).toBe('Texte A');
    expect(s.telecharges).toEqual([['a']]);
  });
  it('suit la transcription pendant une dictée, sans la redemander quand rien ne change', async () => {
    const s = serveur();
    const b = new BibliothequeAutis(new Memoire(), () => {}, s.appeler);
    const id = await b.nouvelle('session');
    await b.debut(id);
    await b.piece(id, new Blob(['a'], { type: 'audio/mp4' }));
    await b.sauver();
    await b.synchroniser();
    const avant = s.telecharges.length;
    await b.synchroniser();
    await b.synchroniser();
    expect(s.telecharges).toHaveLength(avant);
    Object.assign(s.notes.get(id)!.morceaux[0]!, { etat: 'pret', texte: 'Texte entendu' });
    await b.synchroniser();
    expect(s.telecharges).toHaveLength(avant + 1);
    expect(b.notes.get(id)?.morceaux[0]?.texte).toBe('Texte entendu');
    expect(b.notes.get(id)?.capture).toBeDefined();
    // À la fin, le texte assemblé par le serveur doit bien arriver.
    await b.fin(id);
    s.notes.get(id)!.texte = 'Texte entendu';
    await b.synchroniser();
    expect(b.notes.get(id)?.texte).toBe('Texte entendu');
  });
  it('rend la version du serveur à la note d’origine quand un conflit est copié', async () => {
    const s = serveur();
    s.ajouter('a', 'Texte initial');
    const b = new BibliothequeAutis(new Memoire(), () => {}, s.appeler);
    await b.synchroniser();
    Object.assign(s.notes.get('a')!, { texte: 'Correction du téléphone', revision: 2 });
    b.modifier('a', { titre: 'a', texte: 'Correction du Mac' });
    await b.sauver();
    await b.synchroniser();
    expect(b.notes.get('a')?.conflit).toBe(true);
    await b.dupliquer('a');
    await b.sauver();
    expect(b.notes.get('a')?.texte).toBe('Correction du téléphone');
  });
});
