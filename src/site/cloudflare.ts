import { z } from 'zod';
import type { FetchLike } from '../connecteurs/google/oauth.js';
import type { periodes, RapportSite } from './analytics.js';

// Website audience counted by Cloudflare Web Analytics, read-only. Without cookie nor visitor
// identity, Cloudflare counts visits (arrivals from elsewhere), never distinct visitors.

const API = 'https://api.cloudflare.com/client/v4/graphql';
// Line of secrets/instances/<slug>.env holding the key.
export const CLE_CLOUDFLARE = 'CLOUDFLARE_ANALYTICS_TOKEN';
const MOIS_LUS = 6;

export type AccesCloudflare = { compte: string; hote: string; cle: string };
export type Visites = { visites: number; pagesVues: number };

export type RapportVisites = Pick<
  RapportSite,
  'periode' | 'precedente' | 'demandes' | 'genereLe'
> & {
  source: 'cloudflare';
  hote: string;
  actuel: Visites;
  // Null when Cloudflare no longer keeps the whole previous period.
  precedent: Visites | null;
  mois: { mois: string; visites: number }[];
  // Referring site; empty for a direct access.
  sources: { source: string; visites: number }[];
  pages: { chemin: string; vues: number; visites: number }[];
};

class ErreurCloudflare extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

// Cloudflare's refusals, in words Marc can act on.
export function messageCloudflare(error: unknown): string {
  const brut = error instanceof Error ? error.message : String(error);
  if (
    (error instanceof ErreurCloudflare && [401, 403].includes(error.status)) ||
    /authenticat|authoriz|permission|access/i.test(brut)
  ) {
    return 'Cloudflare refuse cette clé : vérifiez l’identifiant du compte, et que la clé a le droit « Account Analytics : Read ».';
  }
  return `Cloudflare injoignable (${brut}).`;
}

const groupesSchema = z.array(
  z.object({
    count: z.number(),
    sum: z.object({ visits: z.number() }),
    dimensions: z
      .object({ refererHost: z.string().optional(), requestPath: z.string().optional() })
      .optional(),
  }),
);
type Groupes = z.infer<typeof groupesSchema>;

const reponseSchema = z.object({
  data: z
    .object({ viewer: z.object({ accounts: z.array(z.record(z.string(), z.unknown())) }) })
    .nullish(),
  errors: z.array(z.object({ message: z.string() })).nullish(),
});

async function interroger(
  { compte, hote, cle }: AccesCloudflare,
  corps: string,
  fetch: FetchLike,
  avecHote: boolean,
): Promise<Record<string, unknown>> {
  const response = await fetch(API, {
    method: 'POST',
    headers: { authorization: `Bearer ${cle}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      query: `query ($compte: string!${avecHote ? ', $hote: string!' : ''}) {
        viewer { accounts(filter: { accountTag: $compte }) { ${corps} } }
      }`,
      variables: avecHote ? { compte, hote } : { compte },
    }),
  });
  const lu = reponseSchema.safeParse(await response.json().catch(() => null));
  // GraphQL errors come with a 200 status.
  const erreurs = lu.data?.errors?.map((e) => e.message).join(' ; ');
  if (!response.ok || erreurs || !lu.success) {
    throw new ErreurCloudflare(erreurs || `réponse ${response.status}`, response.status);
  }
  const donnees = lu.data.data?.viewer.accounts[0];
  if (!donnees) throw new ErreurCloudflare('compte inconnu', 403);
  return donnees;
}

// First day that can be asked for: Cloudflare refuses a whole query reaching further back.
// Doubles as the check of a new key.
export async function premierJourLisible(
  acces: AccesCloudflare,
  fetch: FetchLike,
  now: Date,
): Promise<string> {
  const donnees = await interroger(
    acces,
    'settings { rumPageloadEventsAdaptiveGroups { notOlderThan } }',
    fetch,
    false,
  );
  const { settings } = z
    .object({
      settings: z.object({
        rumPageloadEventsAdaptiveGroups: z.object({ notOlderThan: z.number() }),
      }),
    })
    .parse(donnees);
  // The oldest day is only kept in part: start on the next one.
  const age = settings.rumPageloadEventsAdaptiveGroups.notOlderThan - 86_400;
  return new Date(now.getTime() - age * 1000).toISOString().slice(0, 10);
}

// The last six calendar months up to `au`, without those Cloudflare no longer keeps in full: a
// truncated month would read as a drop in traffic.
export function moisLus(au: string, premierJour: string) {
  const [annee, mois] = au.split('-').map(Number) as [number, number];
  return Array.from({ length: MOIS_LUS }, (_, k) => {
    const rang = mois - MOIS_LUS + k;
    const du = new Date(Date.UTC(annee, rang, 1)).toISOString().slice(0, 10);
    const fin = new Date(Date.UTC(annee, rang + 1, 0)).toISOString().slice(0, 10);
    return { mois: du.slice(0, 7), du, au: fin < au ? fin : au };
  }).filter((m) => m.du >= premierJour);
}

const groupe = (
  alias: string,
  { du, au }: { du: string; au: string },
  detail?: { dimension: string; ordre: string; limite: number },
) => `${alias}: rumPageloadEventsAdaptiveGroups(
    limit: ${detail?.limite ?? 1}
    ${detail ? `orderBy: [${detail.ordre}]` : ''}
    filter: {
      requestHost: $hote
      bot: 0
      datetime_geq: "${du}T00:00:00Z"
      datetime_leq: "${au}T23:59:59Z"
    }
  ) { count sum { visits } ${detail ? `dimensions { ${detail.dimension} }` : ''} }`;

const total = (groupes: Groupes): Visites => ({
  visites: groupes[0]?.sum.visits ?? 0,
  pagesVues: groupes[0]?.count ?? 0,
});

export async function lireVisites(
  acces: AccesCloudflare,
  p: ReturnType<typeof periodes>,
  demandes: RapportSite['demandes'],
  fetch: FetchLike,
  now: Date,
): Promise<RapportVisites> {
  const premierJour = await premierJourLisible(acces, fetch, now);
  const avecPrecedent = p.precedente.du >= premierJour;
  const mois = moisLus(p.periode.au, premierJour);
  const donnees = await interroger(
    acces,
    [
      groupe('actuel', p.periode),
      ...(avecPrecedent ? [groupe('precedent', p.precedente)] : []),
      groupe('sources', p.periode, {
        dimension: 'refererHost',
        ordre: 'sum_visits_DESC',
        limite: 8,
      }),
      groupe('pages', p.periode, { dimension: 'requestPath', ordre: 'count_DESC', limite: 10 }),
      ...mois.map((m, k) => groupe(`m${k}`, m)),
    ].join('\n'),
    fetch,
    true,
  );
  const lire = (alias: string) => groupesSchema.parse(donnees[alias] ?? []);
  return {
    source: 'cloudflare',
    hote: acces.hote,
    periode: p.periode,
    precedente: p.precedente,
    actuel: total(lire('actuel')),
    precedent: avecPrecedent ? total(lire('precedent')) : null,
    demandes,
    mois: mois.map((m, k) => ({ mois: m.mois, visites: total(lire(`m${k}`)).visites })),
    sources: lire('sources')
      .filter((g) => g.sum.visits > 0)
      .map((g) => ({ source: g.dimensions?.refererHost ?? '', visites: g.sum.visits })),
    pages: lire('pages').map((g) => ({
      chemin: g.dimensions?.requestPath ?? '',
      vues: g.count,
      visites: g.sum.visits,
    })),
    genereLe: now.toISOString(),
  };
}
