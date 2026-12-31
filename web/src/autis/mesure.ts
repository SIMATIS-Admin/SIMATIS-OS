// Bas de l’échelle affichée : le souffle d’une pièce calme.
const PLANCHER_DB = -60;
// Plus bas que tout micro ouvert (-90 dB) : il est coupé ou débranché.
const SILENCE = 1e-9;
// Un micro ouvert ne vaut jamais 0, réservé au vrai silence.
const SOUFFLE = 0.01;

/** Mesure le son d’un micro déjà ouvert. */
export class MesureSonore {
  private contexte = new AudioContext();
  private analyseur = this.contexte.createAnalyser();
  private ondes: Float32Array<ArrayBuffer>;
  constructor(stream: MediaStream) {
    this.analyseur.fftSize = 1024;
    this.contexte.createMediaStreamSource(stream).connect(this.analyseur);
    void this.contexte.resume().catch(() => undefined);
    this.ondes = new Float32Array(this.analyseur.fftSize);
  }
  /** Niveau capté, de 0 (aucun son) à 1, ou null quand il n’est pas mesurable. */
  niveau(): number | null {
    if (this.contexte.state !== 'running') return null;
    this.analyseur.getFloatTimeDomainData(this.ondes);
    const puissance = this.ondes.reduce((somme, v) => somme + v * v, 0) / this.ondes.length;
    if (puissance < SILENCE) return 0;
    const db = 10 * Math.log10(puissance);
    return Math.min(1, Math.max(SOUFFLE, 1 - db / PLANCHER_DB));
  }
  fermer() {
    void this.contexte.close().catch(() => undefined);
  }
}
