/** Un vingtième de seconde de silence, pour débloquer le son sans rien faire entendre. */
function silence() {
  const taille = 400;
  const octets = new Uint8Array(44 + taille).fill(128, 44);
  const vue = new DataView(octets.buffer);
  const ecrire = (place: number, texte: string) =>
    [...texte].forEach((c, i) => vue.setUint8(place + i, c.charCodeAt(0)));
  ecrire(0, 'RIFF');
  vue.setUint32(4, 36 + taille, true);
  ecrire(8, 'WAVEfmt ');
  vue.setUint32(16, 16, true);
  vue.setUint16(20, 1, true);
  vue.setUint16(22, 1, true);
  vue.setUint32(24, 8000, true);
  vue.setUint32(28, 8000, true);
  vue.setUint16(32, 1, true);
  vue.setUint16(34, 8, true);
  ecrire(36, 'data');
  vue.setUint32(40, taille, true);
  return `data:audio/wav;base64,${btoa(String.fromCharCode(...octets))}`;
}

/** L’appareil a repris le son : un appel, des écouteurs retirés, une touche pause. */
export class LectureInterrompue extends Error {
  constructor() {
    super('L’appareil a interrompu la voix. Touchez « Parler » pour reprendre.');
  }
}

/** Lit les phrases du scribe, une à la fois, toujours dans le même élément audio. */
export class LecteurVoix {
  private debloque = false;
  private finir: (() => void) | null = null;
  constructor(private element: HTMLAudioElement = new Audio()) {}
  /**
   * À appeler pendant un appui : l’iPhone n’autorise le son que là, et la réponse arrive trop tard.
   * L’autorisation reste ensuite attachée à cet élément.
   */
  debloquer() {
    if (this.debloque) return;
    this.debloque = true;
    this.element.src = silence();
    void this.element.play().catch(() => {
      this.debloque = false;
    });
  }
  /** Se termine à la fin du son, ou dès que la lecture est coupée. */
  async lire(son: Blob): Promise<void> {
    const adresse = URL.createObjectURL(son);
    try {
      await new Promise<void>((finir, refuser) => {
        this.finir = finir;
        this.element.onended = () => finir();
        this.element.onpause = () => {
          // Le son se met aussi en pause à sa propre fin.
          if (!this.element.ended) refuser(new LectureInterrompue());
        };
        this.element.onerror = () => refuser(new Error('La réponse n’a pas pu être lue.'));
        this.element.src = adresse;
        this.element.play().catch((e: unknown) => {
          // Couper la lecture interrompt aussi son démarrage : ce n’est pas une panne.
          if (e instanceof DOMException && e.name === 'AbortError') return finir();
          refuser(
            new Error(
              e instanceof DOMException && e.name === 'NotAllowedError'
                ? 'L’appareil a bloqué la voix. Un nouvel appui l’autorisera.'
                : 'La réponse n’a pas pu être lue.',
            ),
          );
        });
      });
    } finally {
      this.finir = null;
      this.element.onended = null;
      this.element.onpause = null;
      this.element.onerror = null;
      URL.revokeObjectURL(adresse);
    }
  }
  couper() {
    // Finir d’abord : cette pause-ci est voulue.
    this.finir?.();
    this.element.pause();
  }
}
