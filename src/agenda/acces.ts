import {
  and,
  asc,
  eq,
  gt,
  isNull,
  like,
  lt,
  ne,
  notExists,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import type { Intervalle } from '../connecteurs/google/creneaux.js';
import { GoogleError, type FetchLike } from '../connecteurs/google/oauth.js';
import { connexions, type Connexion } from '../connexions/schema.js';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { listInstances } from '../instances/service.js';
import { loadInstanceSecrets } from '../secrets.js';
import { SERVEUR_INFOMANIAK, sourceCaldav } from './caldav.js';
import { passageAgenda } from './copie.js';
import { DavError } from './dav.js';
import { rendezVous } from '../crm/schema.js';
import { PARIS } from './fuseau.js';
import { sourceGoogle } from './google.js';
import { releverLocaux, type Telecharger } from './lien.js';
import { PanneAgenda, raisonDe } from './panne.js';
import { agendaEvenements, agendas } from './schema.js';
import type { AgendaOuvert } from './types.js';

export const AGENDAS = ['google-agenda', 'infomaniak-agenda'];

const MINUTE = 60_000;
const FRAICHE = 10 * MINUTE;
// La minuterie passe toutes les cinq minutes ; sans marge, un passage sur deux ne lirait rien.
const RYTHME = 5 * MINUTE;
const REESSAYER = MINUTE;
const TROP_VIEILLE = 24 * 60 * MINUTE;
const PATIENCE = 8_000;

export type OuvrirAgenda = (instance: Instance, connexion: Connexion) => Promise<AgendaOuvert>;
export type AccesAgenda = {
  secretsDir: string;
  fetch?: FetchLike | undefined;
  ouvrir?: OuvrirAgenda;
  telecharger?: Telecharger | undefined;
};
export const accesDe = ({ secretsDir, fetch, ouvrir, telecharger }: AccesAgenda): AccesAgenda => ({
  secretsDir,
  fetch,
  telecharger,
  ...(ouvrir ? { ouvrir } : {}),
});
// `erreur` à côté de « ok » : le dernier relevé a échoué, mais la copie est assez récente pour servir.
export type EtatAgenda =
  | { etat: 'non_configure' }
  | { etat: 'ok'; releveLe: Date; erreur?: string }
  | { etat: 'erreur'; releveLe: Date | null; erreur: string };

const calendriersDe = (c: Pick<Connexion, 'reglages'>): string[] =>
  Array.isArray(c.reglages.calendriers) ? (c.reglages.calendriers as string[]) : ['primary'];

export const ouvrirSelon =
  ({ secretsDir, fetch }: AccesAgenda): OuvrirAgenda =>
  async (instance, c) => {
    const secrets = await loadInstanceSecrets(secretsDir, instance.slug);
    if (c.fournisseur === 'google-agenda')
      return sourceGoogle(
        { instance, secrets },
        { ...(fetch ? { fetch } : {}), enPlus: calendriersDe(c) },
      );
    const { INFOMANIAK_AGENDA_ID: identifiant, INFOMANIAK_AGENDA_MDP: motDePasse } = secrets;
    if (!identifiant || !motDePasse)
      throw new PanneAgenda(
        'Mot de passe d’application Infomaniak à saisir dans Paramètres > Connexions.',
      );
    return sourceCaldav({
      url: secrets.INFOMANIAK_AGENDA_URL ?? SERVEUR_INFOMANIAK,
      identifiant,
      motDePasse,
    });
  };

export async function connexionAgenda(tx: Tx): Promise<Connexion | null> {
  const [c] = await tx
    .select()
    .from(connexions)
    .where(and(eq(connexions.instanceId, currentInstance), eq(connexions.kind, 'agenda')));
  return c && AGENDAS.includes(c.fournisseur) && c.etat !== 'non_configuree' ? c : null;
}

const quand = (d: Date) =>
  `le ${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: PARIS })} à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: PARIS })}`;

function etatDe(c: Connexion, maintenant: Date): EtatAgenda {
  const releveLe = c.derniereSynchro;
  const erreur = c.derniereErreur;
  if (!releveLe) return { etat: 'erreur', releveLe, erreur: erreur ?? 'Agenda pas encore lu.' };
  if (maintenant.getTime() - releveLe.getTime() < TROP_VIEILLE)
    return { etat: 'ok', releveLe, ...(erreur ? { erreur } : {}) };
  return {
    etat: 'erreur',
    releveLe,
    erreur: `Agenda pas relu depuis ${quand(releveLe)}.${erreur ? ` ${erreur}` : ''}`,
  };
}

// Un relevé à la fois par espace : les demandes simultanées attendent le même.
const enCours = new Map<string, { fournisseur: string; passage: Promise<void> }>();

async function relever(
  db: Executor,
  instance: Instance,
  c: Connexion,
  deps: AccesAgenda,
  maintenant: Date,
): Promise<void> {
  const noter = (valeurs: PgUpdateSetSource<typeof connexions>) =>
    withInstance(db, instance.id, (tx) =>
      tx
        .update(connexions)
        .set({ ...valeurs, derniereTentative: maintenant })
        // Un autre agenda a pu être branché pendant la lecture.
        .where(and(eq(connexions.id, c.id), eq(connexions.fournisseur, c.fournisseur))),
    );
  try {
    const source = await (deps.ouvrir ?? ouvrirSelon(deps))(instance, c);
    const { adresses, releveLe, erreur } = await passageAgenda(db, instance, source, {
      maintenant,
      suivis: calendriersDe(c),
      confirme: c.reglages.passageConfirme === true,
    });
    await noter({
      etat: age(releveLe, maintenant) > TROP_VIEILLE ? 'erreur' : 'ok',
      derniereErreur: erreur,
      derniereSynchro: releveLe,
      // Seulement ce que le relevé apporte : Marc a pu changer un réglage entre-temps.
      reglages: sql`${connexions.reglages} || ${JSON.stringify({ adresses })}::jsonb`,
    });
  } catch (erreur) {
    const statut =
      erreur instanceof GoogleError
        ? erreur.status
        : erreur instanceof DavError
          ? erreur.statut
          : 0;
    // Autorisation retirée : Marc doit agir. Une simple panne, elle, passe tant que la copie sert.
    const agir = [400, 401].includes(statut) || age(c.derniereSynchro, maintenant) > TROP_VIEILLE;
    await noter({
      etat: agir ? 'erreur' : 'ok',
      derniereErreur: raisonDe(erreur),
    });
    throw erreur;
  }
}

function unReleve(...args: Parameters<typeof relever>): Promise<void> {
  const [, { id }, { fournisseur }] = args;
  const deja = enCours.get(id);
  if (deja?.fournisseur === fournisseur) return deja.passage;
  if (deja) return apresCeluiEnCours(...args);
  const passage = relever(...args).finally(() => enCours.delete(id));
  enCours.set(id, { fournisseur, passage });
  return passage;
}
// Le relevé en cours a commencé avant le geste de Marc : il ne sait rien de son choix.
async function apresCeluiEnCours(...args: Parameters<typeof relever>): Promise<void> {
  await enCours.get(args[1].id)?.passage.catch(() => undefined);
  return unReleve(...args);
}

const age = (d: Date | null, maintenant: Date) =>
  d ? maintenant.getTime() - d.getTime() : Infinity;
const patienter = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms).unref();
  });

// À appeler avant de lire l'agenda. Une copie récente suffit ; sinon le fournisseur est relu, sans
// faire attendre l'écran plus de `patience` quand une copie existe déjà.
export async function agendaAJour(
  db: Executor,
  instance: Instance,
  deps: AccesAgenda,
  {
    maintenant = new Date(),
    patience = PATIENCE,
    force = false,
  }: { maintenant?: Date; patience?: number; force?: boolean } = {},
): Promise<EtatAgenda> {
  const lire = () => withInstance(db, instance.id, connexionAgenda);
  const c = await lire();
  if (!c) return { etat: 'non_configure' };
  const recente =
    age(c.derniereSynchro, maintenant) < FRAICHE ||
    (c.derniereErreur !== null && age(c.derniereTentative, maintenant) < REESSAYER);
  if (recente && !force) return etatDe(c, maintenant);
  const passage = (force ? apresCeluiEnCours : unReleve)(db, instance, c, deps, maintenant).catch(
    () => undefined,
  );
  await (c.derniereSynchro ? Promise.race([passage, patienter(patience)]) : passage);
  const apres = await lire();
  return apres ? etatDe(apres, maintenant) : { etat: 'non_configure' };
}

const UNE_HEURE = 60 * MINUTE;
// Les agendas qui comptent et dont la copie est trop vieille pour proposer une heure à quelqu'un.
export async function agendasPerimes(tx: Tx, maintenant: Date): Promise<string[]> {
  const lignes = await tx
    .select({ nom: agendas.nom, nomChoisi: agendas.nomChoisi })
    .from(agendas)
    .where(
      and(
        eq(agendas.instanceId, currentInstance),
        eq(agendas.suivi, true),
        isNull(agendas.supprimeLe),
        ne(agendas.fournisseur, 'os'),
        or(
          isNull(agendas.releveLe),
          lt(agendas.releveLe, new Date(maintenant.getTime() - UNE_HEURE)),
        ),
      ),
    )
    .orderBy(asc(agendas.nom));
  return lignes.map((a) => a.nomChoisi ?? a.nom);
}

// Les heures où Marc n'est pas libre : les agendas qui comptent, et les rendez-vous créés dans l'OS
// que l'agenda n'a pas encore.
export async function heuresPrises(
  tx: Tx,
  // `sauf` : les identifiants possibles d'un événement qui ne se gêne pas lui-même.
  { du, au, sauf }: { du: Date; au: Date; sauf?: string[] },
): Promise<Intervalle[]> {
  const [e, r] = [agendaEvenements, rendezVous];
  const dansLAgenda = tx
    .selectDistinct({ debut: e.debut, fin: e.fin })
    .from(e)
    .innerJoin(agendas, eq(agendas.id, e.agendaId))
    .where(
      and(
        eq(e.instanceId, currentInstance),
        eq(agendas.suivi, true),
        isNull(agendas.supprimeLe),
        isNull(e.supprimeLe),
        eq(e.occupe, true),
        or(isNull(e.maReponse), ne(e.maReponse, 'non')),
        gt(e.fin, du),
        lt(e.debut, au),
        sauf ? notInArray(e.uid, sauf) : undefined,
      ),
    );
  const dansLOs = tx
    .select({ debut: sql<Date>`${r.debut}`, fin: sql<Date>`${r.fin}` })
    .from(r)
    .where(
      and(
        eq(r.instanceId, currentInstance),
        like(r.eventId, 'os:%'),
        ne(r.statut, 'ignore'),
        gt(r.fin, du),
        lt(r.debut, au),
        notExists(
          tx
            .select({ un: sql`1` })
            .from(e)
            .where(
              and(eq(e.instanceId, currentInstance), eq(e.idOs, r.eventId), isNull(e.supprimeLe)),
            ),
        ),
      ),
    );
  return [...(await dansLAgenda), ...(await dansLOs)]
    .map(({ debut, fin }) => ({ debut: new Date(debut), fin: new Date(fin) }))
    .sort((a, b) => a.debut.getTime() - b.debut.getTime() || a.fin.getTime() - b.fin.getTime());
}

export async function tournerAgendas(
  db: Executor,
  deps: AccesAgenda,
  signaler: (erreur: unknown, slug: string) => void,
  maintenant = new Date(),
): Promise<void> {
  for (const instance of await listInstances(db)) {
    try {
      await releverLocaux(db, instance, { telecharger: deps.telecharger, maintenant });
    } catch (erreur) {
      signaler(erreur, instance.slug);
    }
    try {
      const c = await withInstance(db, instance.id, connexionAgenda);
      if (c && age(c.derniereSynchro, maintenant) > RYTHME - MINUTE / 2)
        await unReleve(db, instance, c, deps, maintenant);
    } catch (erreur) {
      signaler(erreur, instance.slug);
    }
  }
}

export function startAgendas(
  db: Executor,
  {
    everyMs = RYTHME,
    onError,
    ...deps
  }: AccesAgenda & { everyMs?: number; onError: (erreur: unknown, slug: string) => void },
): () => void {
  let occupe = false;
  const passer = () => {
    if (occupe) return;
    occupe = true;
    tournerAgendas(db, deps, onError)
      .catch((erreur: unknown) => onError(erreur, ''))
      .finally(() => {
        occupe = false;
      });
  };
  passer();
  const timer = setInterval(passer, everyMs);
  return () => clearInterval(timer);
}
