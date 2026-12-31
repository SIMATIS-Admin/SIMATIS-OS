import { MesureSonore } from '../mesure.js';
import { DetecteurSilence } from './silence.js';

const PERIODE_MS = 50;

/** Une question à l’oral : le micro s’ouvre, puis se referme au silence. Rien n’est conservé. */
export class EcouteScribe {
  /** Son de la question, ou null si personne n’a parlé ou si l’écoute est annulée. */
  readonly resultat: Promise<Blob | null>;
  private rendre!: (son: Blob | null) => void;
  private refuser!: (erreur: Error) => void;
  private stream: MediaStream | null = null;
  private enregistreur: MediaRecorder | null = null;
  private mesure: MesureSonore | null = null;
  private minuteur: ReturnType<typeof setInterval> | undefined;
  private issue: 'envoi' | 'abandon' | null = null;
  constructor() {
    this.resultat = new Promise((rendre, refuser) => {
      this.rendre = rendre;
      this.refuser = refuser;
    });
    // Un micro refusé est déjà signalé par `demarrer` : ne pas le signaler une seconde fois.
    this.resultat.catch(() => undefined);
  }
  async demarrer() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined')
      throw new Error('Le microphone n’est pas disponible. Ouvrez Autis avec son adresse HTTPS.');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      throw new Error(
        e instanceof DOMException && e.name === 'NotAllowedError'
          ? 'Autorisez Autis à utiliser le microphone, puis touchez de nouveau « Parler ».'
          : 'Le microphone est indisponible. Vérifiez qu’il est branché, puis réessayez.',
        { cause: e },
      );
    }
    if (this.issue) {
      this.fermer();
      this.rendre(null);
      return;
    }
    const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) =>
      MediaRecorder.isTypeSupported(t),
    );
    const morceaux: Blob[] = [];
    let r: MediaRecorder;
    try {
      r = new MediaRecorder(this.stream, type ? { mimeType: type } : undefined);
      r.start();
    } catch (e) {
      this.fermer();
      throw new Error('Le microphone est indisponible. Fermez Autis, rouvrez-le, puis réessayez.', {
        cause: e,
      });
    }
    this.enregistreur = r;
    const repris = () => {
      this.fermer();
      this.refuser(new Error('Le microphone a été repris par l’appareil. Rien n’a été envoyé.'));
    };
    this.stream.getAudioTracks().forEach((piste) => {
      piste.onended = repris;
      piste.onmute = repris;
    });
    r.ondataavailable = (e) => {
      if (e.data.size) morceaux.push(e.data);
    };
    r.onerror = repris;
    r.onstop = () => {
      if (!this.issue) return repris();
      this.fermer();
      this.rendre(
        this.issue === 'envoi' && morceaux.length ? new Blob(morceaux, { type: r.mimeType }) : null,
      );
    };
    try {
      this.mesure = new MesureSonore(this.stream);
    } catch {
      // Sans mesure, le silence n’envoie plus la question : le bouton le fait.
    }
    const detecteur = new DetecteurSilence(performance.now());
    this.minuteur = setInterval(() => {
      const avis = detecteur.ajouter(this.niveau(), performance.now());
      if (avis === 'fini') this.terminer();
      else if (avis === 'rien') this.annuler();
    }, PERIODE_MS);
  }
  niveau(): number | null {
    return this.mesure?.niveau() ?? null;
  }
  terminer() {
    this.arreter('envoi');
  }
  annuler() {
    this.arreter('abandon');
  }
  private arreter(issue: 'envoi' | 'abandon') {
    if (this.issue) return;
    this.issue = issue;
    clearInterval(this.minuteur);
    if (this.enregistreur?.state === 'recording') this.enregistreur.stop();
  }
  private fermer() {
    clearInterval(this.minuteur);
    this.mesure?.fermer();
    this.mesure = null;
    this.stream?.getTracks().forEach((piste) => {
      piste.onended = null;
      piste.onmute = null;
      piste.stop();
    });
  }
}
