import { api, ErreurAPI, json, type Brouillon, type EtatServeur, type Note } from './types.js';
import type { Stockage } from './stockage.js';
type Appel = typeof api;
export class BibliothequeAutis {
  notes = new Map<string, Brouillon>();
  serveur: EtatServeur | null = null;
  connecte = false;
  message = '';
  private synchronisation: Promise<void> | null = null;
  private ecriture: Promise<void> = Promise.resolve();
  constructor(
    private stockage: Stockage,
    private notifier: () => void,
    private appeler: Appel = api,
  ) {}
  private enregistrer(n: Brouillon) {
    this.notes.set(n.id, n);
    this.ecriture = this.ecriture.then(() => this.stockage.sauver(n));
    this.notifier();
    return this.ecriture;
  }
  async charger() {
    for (const n of await this.stockage.notes()) {
      if (n.capture && !n.capture.terminee) {
        n.capture.terminee = true;
        this.message =
          'Une dictée interrompue a été retrouvée. Les morceaux sauvegardés vont être récupérés.';
        await this.stockage.sauver(n);
      }
      this.notes.set(n.id, n);
    }
    this.notifier();
    await this.synchroniser();
  }
  async nouvelle(nature?: 'idee' | 'reunion') {
    const maintenant = new Date().toISOString();
    const n: Brouillon = {
      id: crypto.randomUUID(),
      nature,
      titre: nature
        ? `${nature === 'reunion' ? 'Réunion' : 'Idée'} du ${new Date().toLocaleDateString('fr-FR')}`
        : '',
      texte: '',
      revision: 0,
      creeLe: maintenant,
      modifieLe: maintenant,
      archive: false,
      termine: true,
      morceaux: [],
      envoi: null,
      local: true,
    };
    await this.enregistrer(n);
    return n.id;
  }
  modifier(id: string, changements: Pick<Note, 'titre' | 'texte'>) {
    const n = this.notes.get(id);
    if (!n) return;
    void this.enregistrer({
      ...n,
      ...changements,
      local: true,
      modifieLe: new Date().toISOString(),
    }).catch(() => {
      this.message =
        'La sauvegarde locale a échoué. Gardez cette fenêtre ouverte et copiez votre texte.';
      this.notifier();
    });
  }
  async debut(id: string) {
    const n = this.notes.get(id)!;
    await this.enregistrer({ ...n, capture: { nombre: 0, terminee: false } });
  }
  async piece(id: string, son: Blob) {
    const n = this.notes.get(id)!;
    const rang = n.capture!.nombre;
    const suivant = { ...n, capture: { nombre: rang + 1, terminee: false } };
    this.notes.set(id, suivant);
    this.ecriture = this.ecriture.then(() =>
      this.stockage.piece(suivant, { cle: `${id}:${rang}`, note: id, rang, son }),
    );
    await this.ecriture;
    this.notifier();
    void this.synchroniser();
  }
  async fin(id: string) {
    const n = this.notes.get(id)!;
    await this.enregistrer({ ...n, capture: { ...n.capture!, terminee: true } });
    await this.synchroniser();
  }
  async sauver() {
    await this.ecriture;
    await this.synchroniser();
  }
  synchroniser(): Promise<void> {
    if (this.synchronisation) return this.synchronisation;
    this.synchronisation = this.passer().finally(() => {
      this.synchronisation = null;
    });
    return this.synchronisation;
  }
  private async passer() {
    try {
      await this.ecriture;
      this.serveur = await this.appeler<EtatServeur>('/etat');
      for (const original of [...this.notes.values()]) {
        const n = this.notes.get(original.id)!;
        if (!n.local || n.conflit) continue;
        try {
          const retour = await this.appeler<Note>(`/notes/${n.id}`, {
            ...json({ titre: n.titre, texte: n.texte, revision: n.revision, nature: n.nature }),
            method: 'PUT',
          });
          const actuel = this.notes.get(n.id)!;
          const change = actuel.titre !== n.titre || actuel.texte !== n.texte;
          await this.enregistrer({
            ...retour,
            ...(actuel.capture ? { capture: actuel.capture } : {}),
            ...(change
              ? { titre: actuel.titre, texte: actuel.texte, local: true }
              : { local: false }),
          });
        } catch (e) {
          if (e instanceof ErreurAPI && e.statut === 409) {
            await this.enregistrer({ ...this.notes.get(n.id)!, conflit: true });
            this.message =
              'Une note a changé ailleurs. Votre brouillon est conservé sur cet appareil.';
          } else throw e;
        }
      }
      for (const morceau of (await this.stockage.audio()).sort(
        (a, b) => a.note.localeCompare(b.note) || a.rang - b.rang,
      )) {
        const n = this.notes.get(morceau.note);
        if (!n || n.local || n.conflit) continue;
        await this.appeler<Note>(`/notes/${morceau.note}/morceaux/${morceau.rang}`, {
          method: 'POST',
          headers: { 'Content-Type': morceau.son.type || 'audio/mp4' },
          body: morceau.son,
        });
        await this.stockage.retirer(morceau.cle);
      }
      for (const n of this.notes.values()) {
        if (!n.capture?.terminee || n.local || n.conflit) continue;
        const retour = await this.appeler<Note>(
          `/notes/${n.id}/terminer`,
          json({ nombre: n.capture.nombre }),
        );
        await this.enregistrer(retour);
      }
      const distantes = await this.appeler<Note[]>('/notes');
      for (const n of distantes) {
        const local = this.notes.get(n.id);
        if (local?.local || local?.conflit || local?.capture) {
          await this.enregistrer({ ...local, morceaux: n.morceaux, envoi: n.envoi });
        } else await this.enregistrer(n);
      }
      this.connecte = true;
    } catch (e) {
      this.connecte = false;
      if (e instanceof ErreurAPI && e.statut !== 503) this.message = e.message;
    }
    this.notifier();
  }
  async envoyer(id: string) {
    await this.sauver();
    const n = this.notes.get(id)!;
    if (n.local || n.conflit || !this.connecte)
      throw new Error('La note doit être sauvegardée sur le serveur avant son envoi.');
    const retour = await this.appeler<Note>(
      `/notes/${id}/envoi`,
      json({ confirmer: true, revision: n.revision }),
    );
    await this.enregistrer(retour);
  }
  async action(id: string, action: 'reprendre' | 'archive' | 'relecture', archive = true) {
    if (action === 'relecture' && (this.notes.get(id)?.local || this.notes.get(id)?.conflit))
      throw new Error('Enregistrez la dernière version de la note avant la relecture.');
    const retour = await this.appeler<Note>(
      `/notes/${id}/${action}`,
      json(
        action === 'archive'
          ? { archive }
          : action === 'relecture'
            ? { revision: this.notes.get(id)!.revision }
            : {},
      ),
    );
    await this.enregistrer(retour);
  }
  async dupliquer(id: string) {
    const n = this.notes.get(id)!;
    const nouveau = await this.nouvelle();
    await this.enregistrer({ ...this.notes.get(nouveau)!, titre: n.titre, texte: n.texte });
    await this.enregistrer({ ...n, local: false, conflit: false });
    return nouveau;
  }
}
