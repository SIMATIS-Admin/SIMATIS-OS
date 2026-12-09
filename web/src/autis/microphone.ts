export class MicrophoneAutis {
  private stream: MediaStream | null = null;
  private enregistreur: MediaRecorder | null = null;
  private minuteur: ReturnType<typeof setTimeout> | undefined;
  private termine = false;
  private finir: (() => void) | null = null;
  private resultat: Promise<void> = Promise.resolve();
  private sauvegardes: Promise<void> = Promise.resolve();
  async demarrer(piece: (son: Blob) => Promise<void>, erreur: (message: string) => void) {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined')
      throw new Error(
        'Le microphone n’est pas disponible. Ouvrez Autis dans Safari avec son adresse HTTPS.',
      );
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.termine = false;
    this.resultat = new Promise((resolve) => {
      this.finir = resolve;
    });
    const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) =>
      MediaRecorder.isTypeSupported(t),
    );
    const commencer = () => {
      const morceaux: Blob[] = [];
      const r = new MediaRecorder(this.stream!, type ? { mimeType: type } : undefined);
      this.enregistreur = r;
      r.ondataavailable = (e) => {
        if (e.data.size) morceaux.push(e.data);
      };
      r.onerror = () => {
        erreur('Le microphone s’est interrompu. Les morceaux déjà sauvegardés sont conservés.');
        void this.arreter();
      };
      r.onstop = () => {
        clearTimeout(this.minuteur);
        if (morceaux.length) {
          const son = new Blob(morceaux, { type: r.mimeType });
          this.sauvegardes = this.sauvegardes
            .then(() => piece(son))
            .catch(() => {
              erreur(
                'L’appareil ne peut plus sauvegarder le son. La dictée est arrêtée ; les morceaux précédents sont conservés.',
              );
              this.termine = true;
              this.stream?.getTracks().forEach((t) => t.stop());
            });
        }
        if (!this.termine) commencer();
        else {
          this.stream?.getTracks().forEach((t) => t.stop());
          void this.sauvegardes.finally(() => this.finir?.());
        }
      };
      r.start();
      // Chaque prise est un fichier complet : elle reste transcribable même si la suivante est interrompue.
      this.minuteur = setTimeout(() => {
        if (r.state === 'recording') r.stop();
      }, 10_000);
    };
    try {
      commencer();
    } catch (e) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.finir?.();
      throw e;
    }
  }
  async arreter() {
    this.termine = true;
    clearTimeout(this.minuteur);
    if (this.enregistreur?.state === 'recording') this.enregistreur.stop();
    else if (!this.enregistreur) this.finir?.();
    await this.resultat;
  }
}
