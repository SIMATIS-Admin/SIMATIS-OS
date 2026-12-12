import { randomUUID } from 'node:crypto';
import { messageLibre, type Message } from 'os-agents-relay';
import { z } from 'zod';
import type { ContenuPartage } from './partage-vue.js';

// Le profil « plan/1 » : le plan d'action d'un client voyage par le relais dans un message libre
// existant (type « info »). Le kit et le relais ne changent pas : le profil se reconnaît à
// `metadata.profil` et à une partie `data`, et un CRM qui l'ignore y voit un simple message.
// Le format est décrit pour la brique client dans docs/PROFIL-PLAN-RELAIS.md.
export const PROFIL_PLAN = 'plan/1';

// Le relais prend 256 Ko par requête ; on reste très en dessous pour l'enveloppe et le JSON autour.
export const TAILLE_PARTIE = 120_000;

export type PartiePlan = {
  profil: typeof PROFIL_PLAN;
  genre: 'plan';
  instantane: string;
  partie: number;
  parties: number;
  planId: string;
  // Identifiant de la personne dans le CRM du client.
  personne: string;
  publieLe: string;
  empreinte: string;
  contenu: Partial<ContenuPartage>;
};

const taille = (donnees: unknown) => Buffer.byteLength(JSON.stringify(donnees));

function envelopper(donnees: Record<string, unknown>, sujet: string, texte: string): Message {
  const m = messageLibre({ type: 'info', sujet, texte });
  m.parts.push({ kind: 'data', data: donnees });
  m.metadata = { ...m.metadata, profil: PROFIL_PLAN };
  return m;
}

const donneeDe = (m: Message): Record<string, unknown> | null => {
  const part = m.parts.find((p) => p.kind === 'data');
  return part && part.kind === 'data' ? part.data : null;
};

export function estMessagePlan(m: Message): boolean {
  const meta = m.metadata;
  return meta?.['profil'] === PROFIL_PLAN && donneeDe(m)?.['profil'] === PROFIL_PLAN;
}

// Le plan de la personne en entier, en parties : la première porte le plan, les chantiers, les jalons,
// les indicateurs et les propositions ; chaque action voyage avec ses responsabilités. Le client
// remplace sa copie quand toutes les parties d'un même instantané sont arrivées.
export function messagesInstantane(a: {
  planId: string;
  refClient: string;
  publieLe: string;
  empreinte: string;
  contenu: ContenuPartage;
  tailleMax?: number;
}): Message[] {
  const max = a.tailleMax ?? TAILLE_PARTIE;
  const instantane = randomUUID();
  const entete = {
    profil: PROFIL_PLAN,
    genre: 'plan' as const,
    instantane,
    // Largeur maximale des compteurs : la mesure ne dépend pas du nombre final de parties.
    partie: 9999,
    parties: 9999,
    planId: a.planId,
    personne: a.refClient,
    publieLe: a.publieLe,
    empreinte: a.empreinte,
  };
  const { actions, responsabilites, ...reste } = a.contenu;
  const dEntree = new Map<string, ContenuPartage['responsabilites']>();
  for (const r of responsabilites) dEntree.set(r.actionId, [...(dEntree.get(r.actionId) ?? []), r]);

  const groupes: Partial<ContenuPartage>[] = [{ ...reste, actions: [], responsabilites: [] }];
  for (const action of actions) {
    const courant = groupes[groupes.length - 1]!;
    const essai = {
      ...courant,
      actions: [...(courant.actions ?? []), action],
      responsabilites: [...(courant.responsabilites ?? []), ...(dEntree.get(action.id) ?? [])],
    };
    if (taille({ ...entete, contenu: essai }) > max && (courant.actions ?? []).length > 0) {
      groupes.push({
        actions: [action],
        responsabilites: dEntree.get(action.id) ?? [],
      });
    } else {
      groupes[groupes.length - 1] = essai;
    }
  }
  return groupes.map((contenu, i) =>
    envelopper(
      { ...entete, partie: i + 1, parties: groupes.length, contenu },
      `Plan d’action : mise à jour (partie ${i + 1} sur ${groupes.length})`,
      `Mise à jour du plan d’action, partie ${i + 1} sur ${groupes.length}. Message pour le module « plan » du CRM : rien à lire ici.`,
    ),
  );
}

// Côté client : remet les parties d'un instantané dans l'ordre et en refait le contenu.
export function assemblerInstantane(parties: PartiePlan[]): ContenuPartage {
  const premiere = parties[0];
  if (!premiere) throw new Error('Instantané incomplet : aucune partie');
  const attendu = premiere.parties;
  const ordre = [...parties].sort((x, y) => x.partie - y.partie);
  const complet =
    ordre.length === attendu &&
    ordre.every((p, i) => p.instantane === premiere.instantane && p.partie === i + 1);
  if (!complet) throw new Error(`Instantané incomplet : ${ordre.length} partie(s) sur ${attendu}`);
  const base = ordre[0]!.contenu;
  return {
    ...(base as ContenuPartage),
    actions: ordre.flatMap((p) => p.contenu.actions ?? []),
    responsabilites: ordre.flatMap((p) => p.contenu.responsabilites ?? []),
  };
}

// L'accès est révoqué, expiré ou le plan est clos : le client efface sa copie pour cette personne.
export function messageRetrait(a: { planId: string; refClient: string }): Message {
  return envelopper(
    { profil: PROFIL_PLAN, genre: 'retrait', planId: a.planId, personne: a.refClient },
    'Plan d’action : retrait',
    'Le plan d’action n’est plus partagé avec cette personne : le module « plan » du CRM efface sa copie.',
  );
}

const commun = {
  id: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  planId: z.uuid(),
  personne: z.string().min(1).max(200),
  recuLe: z.iso.datetime({ offset: true }),
  actionId: z.uuid(),
};
const retourRelaisSchema = z.discriminatedUnion('type', [
  z.object({
    ...commun,
    type: z.literal('avancement'),
    statut: z.enum(['en_cours', 'faite', 'bloquee']),
    avancement: z.number().int().min(0).max(100).nullish(),
  }),
  z.object({
    ...commun,
    type: z.literal('proposition'),
    nouvelleFin: z.iso.date(),
    motif: z.string().trim().max(1000).default(''),
  }),
]);
export type RetourRelais = z.infer<typeof retourRelaisSchema>;

// Ce que le client signale : un avancement ou une proposition de date de fin. Les droits sont
// vérifiés ailleurs (même règle que pour le site) ; ici, seulement la forme.
export function lireRetourRecu(
  m: Message,
): { ok: true; retour: RetourRelais } | { ok: false; raison: string } {
  const d = donneeDe(m);
  if (!d || d['profil'] !== PROFIL_PLAN || d['genre'] !== 'retour') {
    return { ok: false, raison: 'Pas un retour du profil plan/1' };
  }
  const corps = Object.fromEntries(
    Object.entries(d).filter(([cle]) => cle !== 'profil' && cle !== 'genre'),
  );
  const lu = retourRelaisSchema.safeParse(corps);
  if (!lu.success) {
    return { ok: false, raison: lu.error.issues[0]?.message ?? 'Retour mal formé' };
  }
  return { ok: true, retour: lu.data };
}
