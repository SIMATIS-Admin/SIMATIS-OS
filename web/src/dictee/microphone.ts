export type CaptureMicro = { fin: Promise<Blob>; arreter: () => void };

export async function capturerMicro(signal: AbortSignal): Promise<CaptureMicro> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined')
    throw new Error(
      'Le micro nécessite un navigateur récent et une connexion sécurisée (ou localhost).',
    );
  const flux = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true },
  });
  if (signal.aborted) {
    flux.getTracks().forEach((t) => t.stop());
    signal.throwIfAborted();
  }
  let enregistreur: MediaRecorder;
  try {
    const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((m) =>
      MediaRecorder.isTypeSupported(m),
    );
    enregistreur = new MediaRecorder(flux, {
      ...(mime ? { mimeType: mime } : {}),
      audioBitsPerSecond: 48_000,
    });
  } catch (e) {
    flux.getTracks().forEach((t) => t.stop());
    throw e;
  }
  const arreter = () => {
    if (enregistreur.state !== 'inactive') enregistreur.stop();
  };
  const fin = new Promise<Blob>((resolve, reject) => {
    const morceaux: Blob[] = [];
    let octets = 0;
    let echec = false;
    const liberer = () => {
      signal.removeEventListener('abort', annuler);
      flux.getTracks().forEach((t) => t.stop());
    };
    const annuler = () => {
      echec = true;
      arreter();
      liberer();
      reject(new DOMException('Annulé', 'AbortError'));
    };
    enregistreur.ondataavailable = (e) => {
      if (echec) return;
      octets += e.data.size;
      if (octets > 8_000_000) {
        echec = true;
        arreter();
        liberer();
        reject(new Error('Dictée trop volumineuse. Réessayez avec une prise plus courte.'));
      } else if (e.data.size) morceaux.push(e.data);
    };
    enregistreur.onerror = () => {
      echec = true;
      liberer();
      reject(new Error('Le microphone a été interrompu. Réessayez.'));
    };
    enregistreur.onstop = () => {
      liberer();
      if (!echec) resolve(new Blob(morceaux, { type: enregistreur.mimeType }));
    };
    signal.addEventListener('abort', annuler, { once: true });
    try {
      enregistreur.start(1000);
    } catch (e) {
      liberer();
      reject(e instanceof Error ? e : new Error('La capture audio a échoué.'));
    }
  });
  return { fin, arreter };
}
