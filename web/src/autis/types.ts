export type DossierAutis = { id: string; nom: string; parentId: string | null };
export type DossiersAutis = { revision: number; dossiers: DossierAutis[]; nomAccueil?: string };
export type FicheAutis = { type: 'entreprise' | 'contact'; id: string; nom: string };
export type Note = {
  /** Fiche de l’OS à laquelle la note est rattachée. */
  fiche?: FicheAutis | null;
  taches?: { action: string; id: string; titre: string }[];
  dossierId?: string | null;
  nature?: 'idee' | 'reunion' | 'session';
  parties?: { id: string; titre: string; creeLe: string; debut: number; nombre: number }[];
  synthese?: {
    etat: 'attente' | 'en_cours' | 'prete' | 'echec';
    revision: number;
    texte: string;
    erreur?: string;
  };
  /** Son d’un seul tenant, valable tant que la prise compte `nombre` morceaux. */
  ecoute?: { nombre: number; secondes: number | null };
  sourceVisio?: { empreinte: string; secondes?: number };
  relecture?: {
    etat: 'attente' | 'en_cours' | 'corrige' | 'echec' | 'manuelle';
    brut: string;
    erreur?: string;
  };
  id: string;
  /** Change dès que le serveur modifie la note, même sans nouvelle révision. */
  version?: string;
  titre: string;
  texte: string;
  revision: number;
  creeLe: string;
  modifieLe: string;
  archive: boolean;
  termine: boolean;
  morceaux: {
    rang: number;
    etat: 'attente' | 'en_cours' | 'pret' | 'echec';
    texte: string;
    erreur?: string;
  }[];
  envoi: {
    revision?: number;
    etat: 'attente' | 'en_cours' | 'envoye' | 'echec';
    empreinte: string;
    chemin?: string;
    erreur?: string;
  } | null;
};
export type Brouillon = Note & {
  local?: boolean;
  conflit?: boolean;
  capture?: { nombre: number; terminee: boolean };
};
export type Audio = { cle: string; note: string; rang: number; son: Blob };
export type EtatServeur = {
  transcription: boolean;
  cerveau: boolean;
  relecture?: boolean;
  /** Espace de l’OS relié au carnet ; absent si le serveur ne l’est pas. */
  os?: string;
};
export class ErreurAPI extends Error {
  constructor(
    message: string,
    readonly statut: number,
  ) {
    super(message);
  }
}
export async function demander(url: string, options: RequestInit = {}): Promise<Response> {
  const reponse = await fetch('/api/autis' + url, {
    ...options,
    signal: options.signal ?? AbortSignal.timeout(30_000),
    cache: 'no-store',
  });
  if (!reponse.ok) {
    const corps = (await reponse.json().catch(() => ({}))) as { error?: string };
    throw new ErreurAPI(corps.error || 'Le serveur n’a pas pu traiter la demande.', reponse.status);
  }
  return reponse;
}
export const api = async <T>(url: string, options: RequestInit = {}): Promise<T> =>
  (await demander(url, options)).json() as Promise<T>;
export const json = (corps: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(corps),
});
