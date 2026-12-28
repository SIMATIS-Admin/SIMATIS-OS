import { estAutomatique, type EnTetes } from '../connecteurs/envoi-automatique.js';
import { googleApi, type GoogleOptions } from '../connecteurs/google/google.js';
import { GoogleError } from '../connecteurs/google/oauth.js';
import type { SyncCtx } from '../connexions/types.js';
import { lireAdresses, decoderEnTete } from './en-tetes.js';
import {
  corpsDe,
  decoderTexte,
  nettoyerExtrait,
  piecesDe,
  piecesLues,
  type Partie,
} from './mime.js';
import { SourceIndisponible, type Emplacement, type MessageLu, type SourceMail } from './types.js';

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const EN_PARALLELE = 8;
// L'ordre des résultats de Gmail n'est pas documenté : la première tranche garantit les récents.
const TRANCHES = ['newer_than:30d -in:chats', '-in:chats'];

const EMPLACEMENTS: [string, Emplacement][] = [
  ['INBOX', 'boite'],
  ['SENT', 'envoyes'],
  ['DRAFT', 'brouillons'],
  ['SPAM', 'spam'],
  ['TRASH', 'corbeille'],
];
const SYSTEME = /^(INBOX|SENT|DRAFT|SPAM|TRASH|UNREAD|STARRED|IMPORTANT|CHAT|CATEGORY_.*)$/;

type Part = {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: EnTetes;
  body?: { data?: string; attachmentId?: string; size?: number };
  parts?: Part[];
};
type MessageGmail = {
  id: string;
  threadId?: string;
  internalDate?: string;
  labelIds?: string[];
  snippet?: string;
  payload?: Part;
};
type Historique = {
  historyId?: string;
  nextPageToken?: string;
  history?: Partial<
    Record<
      'messagesAdded' | 'messagesDeleted' | 'labelsAdded' | 'labelsRemoved',
      { message?: { id?: string } }[]
    >
  >[];
};

export const lienGmail = (adresse: string, cleFil: string) =>
  `https://mail.google.com/mail/?authuser=${encodeURIComponent(adresse)}#all/${encodeURIComponent(cleFil)}`;

function indisponible(erreur: unknown): SourceIndisponible {
  if (erreur instanceof SourceIndisponible) return erreur;
  const statut = erreur instanceof GoogleError ? erreur.status : undefined;
  const texte = erreur instanceof GoogleError ? erreur.message : '';
  // 412 : aucun compte relié. invalid_* : l'autorisation a expiré ou a été retirée.
  const aReconnecter =
    statut === 401 ||
    statut === 412 ||
    /invalid_(grant|client)|unauthorized_client|insufficient/i.test(texte);
  return new SourceIndisponible(
    aReconnecter
      ? 'Google demande de reconnecter votre boîte dans Paramètres > Connexions.'
      : 'Gmail ne répond pas.',
    aReconnecter,
    statut,
  );
}

async function parLots<T, R>(liste: T[], faire: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < liste.length; i += EN_PARALLELE)
    out.push(...(await Promise.all(liste.slice(i, i + EN_PARALLELE).map(faire))));
  return out;
}

const enTete = (headers: EnTetes | undefined, nom: string): string | null =>
  headers?.find((h) => h.name.toLowerCase() === nom)?.value.trim() || null;

const partie = (p: Part): Partie => ({
  cle: p.partId ?? '',
  type: p.mimeType ?? 'application/octet-stream',
  nom: p.filename ?? '',
  cid: enTete(p.headers, 'content-id')?.replace(/^<|>$/g, '') ?? null,
  taille: p.body?.size ?? 0,
  parties: (p.parts ?? []).map(partie),
});
const toutes = (p: Part): Part[] => [p, ...(p.parts ?? []).flatMap(toutes)];

export function sourceGmail(
  ctx: Pick<SyncCtx, 'secrets' | 'instance'>,
  { pauseMs = 500, ...options }: GoogleOptions & { pauseMs?: number } = {},
): SourceMail {
  const api = googleApi(ctx, options);
  const get = async <T>(chemin: string): Promise<T> => {
    try {
      return await api.request<T>('GET', `${GMAIL}${chemin}`);
    } catch (erreur) {
      throw indisponible(erreur);
    }
  };
  // null : le message n'existe plus.
  const lireBrut = async (cle: string): Promise<MessageGmail | null> => {
    try {
      return await get<MessageGmail>(`/messages/${encodeURIComponent(cle)}?format=full`);
    } catch (erreur) {
      if (erreur instanceof SourceIndisponible && erreur.statut === 404) return null;
      throw erreur;
    }
  };
  const octets = async (cle: string, corps: Part['body']): Promise<Buffer> => {
    const data =
      corps?.data ??
      (corps?.attachmentId
        ? (
            await get<{ data?: string }>(
              `/messages/${encodeURIComponent(cle)}/attachments/${encodeURIComponent(corps.attachmentId)}`,
            )
          ).data
        : undefined);
    return Buffer.from(data ?? '', 'base64url');
  };

  async function convertir(m: MessageGmail): Promise<MessageLu> {
    const h = m.payload?.headers;
    const recuLe = new Date(Number(m.internalDate));
    if (Number.isNaN(recuLe.getTime())) throw new Error('Date de réception illisible');
    const labels = m.labelIds ?? [];
    const de = enTete(h, 'from');
    const parts = m.payload ? toutes(m.payload) : [];
    const mail = m.payload && partie(m.payload);
    const corps = mail
      ? await corpsDe(mail, async ({ cle }) => {
          const p = parts.find((x) => (x.partId ?? '') === cle);
          return decoderTexte(
            await octets(m.id, p?.body),
            /charset="?([^\s";]+)/i.exec(enTete(p?.headers, 'content-type') ?? '')?.[1],
          );
        })
      : { texte: null, html: null };
    return {
      cle: m.id,
      cleFil: m.threadId ?? m.id,
      messageId: enTete(h, 'message-id'),
      enReponseA: enTete(h, 'in-reply-to'),
      references: enTete(h, 'references')?.match(/<[^<>\s]+>/g) ?? [],
      de: lireAdresses(de)[0] ?? null,
      a: lireAdresses(enTete(h, 'to')),
      cc: lireAdresses(enTete(h, 'cc')),
      repondreA: lireAdresses(enTete(h, 'reply-to')),
      objet: decoderEnTete(enTete(h, 'subject') ?? '').trim() || null,
      recuLe,
      extrait: nettoyerExtrait(m.snippet ?? ''),
      ...corps,
      tronque: false,
      automatique: estAutomatique(h ?? [], de),
      lu: !labels.includes('UNREAD'),
      suivi: labels.includes('STARRED'),
      emplacements: EMPLACEMENTS.filter(([l]) => labels.includes(l)).map(([, e]) => e),
      libelles: labels.filter((l) => !SYSTEME.test(l)),
      pieces: mail ? piecesLues(mail, corps.html) : [],
    };
  }

  type Lecture = { cle: string } & (
    { lu: MessageLu } | { absent: true } | { illisible: true; panne?: SourceIndisponible }
  );
  async function lireUn(cle: string): Promise<Lecture> {
    const essayer = async (dernier: boolean): Promise<Lecture> => {
      try {
        const m = await lireBrut(cle);
        if (!m || m.labelIds?.includes('CHAT')) return { cle, absent: true };
        return { cle, lu: await convertir(m) };
      } catch (erreur) {
        if (!(erreur instanceof SourceIndisponible)) return { cle, illisible: true };
        // Un seul message peut être refusé par Google : on réessaie, puis on le laisse de côté.
        if (erreur.aReconnecter || (erreur.statut !== 500 && erreur.statut !== 400)) throw erreur;
        if (dernier)
          // Une demande refusée (400) ne concerne que ce message ; un 500, peut-être tout Gmail.
          return { cle, illisible: true, ...(erreur.statut === 500 ? { panne: erreur } : {}) };
        await new Promise((suite) => setTimeout(suite, pauseMs));
        return essayer(true);
      }
    };
    return essayer(false);
  }

  return {
    fournisseur: 'gmail',
    async profil() {
      const p = await get<{ emailAddress?: string; messagesTotal?: number; historyId?: string }>(
        '/profile',
      );
      return {
        adresse: (p.emailAddress ?? '').toLowerCase(),
        total: p.messagesTotal ?? 0,
        repere: p.historyId ?? '',
      };
    },
    async alias() {
      const r = await get<{
        sendAs?: { sendAsEmail?: string; isPrimary?: boolean; verificationStatus?: string }[];
      }>('/settings/sendAs');
      return (r.sendAs ?? [])
        .filter((s) => !s.isPrimary && s.verificationStatus === 'accepted' && s.sendAsEmail)
        .map((s) => s.sendAsEmail!.toLowerCase());
    },
    async libelles() {
      type Libelle = {
        id: string;
        name: string;
        type?: string;
        color?: { backgroundColor?: string; textColor?: string };
      };
      const { labels } = await get<{ labels?: Libelle[] }>('/labels');
      // La liste ne donne pas la couleur.
      return parLots(
        (labels ?? []).filter((l) => l.type === 'user'),
        async (l) => {
          const { color } = await get<Libelle>(`/labels/${encodeURIComponent(l.id)}`);
          return {
            cle: l.id,
            nom: l.name,
            fond: color?.backgroundColor ?? null,
            encre: color?.textColor ?? null,
          };
        },
      );
    },
    async lister(curseur) {
      const { tranche, page } = curseur
        ? (JSON.parse(curseur) as { tranche: number; page: string | null })
        : { tranche: 0, page: null };
      const lirePage = (pageToken: string | null) => {
        const params = new URLSearchParams({
          q: TRANCHES[tranche] ?? '',
          maxResults: '100',
          includeSpamTrash: 'true',
          ...(pageToken ? { pageToken } : {}),
        });
        return get<{ messages?: { id: string }[]; nextPageToken?: string }>(
          `/messages?${params.toString()}`,
        );
      };
      // Une page que Google ne reconnaît plus : on reprend sa tranche, ce qui est copié sera sauté.
      const r = await lirePage(page).catch((erreur: unknown) => {
        if (page && erreur instanceof SourceIndisponible && erreur.statut === 400)
          return lirePage(null);
        throw erreur;
      });
      const suivant = r.nextPageToken
        ? { tranche, page: r.nextPageToken }
        : tranche + 1 < TRANCHES.length
          ? { tranche: tranche + 1, page: null }
          : null;
      return {
        cles: (r.messages ?? []).map((m) => m.id),
        suivant: suivant && JSON.stringify(suivant),
      };
    },
    async lire(cles) {
      const lectures = await parLots(cles, lireUn);
      const panne = lectures.map((l) => ('panne' in l ? l.panne : undefined)).find(Boolean);
      // Aucun message servi : c'est Google qui est en panne, pas les messages qui sont abîmés.
      if (panne && !lectures.some((l) => 'lu' in l || 'absent' in l)) throw panne;
      return {
        lus: lectures.flatMap((l) => ('lu' in l ? [l.lu] : [])),
        absents: lectures.flatMap((l) => ('absent' in l ? [l.cle] : [])),
        illisibles: lectures.flatMap((l) => ('illisible' in l ? [l.cle] : [])),
      };
    },
    async changements(repere) {
      const touches = new Set<string>();
      const supprimes = new Set<string>();
      let page: string | undefined;
      let dernier = repere;
      try {
        do {
          const params = new URLSearchParams({
            startHistoryId: repere,
            maxResults: '500',
            ...(page ? { pageToken: page } : {}),
          });
          const r = await get<Historique>(`/history?${params.toString()}`);
          for (const h of r.history ?? []) {
            for (const x of [
              ...(h.messagesAdded ?? []),
              ...(h.labelsAdded ?? []),
              ...(h.labelsRemoved ?? []),
            ])
              if (x.message?.id) touches.add(x.message.id);
            for (const x of h.messagesDeleted ?? []) if (x.message?.id) supprimes.add(x.message.id);
          }
          page = r.nextPageToken;
          dernier = r.historyId ?? dernier;
        } while (page);
      } catch (erreur) {
        if (erreur instanceof SourceIndisponible && erreur.statut === 404) return null;
        throw erreur;
      }
      return {
        touches: [...touches].filter((c) => !supprimes.has(c)),
        supprimes: [...supprimes],
        repere: dernier,
      };
    },
    // Google ne garantit stable que le numéro de partie : l'identifiant de la pièce se relit.
    async pieces(cleMessage, cles) {
      const m = await lireBrut(cleMessage);
      if (!m?.payload) return new Map();
      const parts = toutes(m.payload);
      const voulues = piecesDe(partie(m.payload)).filter((p) => cles.includes(p.cle));
      return new Map(
        await parLots(voulues, async ({ cle }): Promise<[string, Buffer]> => [
          cle,
          await octets(cleMessage, parts.find((x) => (x.partId ?? '') === cle)?.body),
        ]),
      );
    },
    async lireOriginaux(cles, garder) {
      let panne: SourceIndisponible | null = null;
      let reponses = 0;
      for (const cle of cles) {
        const { raw } = await get<{ raw?: string }>(
          `/messages/${encodeURIComponent(cle)}?format=raw`,
        ).then(
          (r) => {
            reponses += 1;
            return r;
          },
          (erreur: unknown) => {
            // Parti, ou refusé par Google : les autres se gardent quand même.
            if (!(erreur instanceof SourceIndisponible)) throw erreur;
            if (erreur.statut === 500) panne = erreur;
            else if (erreur.statut === 400 || erreur.statut === 404) reponses += 1;
            else throw erreur;
            return { raw: undefined };
          },
        );
        if (raw) await garder(cle, Buffer.from(raw, 'base64url'));
      }
      // Aucune réponse : c'est Google qui est en panne, pas les mails qui sont abîmés.
      if (panne && reponses === 0) throw panne as SourceIndisponible;
    },
  };
}
