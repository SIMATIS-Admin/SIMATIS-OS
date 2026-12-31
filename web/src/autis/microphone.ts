import { MesureSonore } from './mesure.js';

export class MicrophoneAutis {
  private mesure: MesureSonore | null = null;
  private stream: MediaStream | null = null;
  private enregistreur: MediaRecorder | null = null;
  private minuteur: ReturnType<typeof setTimeout> | undefined;
  private termine = false;
  private finir: (() => void) | null = null;
  private resultat: Promise<void> = Promise.resolve();
  private sauvegardes: Promise<void> = Promise.resolve();
  async demarrer(piece: (son: Blob) => Promise<void>, erreur: (message: string) => void) {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined')
      throw new Error('Le microphone n’est pas disponible. Ouvrez Autis avec son adresse HTTPS.');
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.termine = false;
    this.resultat = new Promise((resolve) => {
      this.finir = resolve;
    });
    const interrompre = (message: string) => {
      if (this.termine) return;
      erreur(message);
      void this.arreter();
    };
    this.stream.getAudioTracks().forEach((piste) => {
      piste.onended = () =>
        interrompre(
          'Le microphone a été déconnecté. Les morceaux sauvegardés sont conservés ; reprenez l’enregistrement pour continuer.',
        );
      piste.onmute = () =>
        interrompre(
          'Le système a suspendu le microphone. La capture est interrompue ; les morceaux sauvegardés sont conservés.',
        );
    });
    const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) =>
      MediaRecorder.isTypeSupported(t),
    );
    const commencer = () => {
      const morceaux: Blob[] = [];
      let rotation = false;
      const r = new MediaRecorder(this.stream!, type ? { mimeType: type } : undefined);
      this.enregistreur = r;
      r.ondataavailable = (e) => {
        if (e.data.size) morceaux.push(e.data);
      };
      r.onerror = () =>
        interrompre(
          'Le microphone s’est interrompu. Les morceaux déjà sauvegardés sont conservés.',
        );
      r.onstop = () => {
        clearTimeout(this.minuteur);
        if (!this.termine && !rotation) {
          this.termine = true;
          erreur(
            'Le système a arrêté la capture. Les morceaux sauvegardés sont conservés ; reprenez l’enregistrement pour continuer.',
          );
        }
        if (morceaux.length) {
          const son = new Blob(morceaux, { type: r.mimeType });
          this.sauvegardes = this.sauvegardes
            .then(() => piece(son))
            .catch(() => {
              interrompre(
                'L’appareil ne peut plus sauvegarder le son. La capture est interrompue ; les morceaux précédents sont conservés.',
              );
            });
        }
        if (!this.termine) {
          try {
            commencer();
          } catch {
            this.termine = true;
            erreur('Le microphone n’a pas pu reprendre. Les morceaux sauvegardés sont conservés.');
          }
        }
        if (this.termine) {
          this.libererMicro();
          void this.sauvegardes.finally(() => this.finir?.());
        }
      };
      r.start();
      // Chaque prise est un fichier complet, transcribable sans les morceaux suivants.
      this.minuteur = setTimeout(() => {
        if (r.state === 'recording') {
          rotation = true;
          r.stop();
        }
      }, 10_000);
    };
    try {
      commencer();
    } catch (e) {
      this.libererMicro();
      this.finir?.();
      throw e;
    }
    this.mesurer();
  }
  private mesurer() {
    try {
      this.mesure = new MesureSonore(this.stream!);
    } catch {
      // Le niveau n’est qu’un témoin : la capture continue sans lui.
    }
  }
  /** Niveau capté, de 0 (aucun son) à 1, ou null quand il n’est pas mesurable. */
  niveau(): number | null {
    return this.mesure?.niveau() ?? null;
  }
  private libererMicro() {
    this.mesure?.fermer();
    this.mesure = null;
    this.stream?.getTracks().forEach((piste) => {
      piste.onended = null;
      piste.onmute = null;
      piste.stop();
    });
  }
  async arreter() {
    this.termine = true;
    clearTimeout(this.minuteur);
    if (this.enregistreur?.state === 'recording' || this.enregistreur?.state === 'paused')
      this.enregistreur.stop();
    else if (!this.enregistreur) this.finir?.();
    await this.resultat;
  }
}
