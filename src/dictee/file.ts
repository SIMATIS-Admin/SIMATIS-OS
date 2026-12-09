import { randomUUID } from 'node:crypto';

export const AUDIO_MAX = 8_000_000;
export const DUREE_VIE_MS = 10 * 60_000;
const BAIL_MS = 180_000;
type Statut = 'attente' | 'transcription' | 'terminee' | 'erreur';
type Dictee = {
  id: string;
  instance: string;
  mime: string;
  audio: Buffer | null;
  statut: Statut;
  texte: string | null;
  texteBrut: string | null;
  erreur: string | null;
  expire: number;
  bail?: number;
  jeton?: string;
  resultatEnCours?: boolean;
};

// La dictée ne crée ni rendez-vous ni session de visio. Son et texte sont éphémères.
export class FileDictees {
  private readonly dictees = new Map<string, Dictee>();
  private pretJusqua = 0;

  constructor(private readonly maintenant: () => number = Date.now) {}

  signaler(pret: boolean): void {
    this.pretJusqua = pret ? this.maintenant() + 15_000 : 0;
  }

  disponible(): boolean {
    return this.pretJusqua > this.maintenant();
  }

  purger(): void {
    const temps = this.maintenant();
    for (const [id, d] of this.dictees) {
      if (d.expire <= temps) this.dictees.delete(id);
      else if (d.statut === 'transcription' && (d.bail ?? 0) <= temps) {
        d.statut = 'erreur';
        d.erreur = 'La transcription a pris trop de temps. Réessayez.';
        d.audio = null;
        d.expire = temps + 120_000;
      }
    }
  }

  ajouter(instance: string, mime: string, audio: Buffer): string {
    this.purger();
    if (!audio.length || audio.length > AUDIO_MAX)
      throw new Error('Audio trop volumineux ou vide.');
    if ([...this.dictees.values()].filter((d) => d.instance === instance).length >= 2)
      throw new Error('Deux dictées sont déjà en attente. Terminez-les ou annulez-les.');
    const octets = [...this.dictees.values()].reduce((s, d) => s + (d.audio?.length ?? 0), 0);
    if (this.dictees.size >= 24 || octets + audio.length > 32_000_000)
      throw new Error('La transcription est occupée. Réessayez dans un instant.');
    const id = randomUUID();
    this.dictees.set(id, {
      id,
      instance,
      mime,
      audio,
      statut: 'attente',
      texte: null,
      texteBrut: null,
      erreur: null,
      expire: this.maintenant() + DUREE_VIE_MS,
    });
    return id;
  }

  lire(instance: string, id: string) {
    this.purger();
    const d = this.dictees.get(id);
    return d?.instance === instance
      ? { id, statut: d.statut, texte: d.texte, texteBrut: d.texteBrut, erreur: d.erreur }
      : null;
  }

  supprimer(instance: string, id: string): boolean {
    return this.dictees.get(id)?.instance === instance && this.dictees.delete(id);
  }

  prendre() {
    this.purger();
    for (const d of this.dictees.values()) {
      if (d.statut !== 'attente' || !d.audio) continue;
      const audio = d.audio.toString('base64');
      d.audio = null;
      d.statut = 'transcription';
      d.jeton = randomUUID();
      d.bail = this.maintenant() + BAIL_MS;
      return { id: d.id, jeton: d.jeton, mime: d.mime, audio };
    }
    return null;
  }

  prendreResultat(id: string, jeton: string): string | null {
    this.purger();
    const d = this.dictees.get(id);
    if (!d || d.statut !== 'transcription' || d.jeton !== jeton || d.resultatEnCours) return null;
    // La relecture a son propre délai, après celui déjà consommé par Whisper.
    d.resultatEnCours = true;
    d.bail = this.maintenant() + BAIL_MS;
    return d.instance;
  }

  finir(id: string, jeton: string, texte: string, erreur?: string, brut = texte): boolean {
    this.purger();
    const d = this.dictees.get(id);
    if (!d || d.statut !== 'transcription' || d.jeton !== jeton) return false;
    d.texteBrut = brut;
    d.statut = erreur ? 'erreur' : 'terminee';
    d.texte = erreur ? null : texte;
    d.erreur = erreur ?? null;
    d.expire = this.maintenant() + 120_000;
    return true;
  }
}
