import { ErreurAutis } from '../store.js';

export type Fournisseur = 'Mistral' | 'Claude';

export const indisponible = (f: Fournisseur) =>
  new ErreurAutis(`${f} est momentanément indisponible. Réessayez dans un instant.`, 503);
export const injoignable = (f: Fournisseur, cause?: unknown) =>
  new ErreurAutis(
    cause instanceof Error && cause.name === 'TimeoutError'
      ? `${f} n’a pas répondu à temps. Réessayez.`
      : `${f} est injoignable. Vérifiez la connexion du serveur, puis réessayez.`,
    503,
  );

/** Appelle un fournisseur et traduit ses refus, sans jamais recopier sa réponse. */
export async function appeler(
  f: Fournisseur,
  url: string,
  init: RequestInit,
  fetchFn: typeof fetch,
): Promise<Response> {
  const r = await fetchFn(url, init).catch((e: unknown) => {
    throw injoignable(f, e);
  });
  if (r.ok) return r;
  const detail = await r.text().catch(() => '');
  if (r.status === 401)
    throw new ErreurAutis(`La clé ${f} est refusée. Vérifiez-la dans les réglages.`, 503);
  // Claude annonce un compte sans crédit par une requête « invalide », pas par un code dédié.
  if (r.status === 402 || (r.status === 400 && /credit balance/i.test(detail)))
    throw new ErreurAutis(
      `Le crédit ${f} est épuisé, ou son plafond est atteint. Rechargez le compte, puis réessayez.`,
      503,
    );
  if (r.status === 429)
    throw new ErreurAutis(
      `${f} reçoit trop de demandes. Patientez un instant, puis réessayez.`,
      503,
    );
  throw indisponible(f);
}
