import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { contactsParEmails } from '../crm/emails.js';
import { contacts, entreprises } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { prenomDe } from '../mail/gabarit.js';
import { mailConversations } from '../messages/schema.js';
import { lireTitre } from '../visio/nomenclature.js';
import { agendaEvenements } from './schema.js';

export type InviteDecrit = {
  adresse: string;
  nom: string | null;
  prenom: string | null;
  entreprise: string | null;
};

const PREFIXES = /^\s*(?:(?:re|rép|tr|fwd?)\s*:\s*)+/i;
// Ce qu'écrit un agenda n'est pas un sujet de conversation.
const D_AGENDA =
  /^(?:(?:év[èé]nement )?(?:acceptée?|refusée?|annulée?)|à confirmer|provisoire|invitation|rendez-vous|notre (?:visio|rendez-vous)|.{1,100} a (?:accepté|refusé|décliné) l.invitation)(?!\p{L})/iu;
const THEMES = 2;
const TITRES = 500;

const cleDe = (nom: string) =>
  nom
    .normalize('NFD')
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .toLowerCase();
// Les clients comme Marc les écrit dans ses titres : la fiche, elle, peut être en minuscules.
async function commeMarcLesEcrit(tx: Tx): Promise<Map<string, string>> {
  const e = agendaEvenements;
  const titres = await tx
    .select({ titre: e.titre })
    .from(e)
    .where(and(eq(e.instanceId, currentInstance), sql`${e.titre} ~* '^\\s*[VPTB]\\s*-.*\\sx\\s'`))
    .groupBy(e.titre)
    .orderBy(sql`max(${e.debut}) desc`)
    .limit(TITRES);
  const ecrits = new Map<string, string>();
  for (const { titre } of titres) {
    const client = lireTitre(titre)?.client;
    if (client && !ecrits.has(cleDe(client))) ecrits.set(cleDe(client), client);
  }
  return ecrits;
}

// De quoi saluer les invités, nommer le rendez-vous, et proposer de quoi parler.
export async function decrireInvites(
  tx: Tx,
  adresses: string[],
): Promise<{ gens: InviteDecrit[]; themes: string[] }> {
  const voulues = [...new Set(adresses.map((a) => a.trim().toLowerCase()))];
  if (voulues.length === 0) return { gens: [], themes: [] };
  const ids = await contactsParEmails(tx, voulues);
  const fiches = ids.size
    ? await tx
        .select({
          id: contacts.id,
          nom: contacts.nom,
          prenom: contacts.prenom,
          entreprise: entreprises.nom,
        })
        .from(contacts)
        .leftJoin(entreprises, eq(entreprises.id, contacts.entrepriseId))
        .where(
          and(eq(contacts.instanceId, currentInstance), inArray(contacts.id, [...ids.values()])),
        )
    : [];
  const c = mailConversations;
  const echanges = await tx
    .select({ objet: c.objet, interlocuteurs: c.interlocuteurs })
    .from(c)
    .where(
      and(
        eq(c.instanceId, currentInstance),
        eq(c.spam, false),
        eq(c.corbeille, false),
        sql`exists (select 1 from jsonb_array_elements(${c.interlocuteurs}) i
          where lower(i->>'adresse') in ${voulues})`,
      ),
    )
    .orderBy(desc(c.dernierAt))
    .limit(50);
  const nomVu = (adresse: string) =>
    echanges
      .flatMap((e) => e.interlocuteurs)
      .find((i) => i.nom && i.adresse.toLowerCase() === adresse)?.nom ?? null;
  const ecrits = fiches.some((f) => f.entreprise) ? await commeMarcLesEcrit(tx) : null;
  const gens = voulues.map((adresse) => {
    const fiche = fiches.find((f) => f.id === ids.get(adresse));
    const nom = fiche?.nom ?? nomVu(adresse);
    return {
      adresse,
      nom,
      prenom: fiche?.prenom?.trim() || (nom && prenomDe(nom)) || null,
      entreprise: fiche?.entreprise
        ? (ecrits?.get(cleDe(fiche.entreprise)) ?? fiche.entreprise)
        : null,
    };
  });
  const themes = new Map<string, string>();
  for (const { objet } of echanges) {
    const theme = (objet ?? '').replace(PREFIXES, '').trim();
    const cle = theme.toLowerCase();
    if (theme && !D_AGENDA.test(theme) && !themes.has(cle)) themes.set(cle, theme);
  }
  return { gens, themes: [...themes.values()].slice(0, THEMES) };
}
