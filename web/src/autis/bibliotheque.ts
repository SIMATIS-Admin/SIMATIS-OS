import {
  api,
  ErreurAPI,
  json,
  type Brouillon,
  type EtatServeur,
  type FicheAutis,
  type Note,
} from './types.js';
import type { DossiersAutis } from './types.js';
import type { Stockage } from './stockage.js';
type Appel = typeof api;
export class BibliothequeAutis {
  notes = new Map<string, Brouillon>();
  dossiers: DossiersAutis = { revision: 0, dossiers: [] };
  serveur: EtatServeur | null = null;
  get nomAccueil() {
    return this.dossiers.nomAccueil ?? 'À trier';
  }
  connecte = false;
  message = '';
  private synchronisation: Promise<void> | null = null;
  // Versions dont seuls la transcription et l'envoi ont été repris, le texte local étant protégé.
  // Gardées à part de `version` : la note entière reste à relire une fois la protection levée.
  private apercues = new Map<string, string>();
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
    this.dossiers = (await this.stockage.dossiers?.()) ?? this.dossiers;
    for (const n of await this.stockage.notes()) {
      if (n.capture && !n.capture.terminee) {
        n.capture.terminee = true;
        this.message =
          'Un enregistrement interrompu a été retrouvé. Les morceaux sauvegardés vont être récupérés.';
        await this.stockage.sauver(n);
      }
      this.notes.set(n.id, n);
    }
    this.notifier();
    await this.synchroniser();
  }
  async nouvelle(nature?: 'idee' | 'reunion' | 'session') {
    const maintenant = new Date().toISOString();
    const n: Brouillon = {
      id: crypto.randomUUID(),
      nature,
      titre: nature
        ? `${nature === 'session' ? 'Note' : nature === 'reunion' ? 'Réunion' : 'Idée'} du ${new Date().toLocaleDateString('fr-FR')}`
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
  async debut(id: string, continuer = false) {
    const active = this.notes.get(id)!;
    if (active.capture && !active.capture.terminee) return;
    if (continuer) {
      await this.sauver();
      const n = this.notes.get(id)!;
      if (!this.connecte || n.local || n.conflit)
        throw new Error('Reconnectez cet appareil pour reprendre cet enregistrement.');
      await this.operation(async () => {
        await this.enregistrer(
          await this.appeler<Note>(`/notes/${id}/continuer`, json({ revision: n.revision })),
        );
      });
    }
    const n = this.notes.get(id)!;
    await this.enregistrer({ ...n, capture: { nombre: n.morceaux.length, terminee: false } });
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
          if (e instanceof ErreurAPI && e.statut === 410) {
            await this.retirerNote(n.id);
            this.message =
              'Un enregistrement supprimé sur un autre appareil a été retiré de ce carnet.';
          } else if (e instanceof ErreurAPI && e.statut === 409) {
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
      await this.recevoir();
      this.dossiers = await this.appeler<DossiersAutis>('/dossiers');
      await this.stockage.sauverDossiers?.(this.dossiers);
      this.connecte = true;
    } catch (e) {
      this.connecte = false;
      if (e instanceof ErreurAPI && e.statut !== 503) this.message = e.message;
    }
    this.notifier();
  }
  // Appelé toutes les trois secondes : seules les notes qui ont changé sont téléchargées.
  private async recevoir() {
    const versions = await this.appeler<{ id: string; version: string }[]>('/notes/versions');
    const ids = new Set(versions.map((n) => n.id));
    for (const n of this.notes.values()) {
      if (!ids.has(n.id) && !n.local && !n.conflit && !n.capture) await this.retirerNote(n.id);
    }
    const protegee = (n?: Brouillon) => !!(n?.local || n?.conflit || n?.capture);
    const changees = versions.filter(({ id, version }) => {
      const n = this.notes.get(id);
      return version !== (protegee(n) ? this.apercues.get(id) : n?.version);
    });
    if (!changees.length) return;
    for (const n of await this.appeler<Note[]>(
      '/notes/lire',
      json({ ids: changees.map((c) => c.id) }),
    )) {
      const local = this.notes.get(n.id);
      if (local && protegee(local)) {
        await this.enregistrer({ ...local, morceaux: n.morceaux, envoi: n.envoi });
        if (n.version) this.apercues.set(n.id, n.version);
      } else {
        await this.enregistrer(n);
        this.apercues.delete(n.id);
      }
    }
  }
  private async retirerNote(id: string) {
    await this.stockage.supprimer(id);
    this.notes.delete(id);
    this.notifier();
  }
  private async operation<T>(action: () => Promise<T>): Promise<T> {
    const tache = (this.synchronisation ?? Promise.resolve()).then(action);
    const suivi = tache.then(
      () => undefined,
      () => undefined,
    );
    this.synchronisation = suivi;
    try {
      return await tache;
    } finally {
      if (this.synchronisation === suivi) this.synchronisation = null;
    }
  }
  async modifierDossier(id: string, nom: string, parentId: string | null, supprimer = false) {
    return this.operation(async () => {
      if (!this.connecte) throw new Error('Reconnectez cet appareil pour modifier les dossiers.');
      try {
        this.dossiers = await this.appeler<DossiersAutis>(`/dossiers/${id}`, {
          ...json({ revision: this.dossiers.revision, nom, parentId }),
          method: supprimer ? 'DELETE' : 'PUT',
        });
        await this.stockage.sauverDossiers?.(this.dossiers);
      } catch (e) {
        if (e instanceof ErreurAPI && e.statut === 409) {
          this.dossiers = await this.appeler<DossiersAutis>('/dossiers');
          await this.stockage.sauverDossiers?.(this.dossiers);
        }
        throw e;
      } finally {
        this.notifier();
      }
    });
  }
  async archiver(id: string, archive: boolean) {
    await this.sauver();
    return this.operation(async () => {
      const n = this.notes.get(id);
      if (!n || n.local || n.conflit || n.capture || !this.connecte)
        throw new Error(
          'Terminez la capture et attendez la sauvegarde avant d’archiver cet enregistrement.',
        );
      const retour = await this.appeler<Note>(`/notes/${id}/archive`, json({ archive }));
      await this.enregistrer({
        ...this.notes.get(id)!,
        archive: retour.archive,
        modifieLe: retour.modifieLe,
      });
    });
  }
  async deplacer(id: string, dossierId: string | null) {
    await this.sauver();
    return this.operation(async () => {
      const n = this.notes.get(id);
      if (!n || n.local || n.conflit || !this.connecte)
        throw new Error(
          'Attendez la sauvegarde et reconnectez cet appareil pour déplacer l’enregistrement.',
        );
      const retour = await this.appeler<Note>(`/notes/${id}/dossier`, json({ dossierId }));
      // Une saisie ou une capture peut continuer pendant la requête de classement.
      const actuel = this.notes.get(id)!;
      await this.enregistrer({
        ...actuel,
        dossierId: retour.dossierId,
        modifieLe: retour.modifieLe,
      });
    });
  }
  chercherFiches(q: string) {
    return this.appeler<(FicheAutis & { detail: string })[]>(`/fiches?q=${encodeURIComponent(q)}`);
  }
  async rattacher(id: string, fiche: FicheAutis | null) {
    await this.versOS(id, 'fiche', { fiche: fiche && { type: fiche.type, id: fiche.id } });
  }
  async creerTache(id: string, tache: { action: string; titre: string; echeance: string | null }) {
    await this.versOS(id, 'taches', tache);
  }
  private async versOS(id: string, route: 'fiche' | 'taches', corps: object) {
    await this.sauver();
    return this.operation(async () => {
      if (!this.notes.has(id) || !this.connecte)
        throw new Error('Reconnectez cet appareil pour joindre l’OS.');
      const { fiche, taches } = await this.appeler<Note>(`/notes/${id}/${route}`, json(corps));
      // Seul le lien change : une saisie commencée pendant la requête reste intacte.
      await this.enregistrer({ ...this.notes.get(id)!, fiche, taches });
    });
  }
  async renommer(id: string, titre: string) {
    await this.sauver();
    const n = this.notes.get(id);
    if (!n) throw new Error('Cet enregistrement a été supprimé sur un autre appareil.');
    if (n.local || n.conflit || !this.connecte)
      throw new Error('Reconnectez cet appareil avant de renommer cet enregistrement.');
    await this.operation(async () => {
      const retour = await this.appeler<Note>(
        `/notes/${id}/titre`,
        json({ titre, revision: n.revision }),
      );
      await this.enregistrer({ ...retour, ...(n.capture ? { capture: n.capture } : {}) });
    });
  }
  async supprimer(id: string) {
    await this.sauver();
    const n = this.notes.get(id);
    // Déjà supprimé depuis un autre appareil : le résultat voulu est atteint.
    if (!n) return;
    if (n.capture && !n.capture.terminee)
      throw new Error('Terminez cet enregistrement avant de le supprimer.');
    if (!this.connecte || n.conflit)
      throw new Error('Reconnectez cet appareil avant de supprimer cet enregistrement.');
    await this.operation(async () => {
      await this.appeler(`/notes/${id}`, {
        ...json({ confirmer: true, revision: n.revision }),
        method: 'DELETE',
      });
      await this.retirerNote(id);
    });
  }
  async fusionner(ids: string[], titre: string, id: string = crypto.randomUUID()) {
    await this.sauver();
    const sources = ids.map((source) => this.notes.get(source)!);
    if (!this.connecte || sources.some((n) => !n || n.local || n.conflit || n.capture))
      throw new Error(
        'Attendez la sauvegarde et la transcription des enregistrements sélectionnés.',
      );
    return this.operation(async () => {
      const retour = await this.appeler<Note>(
        '/notes/fusion',
        json({ id, titre, sources: sources.map((n) => ({ id: n.id, revision: n.revision })) }),
      );
      await this.enregistrer(retour);
      return retour.id;
    });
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
  async action(
    id: string,
    action: 'reprendre' | 'archive' | 'relecture' | 'synthese',
    archive = true,
  ) {
    if (action === 'relecture' && (this.notes.get(id)?.local || this.notes.get(id)?.conflit))
      throw new Error('Enregistrez la dernière version de la note avant la relecture.');
    const retour = await this.appeler<Note>(
      `/notes/${id}/${action}`,
      json(
        action === 'archive'
          ? { archive }
          : action === 'relecture' || action === 'synthese'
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
