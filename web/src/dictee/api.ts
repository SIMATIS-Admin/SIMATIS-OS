const base = (slug: string) => `/api/i/${encodeURIComponent(slug)}/dictees`;
async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  const body: unknown = await r.json();
  if (!r.ok)
    throw new Error(
      body && typeof body === 'object' && 'error' in body
        ? String(body.error)
        : 'La dictée est momentanément indisponible.',
    );
  return body as T;
}
export async function dicteeDisponible(slug: string, signal: AbortSignal): Promise<boolean> {
  return (await json<{ disponible: boolean }>(`${base(slug)}/disponibilite`, { signal }))
    .disponible;
}
function pause(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const finir = () => {
      signal.removeEventListener('abort', annuler);
      resolve();
    };
    const timer = setTimeout(finir, 700);
    const annuler = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', annuler);
      reject(new DOMException('Annulé', 'AbortError'));
    };
    signal.addEventListener('abort', annuler, { once: true });
    if (signal.aborted) annuler();
  });
}
function base64(blob: Blob, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const lecteur = new FileReader();
    const annuler = () => lecteur.abort();
    lecteur.onload = () => {
      signal.removeEventListener('abort', annuler);
      resolve(typeof lecteur.result === 'string' ? (lecteur.result.split(',')[1] ?? '') : '');
    };
    lecteur.onerror = () => {
      signal.removeEventListener('abort', annuler);
      reject(new Error('Audio illisible.'));
    };
    lecteur.onabort = () => {
      signal.removeEventListener('abort', annuler);
      reject(new DOMException('Annulé', 'AbortError'));
    };
    signal.addEventListener('abort', annuler, { once: true });
    if (signal.aborted) {
      reject(new DOMException('Annulé', 'AbortError'));
      signal.removeEventListener('abort', annuler);
      return;
    }
    lecteur.readAsDataURL(blob);
  });
}
export async function transcrireDictee(
  slug: string,
  son: Blob,
  signal: AbortSignal,
): Promise<string> {
  if (!son.size || son.size > 8_000_000)
    throw new Error('Audio vide ou trop volumineux. Réessayez avec une dictée plus courte.');
  const audio = await base64(son, signal);
  signal.throwIfAborted();
  let id: string | undefined;
  try {
    const travail = await json<{ id: string }>(base(slug), {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mime: son.type || 'audio/webm', audio }),
    });
    id = travail.id;
    for (;;) {
      const rendu = await json<{ statut: string; texte: string | null; erreur: string | null }>(
        `${base(slug)}/${encodeURIComponent(id)}`,
        { signal },
      );
      if (rendu.statut === 'erreur') throw new Error(rendu.erreur ?? 'La transcription a échoué.');
      if (rendu.statut === 'terminee') return rendu.texte ?? '';
      await pause(signal);
    }
  } finally {
    if (id)
      void fetch(`${base(slug)}/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        keepalive: true,
      }).catch(() => undefined);
  }
}
