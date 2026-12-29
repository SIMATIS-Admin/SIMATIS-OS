import { and, asc, eq, gt, isNull, lt, ne, or } from 'drizzle-orm';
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
import { PARIS } from './fuseau.js';
import { sourceGoogle } from './google.js';
import { agendaEvenements, agendas } from './schema.js';
import type { SourceAgenda } from './types.js';

export const AGENDAS = ['google-agenda', 'infomaniak-agenda'];

const MINUTE = 60_000;
const FRAICHE = 10 * MINUTE;
// La minuterie passe toutes les cinq minutes ; sans marge, un passage sur deux ne lirait rien.
const RYTHME = 5 * MINUTE;
const REESSAYER = MINUTE;
const TROP_VIEILLE = 24 * 60 * MINUTE;
const PATIENCE = 8_000;

export type OuvrirAgenda = (instance: Instance, connexion: Connexion) => Promise<SourceAgenda>;
export type AccesAgenda = {
  secretsDir: string;
  fetch?: FetchLike | undefined;
  ouvrir?: OuvrirAgenda;
};
// `erreur` à côté de « ok » : le dernier relevé a échoué, mais la copie est assez récente pour servir.
export type EtatAgenda =
  | { etat: 'non_configure' }
  | { etat: 'ok'; releveLe: Date; erreur?: string }
  | { etat: 'erreur'; releveLe: Date | null; erreur: string };

const calendriersDe = (c: Pick<Connexion, 'reglages'>): string[] =>
  Array.isArray(c.reglages.calendriers) ? (c.reglages.calendriers as string[]) : ['primary'];

const ouvrirSelon =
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
      throw new Error(
        'Mot de passe d’application Infomaniak à saisir dans Paramètres > Connexions.',
      );
    return sourceCaldav({
      url: secrets.INFOMANIAK_AGENDA_URL ?? SERVEUR_INFOMANIAK,
      identifiant,
      motDePasse,
    });
  };

async function connexionAgenda(tx: Tx): Promise<Connexion | null> {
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
const enCours = new Map<string, Promise<void>>();

async function relever(
  db: Executor,
  instance: Instance,
  c: Connexion,
  deps: AccesAgenda,
  maintenant: Date,
): Promise<void> {
  const noter = (valeurs: Partial<Connexion>) =>
    withInstance(db, instance.id, (tx) =>
      tx
        .update(connexions)
        .set({ ...valeurs, derniereTentative: maintenant })
        // Un autre agenda a pu être branché pendant la lecture.
        .where(and(eq(connexions.id, c.id), eq(connexions.fournisseur, c.fournisseur))),
    );
  try {
    const source = await (deps.ouvrir ?? ouvrirSelon(deps))(instance, c);
    const { adresses } = await passageAgenda(db, instance, source, {
      maintenant,
      suivis: calendriersDe(c),
    });
    await noter({
      etat: 'ok',
      derniereErreur: null,
      derniereSynchro: maintenant,
      reglages: { ...c.reglages, adresses },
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
      derniereErreur: erreur instanceof Error ? erreur.message : 'Lecture impossible',
    });
    throw erreur;
  }
}

function unReleve(...args: Parameters<typeof relever>): Promise<void> {
  const cle = args[1].id;
  const deja = enCours.get(cle);
  if (deja) return deja;
  const passage = relever(...args).finally(() => enCours.delete(cle));
  enCours.set(cle, passage);
  return passage;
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
  const passage = unReleve(db, instance, c, deps, maintenant).catch(() => undefined);
  await (c.derniereSynchro ? Promise.race([passage, patienter(patience)]) : passage);
  const apres = await lire();
  return apres ? etatDe(apres, maintenant) : { etat: 'non_configure' };
}

// Les heures où Marc n'est pas libre, dans les agendas qui comptent.
export async function heuresPrises(
  tx: Tx,
  { du, au }: { du: Date; au: Date },
): Promise<Intervalle[]> {
  const e = agendaEvenements;
  return tx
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
      ),
    )
    .orderBy(asc(e.debut), asc(e.fin));
}

export async function tournerAgendas(
  db: Executor,
  deps: AccesAgenda,
  signaler: (erreur: unknown, slug: string) => void,
  maintenant = new Date(),
): Promise<void> {
  for (const instance of await listInstances(db)) {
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
