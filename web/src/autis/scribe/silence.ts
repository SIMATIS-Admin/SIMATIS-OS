// Une syllabe dure davantage ; un claquement de porte, moins.
const PAROLE_MS = 150;
// Plus court, il couperait une hésitation ; plus long, la réponse se ferait attendre.
const FIN_MS = 1200;
const RIEN_MS = 8000;
const MAX_MS = 60_000;
// Écart avec le bruit de la pièce au-delà duquel on entend une voix (environ 8 dB).
const MARGE = 0.13;
const SEUIL_MIN = 0.25;
// Parler dès l’ouverture ne doit pas faire passer la voix pour le bruit de fond.
const FOND_INITIAL_MAX = 0.3;
const MONTEE_FOND_MS = 10_000;

/** Reconnaît la fin d’une question au silence, d’après le niveau du micro (de 0 à 1). */
export class DetecteurSilence {
  private fond: number | null = null;
  private precedent: number;
  private parole = 0;
  private aParle = false;
  private dernierSon = 0;
  constructor(private debut: number) {
    this.precedent = debut;
  }
  ajouter(niveau: number | null, instant: number): 'continue' | 'fini' | 'rien' {
    const duree = instant - this.precedent;
    this.precedent = instant;
    if (instant - this.debut >= MAX_MS) return 'fini';
    if (niveau === null) return 'continue';
    // Le fond descend tout de suite et remonte lentement : une phrase ne le relève pas.
    this.fond =
      this.fond === null
        ? Math.min(niveau, FOND_INITIAL_MAX)
        : niveau < this.fond
          ? niveau
          : this.fond + (niveau - this.fond) * Math.min(1, duree / MONTEE_FOND_MS);
    if (niveau > Math.max(SEUIL_MIN, this.fond + MARGE)) {
      this.parole += duree;
      if (this.parole >= PAROLE_MS) this.aParle = true;
      if (this.aParle) this.dernierSon = instant;
    } else this.parole = 0;
    if (this.aParle) return instant - this.dernierSon >= FIN_MS ? 'fini' : 'continue';
    return instant - this.debut >= RIEN_MS ? 'rien' : 'continue';
  }
}
