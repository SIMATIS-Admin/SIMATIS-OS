import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { decrireInvites } from '../agenda/invites.js';
import { prisDe } from '../agenda/prises.js';
import { agendaEvenements, agendas, type LigneEvenement } from '../agenda/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { creneauxCites } from '../mail/creneaux-cites.js';
import { htmlEnTexte } from '../mail/en-texte.js';
import { boiteDe } from './boite.js';
import { estVisible } from './copie.js';
import { heureConfirmee, revientDessus } from './heure-confirmee.js';
import { mailMessages } from './schema.js';
import { ecritDe } from './texte-cite.js';
import type { Adresse } from './types.js';

// Ce qui se dit au-dessus de la réponse, quand un client a donné son heure.
export type RdvConfirme = {
  debut: string;
  qui: string;
  // Ce que Marc a déjà à cette heure-là ; `libre` : rien, d'après son agenda.
  pris: string | null;
  libre: boolean;
  // `lien` : ce que devient celui de la visio, envoyé dans cette conversation.
  cree: { debut: string; visio: boolean; lien: 'envoye' | 'part' | 'non' } | null;
};

export type MailLu = {
  de: Adresse | null;
  recuLe: Date;
  deMoi: boolean;
  automatique: boolean;
  texte: string | null;
  html: string | null;
};
type Confirmation = { message: MailLu; adresse: string; debut: Date };
// `evenement` : à cette heure-là, avec elle ; `autres` : ses autres rendez-vous, de cette semaine-là.
export type Confirmee = Confirmation & {
  evenement: LigneEvenement | null;
  autres: LigneEvenement[];
};

const JOUR = 86_400_000;
const UNE_HEURE = 3_600_000;
// Une réponse se lit au début : la suite est une signature ou un vieux fil.
const DEBUT_DU_MAIL = 5_000;
// Bornée : sinon, un mail plein de « < » occuperait l'OS des minutes entières.
const HTML_CITE =
  /<blockquote|<[^<>]{1,300}(?:gmail_quote|yahoo_quoted|divRplyFwdMsg|appendonsend|moz-cite-prefix)/i;

function motsDe({ texte, html }: MailLu): string {
  const mots = texte?.trim() ? texte : htmlEnTexte((html ?? '').split(HTML_CITE)[0]!);
  return ecritDe(mots.slice(0, DEBUT_DU_MAIL));
}

// La dernière heure donnée dans les mails reçus depuis le dernier mot de Marc, du plus ancien au plus
// récent, brouillons exclus.
export function confirmationDe(messages: MailLu[]): Confirmation | null {
  const fin = messages.findLastIndex((m) => !m.deMoi) + 1;
  const debut = messages.slice(0, fin).findLastIndex((m) => m.deMoi) + 1;
  const proposes = messages
    .slice(0, debut)
    .filter((m) => m.deMoi)
    .flatMap((m) => creneauxCites(m.texte?.trim() ? m.texte : (m.html ?? ''), m.recuLe))
    .map((c) => c.debut);
  const apres: string[] = [];
  for (const message of messages.slice(debut, fin).toReversed()) {
    if (message.automatique || !message.de) continue;
    const mots = motsDe(message);
    const confirmee = heureConfirmee(mots, { ecritLe: message.recuLe, proposes });
    if (!confirmee) {
      apres.push(mots);
      continue;
    }
    // Sa signature, avec ses horaires, revient dans chaque mail.
    const deja = new Set(mots.split('\n').map((l) => l.trim()));
    const neuf = (m: string) => m.split('\n').filter((l) => !deja.has(l.trim()));
    if (apres.some((m) => revientDessus(neuf(m).join('\n'), confirmee))) return null;
    return { message, adresse: message.de.adresse.toLowerCase(), debut: confirmee };
  }
  return null;
}

// Les heures confirmées et encore à venir, avec le rendez-vous de l'agenda qui y répond déjà.
export async function confirmees(
  tx: Tx,
  conversations: Map<string, MailLu[]>,
  maintenant: Date,
): Promise<Map<string, Confirmee>> {
  const lues = [...conversations].flatMap(([id, messages]) => {
    const c = confirmationDe(messages);
    return c && c.debut > maintenant ? [{ id, ...c }] : [];
  });
  if (lues.length === 0) return new Map();
  const quand = lues.map((l) => l.debut.getTime());
  const e = agendaEvenements;
  const evenements = await tx
    .select({ e })
    .from(e)
    .innerJoin(agendas, eq(agendas.id, e.agendaId))
    .where(
      and(
        eq(e.instanceId, currentInstance),
        isNull(e.supprimeLe),
        isNull(agendas.supprimeLe),
        gte(e.debut, new Date(Math.min(...quand) - 7 * JOUR)),
        lte(e.debut, new Date(Math.max(...quand) + 7 * JOUR)),
      ),
    )
    .orderBy(asc(e.debut));
  return new Map(
    lues.flatMap(({ id, ...c }) => {
      const avecElle = evenements
        .map((l) => l.e)
        .filter((l) => [l.organisateur, ...l.invites.map((i) => i.adresse)].includes(c.adresse));
      const alheure = (l: LigneEvenement) => l.debut.getTime() === c.debut.getTime();
      const evenement = avecElle.find(alheure) ?? null;
      const autres = avecElle.filter((l) => !alheure(l));
      // Elle l'a organisé elle-même : son invitation a son propre bandeau.
      if (evenement?.organisateur === c.adresse) return [];
      return [[id, { ...c, evenement, autres }] as const];
    }),
  );
}

// Les heures confirmées dans ces conversations-là : leurs mails se relisent, quelques-unes à la fois.
export async function confirmeesDe(
  tx: Tx,
  ids: string[],
  maintenant: Date,
): Promise<Map<string, Confirmee>> {
  const boite = ids.length > 0 ? await boiteDe(tx) : null;
  if (!boite) return new Map();
  const miennes = [boite.adresse, ...boite.alias].map((a) => a.toLowerCase());
  const mails = await tx
    .select({
      conversationId: mailMessages.conversationId,
      de: mailMessages.de,
      recuLe: mailMessages.recuLe,
      automatique: mailMessages.automatique,
      texte: mailMessages.texte,
      html: sql<
        string | null
      >`case when coalesce(${mailMessages.texte}, '') = '' then ${mailMessages.html} end`,
      emplacements: mailMessages.emplacements,
    })
    .from(mailMessages)
    .where(
      and(eq(mailMessages.instanceId, currentInstance), inArray(mailMessages.conversationId, ids)),
    )
    .orderBy(asc(mailMessages.recuLe), asc(mailMessages.createdAt));
  const conversations = new Map<string, MailLu[]>(ids.map((id) => [id, []]));
  for (const m of mails) {
    if (!estVisible(m) || m.emplacements.includes('brouillons')) continue;
    const deMoi =
      m.emplacements.includes('envoyes') || (m.de !== null && miennes.includes(m.de.adresse));
    conversations.get(m.conversationId)!.push({ ...m, deMoi });
  }
  return confirmees(tx, conversations, maintenant);
}

export async function vueConfirmee(
  tx: Tx,
  c: Confirmee,
  // Ce que Marc a écrit depuis : ce qui est parti, ce qui part. `close` : il n'y a plus à proposer.
  { partis, enRoute, close }: { partis: string[]; enRoute: string[]; close: boolean },
): Promise<RdvConfirme | null> {
  const contient = (textes: string[], lien: string | null) =>
    lien !== null && textes.some((x) => x.includes(lien));
  const { debut } = c;
  // Marc a pu préférer une autre heure : le lien qu'il a envoyé dit laquelle.
  const e =
    c.evenement ?? c.autres.find((l) => contient([...partis, ...enRoute], l.lienVisio)) ?? null;
  if (!e && close) return null;
  const [gens] = (await decrireInvites(tx, [c.adresse])).gens;
  const fin = new Date(debut.getTime() + UNE_HEURE);
  const pris = e ? null : await prisDe(tx, { debut, fin });
  const [lu] =
    e || pris
      ? []
      : await tx
          .select({ id: agendas.id })
          .from(agendas)
          .where(
            and(
              eq(agendas.instanceId, currentInstance),
              eq(agendas.sorte, 'moi'),
              eq(agendas.suivi, true),
              isNotNull(agendas.releveLe),
              isNull(agendas.supprimeLe),
              inArray(agendas.fournisseur, ['google', 'infomaniak']),
            ),
          )
          .limit(1);
  return {
    debut: debut.toISOString(),
    qui: gens?.prenom ?? gens?.nom ?? c.message.de?.nom ?? c.adresse,
    pris,
    libre: lu !== undefined,
    cree: e && {
      debut: e.debut.toISOString(),
      visio: Boolean(e.lienVisio),
      lien: contient(partis, e.lienVisio)
        ? 'envoye'
        : contient(enRoute, e.lienVisio)
          ? 'part'
          : 'non',
    },
  };
}
