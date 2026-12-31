// Une syllabe dure davantage ; un claquement de porte, moins.
const PAROLE_MS = 150;
// Plus court, il couperait une hésitation ; plus long, la réponse se ferait attendre.
const FIN_MS = 1200;
const RIEN_MS = 8000;
const MAX_MS = 60_000;
// Écart avec le bruit de la pièce au-delà duquel on entend une voix (environ 8 dB).
const MARGE = 0.13;
const SEUIL_MIN = 0.25;
// Le bruit de la pièce est ce qu’on entend dans les creux : même une phrase rapide en a.
const PART_CREUX = 0.1;
// Un bruit qui s’installe devient le nouveau fond au bout de ce temps.
const MEMOIRE_FOND_MS = 15_000;
// Avant, trop peu de mesures pour distinguer une voix d’un bruit régulier.
const RECUL_MS = 1000;

/** Reconnaît la fin d’une question au silence, d’après le niveau du micro (de 0 à 1). */
export class DetecteurSilence {
  private mesures: { niveau: number; instant: number }[] = [];
  private aParle = false;
  constructor(private debut: number) {}
  ajouter(niveau: number | null, instant: number): 'continue' | 'fini' | 'rien' {
    if (instant - this.debut >= MAX_MS) return 'fini';
    if (niveau === null) return 'continue';
    // Des zéros d’ouverture feraient passer le bruit de la pièce pour une voix.
    if (niveau > 0 || this.mesures.length) this.mesures.push({ niveau, instant });
    const seuil = Math.max(SEUIL_MIN, this.fond(instant) + MARGE);
    // Tout relire : une voix présente dès l’ouverture ne se reconnaît qu’au premier creux.
    let parole = 0;
    let entendue = false;
    let dernierSon = this.debut;
    let precedent = this.debut;
    for (const m of this.mesures) {
      if (m.niveau > seuil) {
        parole += m.instant - precedent;
        if (parole >= PAROLE_MS) entendue = true;
        if (entendue) dernierSon = m.instant;
      } else parole = 0;
      precedent = m.instant;
    }
    // Un bruit survenu après la question relève le seuil : elle a pourtant bien été posée.
    if (entendue && instant - this.debut >= RECUL_MS) this.aParle = true;
    if (this.aParle) return instant - dernierSon >= FIN_MS ? 'fini' : 'continue';
    return instant - this.debut >= RIEN_MS ? 'rien' : 'continue';
  }
  private fond(instant: number) {
    const recents = this.mesures
      .filter((m) => instant - m.instant < MEMOIRE_FOND_MS)
      .map((m) => m.niveau)
      .sort((a, b) => a - b);
    return recents[Math.floor(recents.length * PART_CREUX)] ?? 0;
  }
}
