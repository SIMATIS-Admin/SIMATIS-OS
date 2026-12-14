import type { Audio, Brouillon } from './types.js';
export interface Stockage {
  notes(): Promise<Brouillon[]>;
  sauver(note: Brouillon): Promise<void>;
  audio(): Promise<Audio[]>;
  piece(note: Brouillon, audio: Audio): Promise<void>;
  retirer(cle: string): Promise<void>;
  supprimer(id: string): Promise<void>;
}
export class StockageLocal implements Stockage {
  private base: Promise<IDBDatabase>;
  constructor() {
    this.base = new Promise((resolve, reject) => {
      const demande = indexedDB.open('autis-notes-v1', 1);
      demande.onupgradeneeded = () => {
        demande.result.createObjectStore('notes', { keyPath: 'id' });
        demande.result.createObjectStore('audio', { keyPath: 'cle' });
      };
      demande.onsuccess = () => resolve(demande.result);
      demande.onerror = () => reject(new Error('Le stockage de cet appareil est indisponible.'));
      demande.onblocked = () =>
        reject(new Error('Fermez les autres fenêtres Autis puis réessayez.'));
    });
  }
  private async lire<T>(nom: string): Promise<T[]> {
    const db = await this.base;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(nom, 'readonly');
      const requete = tx.objectStore(nom).getAll();
      tx.oncomplete = () => resolve(requete.result as T[]);
      tx.onerror = () => reject(tx.error ?? new Error('La sauvegarde locale a été interrompue.'));
    });
  }
  private async ecrire(noms: string[], action: (tx: IDBTransaction) => void): Promise<void> {
    const db = await this.base;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(noms, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('La sauvegarde locale a été interrompue.'));
      tx.onabort = () => reject(tx.error ?? new Error('La sauvegarde locale a été interrompue.'));
      action(tx);
    });
  }
  notes() {
    return this.lire<Brouillon>('notes');
  }
  audio() {
    return this.lire<Audio>('audio');
  }
  sauver(note: Brouillon) {
    return this.ecrire(['notes'], (tx) => {
      tx.objectStore('notes').put(note);
    });
  }
  piece(note: Brouillon, audio: Audio) {
    return this.ecrire(['notes', 'audio'], (tx) => {
      tx.objectStore('notes').put(note);
      tx.objectStore('audio').put(audio);
    });
  }
  retirer(cle: string) {
    return this.ecrire(['audio'], (tx) => {
      tx.objectStore('audio').delete(cle);
    });
  }
  supprimer(id: string) {
    return this.ecrire(['notes', 'audio'], (tx) => {
      tx.objectStore('notes').delete(id);
      const curseur = tx.objectStore('audio').openCursor();
      curseur.onsuccess = () => {
        const c = curseur.result;
        if (!c) return;
        if ((c.value as Audio).note === id) c.delete();
        c.continue();
      };
    });
  }
}
