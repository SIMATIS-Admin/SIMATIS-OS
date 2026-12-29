import { zoned } from '../connecteurs/google/creneaux.js';
import {
  CALENDAR,
  CLE_RDV_OS,
  compteAgenda,
  COULEURS_EVENEMENT,
  googleApi,
  type GoogleOptions,
} from '../connecteurs/google/google.js';
import { GoogleError } from '../connecteurs/google/oauth.js';
import type { SyncCtx } from '../connexions/types.js';
import { PARIS } from './fuseau.js';
import { visioDans } from './ical.js';
import type { AgendaLu, Droits, EvenementLu, Periode, Reponse, SourceAgenda } from './types.js';

type Moment = { dateTime?: string; date?: string };
type EvenementGoogle = {
  id?: string;
  iCalUID?: string;
  etag?: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  colorId?: string;
  recurringEventId?: string;
  originalStartTime?: Moment;
  transparency?: string;
  hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
  extendedProperties?: { private?: Record<string, string> };
  organizer?: { email?: string };
  attendees?: {
    email?: string;
    displayName?: string;
    self?: boolean;
    resource?: boolean;
    responseStatus?: string;
  }[];
  reminders?: { overrides?: { method?: string; minutes?: number }[] };
  start?: Moment;
  end?: Moment;
};

const CHAMPS =
  'nextPageToken,items(id,iCalUID,etag,status,summary,description,location,htmlLink,colorId,recurringEventId,originalStartTime,transparency,hangoutLink,conferenceData(entryPoints(entryPointType,uri)),extendedProperties(private),organizer(email),attendees(email,displayName,self,resource,responseStatus),reminders(overrides),start,end)';

const REPONSES: Record<string, Reponse> = {
  accepted: 'oui',
  declined: 'non',
  tentative: 'peut_etre',
};
const DROITS: Record<string, Droits> = {
  owner: 'modification',
  writer: 'modification',
  freeBusyReader: 'occupe',
};

const instantDe = (m: Moment): Date | null =>
  m.dateTime ? new Date(m.dateTime) : m.date ? zoned(m.date, '00:00', PARIS) : null;
const occurrenceDe = (e: EvenementGoogle): string => {
  const prevue = e.recurringEventId ? (e.originalStartTime ?? e.start) : undefined;
  return prevue?.date ?? (prevue?.dateTime ? new Date(prevue.dateTime).toISOString() : '');
};

function lireEvenement(e: EvenementGoogle): EvenementLu[] {
  const [debut, fin] = [instantDe(e.start ?? {}), instantDe(e.end ?? {})];
  if (!e.id || !debut || !fin || e.status === 'cancelled') return [];
  const personnes = (e.attendees ?? []).filter((a) => a.email && !a.resource);
  const moi = personnes.find((a) => a.self);
  const reponse = (r: string | undefined): Reponse => REPONSES[r ?? ''] ?? 'attente';
  return [
    {
      cle: e.id,
      uid: e.iCalUID ?? `${e.recurringEventId ?? e.id}@google.com`,
      occurrence: occurrenceDe(e),
      titre: e.summary ?? '',
      description: e.description ?? null,
      lieu: e.location ?? null,
      debut,
      fin,
      journee: !e.start?.dateTime,
      occupe: e.transparency !== 'transparent',
      organisateur: e.organizer?.email?.toLowerCase() ?? null,
      invites: personnes
        .filter((a) => !a.self)
        .map((a) => ({
          adresse: a.email!.toLowerCase(),
          nom: a.displayName ?? null,
          reponse: reponse(a.responseStatus),
        })),
      maReponse: moi ? reponse(moi.responseStatus) : null,
      lienVisio:
        e.hangoutLink ??
        e.conferenceData?.entryPoints?.find((p) => p.entryPointType === 'video')?.uri ??
        visioDans(e.location ?? null) ??
        visioDans(e.description ?? null),
      lien: e.htmlLink ?? null,
      couleur: COULEURS_EVENEMENT[e.colorId ?? ''] ?? null,
      // Google déplie la série : sa règle n'est que sur l'événement d'origine.
      regle: null,
      rappelMin: e.reminders?.overrides?.find((r) => r.method === 'popup')?.minutes ?? null,
      idOs: e.extendedProperties?.private?.[CLE_RDV_OS] ?? null,
      version: e.etag ?? '',
    },
  ];
}

type AgendaGoogle = {
  id?: string;
  summary?: string;
  summaryOverride?: string;
  primary?: boolean;
  accessRole?: string;
  backgroundColor?: string;
};
const lireAgenda = (c: AgendaGoogle): AgendaLu[] =>
  c.id
    ? [
        {
          cle: c.id,
          nom: c.summaryOverride ?? c.summary ?? c.id,
          couleur: c.backgroundColor ?? null,
          droits: DROITS[c.accessRole ?? ''] ?? 'lecture',
          principal: c.primary === true,
          aMoi: c.accessRole === 'owner',
          genre: c.id.includes('#holiday@') ? 'feries' : 'simple',
        },
      ]
    : [];

export function sourceGoogle(
  ctx: Pick<SyncCtx, 'secrets' | 'instance'>,
  // `enPlus` : agendas lus par leur identifiant, sans être dans la liste du compte.
  { enPlus = [], ...options }: GoogleOptions & { enPlus?: string[] } = {},
): SourceAgenda {
  const api = googleApi(ctx, options);
  async function toutes<T>(chemin: string, params: Record<string, string>): Promise<T[]> {
    const items: T[] = [];
    let suite: string | undefined;
    do {
      const q = new URLSearchParams({ ...params, ...(suite ? { pageToken: suite } : {}) });
      const page = await api.request<{ nextPageToken?: string; items?: T[] }>(
        'GET',
        `${CALENDAR}${chemin}?${q.toString()}`,
      );
      items.push(...(page.items ?? []));
      suite = page.nextPageToken;
    } while (suite);
    return items;
  }
  return {
    fournisseur: 'google',
    adresses: async () => [await compteAgenda(ctx, options)],
    async agendas() {
      const lus = (
        await toutes<AgendaGoogle>('/users/me/calendarList', { maxResults: '250' })
      ).flatMap(lireAgenda);
      for (const id of enPlus) {
        if (id === 'primary' || lus.some((a) => a.cle === id)) continue;
        try {
          const c = await api.request<AgendaGoogle>(
            'GET',
            `${CALENDAR}/calendars/${encodeURIComponent(id)}`,
          );
          lus.push(...lireAgenda({ ...c, id }));
        } catch (erreur) {
          if (!(erreur instanceof GoogleError && [403, 404].includes(erreur.status))) throw erreur;
          // Identifiant inconnu ou accès retiré : sa lecture échouera, et l'écran le dira.
          lus.push(...lireAgenda({ id }));
        }
      }
      return lus;
    },
    // Toute la période à chaque fois : Google ne sait pas donner les seuls changements d'une période.
    async lire(agenda: string, _depuis: unknown, { du, au }: Periode) {
      const items = await toutes<EvenementGoogle>(
        `/calendars/${encodeURIComponent(agenda)}/events`,
        {
          timeMin: du.toISOString(),
          timeMax: au.toISOString(),
          singleEvents: 'true',
          maxResults: '2500',
          fields: CHAMPS,
        },
      );
      return { evenements: items.flatMap(lireEvenement) };
    },
  };
}
