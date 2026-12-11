import { composerNom } from '../../crm/nom-contact.js';
import { canalDe, typeActivite } from '../../crm/type-tache.js';
import type { HsObject, HsPipeline } from './client.js';
import type { Etape } from './reglages.js';

// Properties requested for each object type. Excluded fields are removed before the request, so
// they are absent from the answer and never overwrite the local value.
export const PROPRIETES = {
  companies: ['name', 'industry', 'city', 'numberofemployees', 'domain', 'annualrevenue'],
  contacts: ['firstname', 'lastname', 'email', 'phone', 'jobtitle', 'associatedcompanyid'],
  deals: [
    'dealname',
    'dealstage',
    'pipeline',
    'amount',
    'closedate',
    'hubspot_owner_id',
    'closed_lost_reason',
    'notes_last_updated',
  ],
  notes: ['hs_note_body', 'hs_timestamp'],
  calls: ['hs_call_title', 'hs_call_body', 'hs_timestamp'],
  // Email bodies are never copied: the subject is enough for the history.
  emails: ['hs_email_subject', 'hs_timestamp'],
  meetings: ['hs_meeting_title', 'hs_meeting_start_time', 'hs_timestamp'],
  tasks: [
    'hs_task_subject',
    'hs_task_body',
    'hs_task_type',
    'hs_timestamp',
    'hs_task_status',
    'hs_task_completion_date',
    'hs_lastmodifieddate',
  ],
};

export const proprietes = (type: keyof typeof PROPRIETES, exclus: string[]) =>
  PROPRIETES[type].filter((p) => !exclus.includes(p));

// Only keys present in the answer: an absent property leaves the local value untouched.
function present<T extends Record<string, unknown>>(values: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(values).filter(([, v]) => v !== undefined),
  ) as Partial<T>;
}

const has = (h: HsObject, key: string) => Object.hasOwn(h.properties, key);
const text = (h: HsObject, key: string) => (has(h, key) ? (h.properties[key] ?? null) : undefined);
const date = (h: HsObject, key: string) => {
  if (!has(h, key)) return undefined;
  const v = h.properties[key];
  return v ? new Date(v) : null;
};
const int = (h: HsObject, key: string) => {
  if (!has(h, key)) return undefined;
  const n = Number.parseFloat(h.properties[key] ?? '');
  return Number.isFinite(n) ? Math.round(n) : null;
};

export function mapCompany(h: HsObject) {
  return {
    nom: h.properties.name || `Entreprise HubSpot ${h.id}`,
    ...present({
      secteur: text(h, 'industry'),
      ville: text(h, 'city'),
      taille: int(h, 'numberofemployees'),
      domaine: text(h, 'domain'),
    }),
  };
}

export function mapContact(h: HsObject) {
  const prenom = h.properties.firstname?.trim() || null;
  const nomFamille = h.properties.lastname?.trim() || null;
  return {
    nom: composerNom(prenom, nomFamille) || h.properties.email || `Contact HubSpot ${h.id}`,
    prenom,
    nomFamille,
    ...present({
      email: text(h, 'email'),
      telephone: text(h, 'phone'),
      fonction: text(h, 'jobtitle'),
    }),
    entrepriseSourceId: h.properties.associatedcompanyid ?? null,
  };
}

// Stage list of every deal pipeline, in display order. A closed stage with probability 1 is won.
export function mapStages(pipelines: HsPipeline[]): Etape[] {
  const multiple = pipelines.length > 1;
  return pipelines.flatMap((p, pi) =>
    [...p.stages]
      .sort((a, b) => a.displayOrder - b.displayOrder)
      .map((s) => {
        const clos =
          s.metadata?.isClosed === 'true' || s.id === 'closedwon' || s.id === 'closedlost';
        const gagne =
          s.id === 'closedwon' || (clos && Number.parseFloat(s.metadata?.probability ?? '0') >= 1);
        const p100 = Number.parseFloat(s.metadata?.probability ?? '');
        return {
          id: s.id,
          label: multiple ? `${p.label} : ${s.label}` : s.label,
          ordre: pi * 1000 + s.displayOrder,
          clos,
          gagne,
          pipeline: p.id,
          // Stage probability (weighted pipeline value), absent when HubSpot gives none.
          probabilite: Number.isFinite(p100) ? Math.round(p100 * 100) : null,
        };
      }),
  );
}

const ENTITES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
  apos: "'",
  nbsp: ' ',
};

// HubSpot bodies are HTML: plain text for the history, cut to `max` characters.
export function texteBrut(html: string | null | undefined, max = 2000): string | null {
  if (!html) return null;
  const texte = html
    .replace(/<br\s*\/?>|<\/p>|<\/div>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#39|[a-z]+);/gi, (m, e: string) => ENTITES[e.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ')
    .trim();
  if (!texte) return null;
  return texte.length > max ? `${texte.slice(0, max - 1)}…` : texte;
}

export const ENGAGEMENTS = {
  notes: 'note',
  calls: 'appel',
  emails: 'email',
  meetings: 'reunion',
} as const;

export function mapEngagement(objet: keyof typeof ENGAGEMENTS, h: HsObject) {
  const p = h.properties;
  const at = p.hs_meeting_start_time ?? p.hs_timestamp ?? p.hs_lastmodifieddate;
  return {
    type: ENGAGEMENTS[objet],
    titre: p.hs_call_title ?? p.hs_email_subject ?? p.hs_meeting_title ?? null,
    resume: texteBrut(p.hs_note_body ?? p.hs_call_body),
    at: at ? new Date(at) : new Date(0),
  };
}

// Stage entry dates, for the deal progress bar: hs_v2_date_entered_<stage> on current portals,
// hs_date_entered_<stage> on older ones.
export const proprietesDatesEtapes = (etapes: Etape[]) =>
  etapes.flatMap((e) => [`hs_v2_date_entered_${e.id}`, `hs_date_entered_${e.id}`]);

function datesEtapes(h: HsObject, etapes: Etape[]) {
  const dates: Record<string, string> = {};
  for (const e of etapes) {
    const v = h.properties[`hs_v2_date_entered_${e.id}`] ?? h.properties[`hs_date_entered_${e.id}`];
    if (v) dates[e.id] = v;
  }
  return dates;
}

export function mapDeal(h: HsObject, etapes: Etape[]) {
  const stage = h.properties.dealstage ?? '';
  const etape = etapes.find((e) => e.id === stage);
  const clos = etape?.clos ? (etape.gagne ? 'gagne' : 'perdu') : null;
  const closedate = text(h, 'closedate');
  return {
    titre: h.properties.dealname || `Transaction HubSpot ${h.id}`,
    etape: stage,
    clos: clos,
    etapesDates: datesEtapes(h, etapes),
    ...present({
      montant: int(h, 'amount'),
      echeance: closedate === undefined ? undefined : (closedate?.slice(0, 10) ?? null),
      proprietaire: text(h, 'hubspot_owner_id'),
      motif: text(h, 'closed_lost_reason'),
      derniereActivite: date(h, 'notes_last_updated'),
    }),
  };
}

export function mapTask(h: HsObject) {
  const titre = h.properties.hs_task_subject || `Tâche HubSpot ${h.id}`;
  const due = h.properties.hs_timestamp;
  const done = h.properties.hs_task_status === 'COMPLETED';
  const doneAt = h.properties.hs_task_completion_date ?? h.properties.hs_lastmodifieddate;
  const type = typeActivite(titre, h.properties.hs_task_type);
  return {
    titre,
    type,
    canal: canalDe(type),
    echeance: due ? new Date(due) : null,
    faitAt: done && doneAt ? new Date(doneAt) : null,
    ...present({ notes: text(h, 'hs_task_body') }),
  };
}
