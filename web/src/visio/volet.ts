import { request } from '../api.js';

// Le volet d'une visio (src/visio/notes.ts et pilotage.ts). Mêmes formes que côté serveur.
export type Volet = {
  id: string;
  titre: string;
  client: string | null;
  motif: string | null;
  debut: string;
  fin: string;
  lien: string | null;
  aborder: { id: string; texte: string; fait: boolean }[];
  notes: string;
  // L'invitation a demandé l'accord pour l'enregistrement.
  accord: boolean;
  compteRendu: boolean;
};
export type CommandeAutis = 'pause' | 'reprendre' | 'arreter';
export type Direct = {
  id: string;
  statut: 'en_cours' | 'clos' | 'transcrit' | 'erreur';
  enPause: boolean;
  // Faux : un ancien Autis, ou un Autis qui ne répond plus.
  pilotable: boolean;
  commande: CommandeAutis | null;
  secondes: number;
  texte: string | null;
};
export type NotesVisio = { notes?: string; points?: string[] };
export type Sortie = {
  aRediger: boolean;
  enregistrement: 'arrete' | 'continue' | null;
};

const visio = (slug: string, rdvId: string, suite: string) =>
  `/api/i/${encodeURIComponent(slug)}/visio/rendez-vous/${encodeURIComponent(rdvId)}/${suite}`;
const envoi = (method: string, corps: object = {}): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(corps),
});

export const adresseVolet = (slug: string, rdvId: string) =>
  `#/${slug}/agenda/visio/${encodeURIComponent(rdvId)}`;

export const fetchVolet = (slug: string, rdvId: string) =>
  request<Volet>(visio(slug, rdvId, 'volet'));
// `keepalive` : l'envoi se termine même si la page se ferme.
export const noterVolet = (slug: string, rdvId: string, notes: NotesVisio) =>
  request<object>(visio(slug, rdvId, 'volet'), { ...envoi('PATCH', notes), keepalive: true });
export const fetchDirect = async (slug: string, rdvId: string) =>
  (await request<{ direct: Direct | null }>(visio(slug, rdvId, 'direct'))).direct;
export const commanderAutis = async (slug: string, rdvId: string, commande: CommandeAutis) =>
  (
    await request<{ direct: Direct | null }>(
      visio(slug, rdvId, 'commande'),
      envoi('POST', { commande }),
    )
  ).direct;
export const quitterVisio = (slug: string, rdvId: string) =>
  request<Sortie>(visio(slug, rdvId, 'quitter'), envoi('POST'));
export const revenirEnVisio = (slug: string, rdvId: string) =>
  request<object>(visio(slug, rdvId, 'quitter'), envoi('DELETE'));
