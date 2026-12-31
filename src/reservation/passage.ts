import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { agendaAJour, connexionAgenda, type AccesAgenda } from '../agenda/acces.js';
import { releverLocaux } from '../agenda/lien.js';
import { connexions } from '../connexions/schema.js';
import type { Database, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import { deposerSujet } from '../inbox/depot.js';
import type { Instance } from '../instances/schema.js';
import { listInstances } from '../instances/service.js';
import {
  debutDe,
  demandeRdv,
  dire,
  REGLES,
  resumeDe,
  titreDe,
  type DemandeRdv,
} from './demande.js';
import { heuresLibres } from './heures.js';
import './proposition.js';
import { empechement, traiterDemande, type Suite } from './traiter.js';

const MINUTE = 60_000;
const PREVENIR_APRES = 30 * MINUTE;
const PATIENCE = 30_000;

// Ce que l'écran Connexions montre de la page.
export type EtatReservation = {
  // Le dernier dépôt réussi ; null quand le site n'a plus rien à attendre de l'OS.
  publieLe: string | null;
  nombre: number;
  // Pourquoi la page n'affiche aucune heure.
  empeche: string | null;
  // Le site n'a pas répondu au dernier passage.
  erreur: string | null;
};
export type ReservationDeps = AccesAgenda & {
  url: string;
  token: string;
  realWrites: boolean;
  // Dans le titre des rendez-vous (« V - Client x Hôte »).
  hote: string;
  http?: typeof fetch;
};
export type Bilan = Partial<Record<Suite | 'reportee' | 'illisible', number>>;

export class SiteInjoignable extends Error {}

const VIDE: EtatReservation = { publieLe: null, nombre: 0, empeche: null, erreur: null };

export async function lireReservation(
  tx: Tx,
): Promise<{ active: boolean; etat: EtatReservation; tamponMin: number } | null> {
  const c = await connexionAgenda(tx);
  if (!c) return null;
  const { reservationActive, reservationEtat, tamponMin } = c.reglages;
  return {
    active: reservationActive === true,
    etat: { ...VIDE, ...(reservationEtat as Partial<EtatReservation> | undefined) },
    tamponMin: typeof tamponMin === 'number' ? tamponMin : 15,
  };
}

// Chaque réglage à part : Marc peut en changer un pendant un passage.
export async function reglerReservation(
  tx: Tx,
  regles: { reservationActive: boolean } | { reservationEtat: EtatReservation },
): Promise<void> {
  await tx
    .update(connexions)
    .set({ reglages: sql`${connexions.reglages} || ${JSON.stringify(regles)}::jsonb` })
    .where(and(eq(connexions.instanceId, currentInstance), eq(connexions.kind, 'agenda')));
}

const technique = (erreur: unknown) => (erreur instanceof Error ? erreur.message : String(erreur));

function site({ url, token, http = fetch }: ReservationDeps) {
  const base = `${url.replace(/\/+$/, '')}/api/rendez-vous`;
  return async (methode: 'GET' | 'PUT' | 'POST', chemin: string, corps?: unknown) => {
    const r = await http(`${base}/${chemin}`, {
      method: methode,
      headers: {
        authorization: `Bearer ${token}`,
        ...(corps === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(corps === undefined ? {} : { body: JSON.stringify(corps) }),
      signal: AbortSignal.timeout(20_000),
    }).catch((erreur: unknown) => {
      throw new SiteInjoignable(`Le site ne répond pas (${technique(erreur)}).`);
    });
    if (!r.ok) throw new SiteInjoignable(`Le site a refusé l’échange (${r.status}).`);
    return r.json();
  };
}

// Tout ce qui compte est relu juste avant de confirmer. Une panne ne fait pas échouer le passage : la
// copie dit elle-même si elle est trop vieille.
async function relire(db: Database, i: Instance, deps: ReservationDeps, maintenant: Date) {
  const { telecharger } = deps;
  await releverLocaux(db, i, { telecharger, maintenant, force: true });
  await agendaAJour(db, i, deps, { maintenant, force: true, patience: PATIENCE });
}

async function reporter(
  db: Database,
  i: Instance,
  d: DemandeRdv,
  raison: string,
  maintenant: Date,
) {
  if (maintenant.getTime() - Date.parse(d.recueLe) < PREVENIR_APRES) return;
  await withInstance(db, i.id, (tx) =>
    deposerSujet(tx, {
      type: 'mail_a_repondre',
      titre: `Rendez-vous pas encore confirmé : ${d.entreprise} (${d.nom}), ${dire(debutDe(d))}`,
      resume: `L’OS réessaie chaque minute, mais n’y arrive pas : ${raison}\n${resumeDe(d)}`,
      origine: 'site',
      source: 'site',
      // Pas la clé d'une demande traitée : celle-ci attend toujours.
      sourceId: `rdv-attente:${d.id}`,
      echeance: maintenant,
    }),
  );
}

// Relève les demandes, les confirme, dépose les heures à jour, puis seulement acquitte : le site garde
// l'heure retenue tant que la liste ne l'a pas retirée. Rend null quand il n'y a rien à faire.
export async function passerReservations(
  db: Database,
  deps: ReservationDeps,
  maintenant = new Date(),
): Promise<Bilan | null> {
  const i = (await listInstances(db)).find((x) => x.type === 'propre');
  const avant = i && (await withInstance(db, i.id, lireReservation));
  if (!i || !avant || (!avant.active && !avant.etat.publieLe)) return null;
  const noter = (etat: EtatReservation) =>
    withInstance(db, i.id, (tx) => reglerReservation(tx, { reservationEtat: etat }));
  const appeler = site(deps);
  try {
    const { demandes } = z
      .object({ demandes: z.array(z.unknown()) })
      .parse(await appeler('GET', 'en-attente'));
    const bilan: Bilan = {};
    const compter = (suite: keyof Bilan) => (bilan[suite] = (bilan[suite] ?? 0) + 1);
    const finies: string[] = [];
    if (demandes.length > 0) await relire(db, i, deps, maintenant);
    for (const brute of demandes) {
      const lue = demandeRdv.safeParse(brute);
      if (!lue.success) {
        // Gardée sur le site, elle reviendrait à chaque passage.
        compter('illisible');
        const id = (brute as { id?: unknown } | null)?.id;
        if (typeof id === 'string') finies.push(id);
        continue;
      }
      const d = lue.data;
      try {
        const suite = await withInstance(db, i.id, (tx) =>
          traiterDemande(tx, i, deps, d, { titreRdv: titreDe(d, deps.hote), maintenant }),
        );
        compter(suite);
        finies.push(d.id);
      } catch (erreur) {
        compter('reportee');
        await reporter(db, i, d, technique(erreur), maintenant);
      }
    }

    const { heures, empeche, active } = await withInstance(db, i.id, async (tx) => {
      const lu = await lireReservation(tx);
      const raison = await empechement(tx, i, deps.realWrites, maintenant);
      if (!lu?.active || raison) return { heures: [], empeche: raison, active: lu?.active };
      const libres = await heuresLibres(tx, lu.tamponMin, maintenant);
      return {
        heures: libres.map((h) => h.toISOString()),
        empeche: libres.length === 0 ? 'Aucune heure libre dans les trois semaines.' : null,
        active: true,
      };
    });
    await appeler('PUT', 'creneaux', { dureeMin: REGLES.dureeMin, creneaux: heures });
    if (finies.length > 0) await appeler('POST', 'acquitter', { ids: finies });
    // Éteinte : une demande a pu arriver juste avant la liste vide. Le passage suivant est le dernier.
    const finie = !active && avant.etat.nombre === 0 && !avant.active && demandes.length === 0;
    await noter({
      publieLe: finie ? null : maintenant.toISOString(),
      nombre: heures.length,
      empeche,
      erreur: null,
    });
    return bilan;
  } catch (erreur) {
    await noter({ ...avant.etat, erreur: technique(erreur) });
    throw erreur;
  }
}

export function startReservations(
  db: Database,
  {
    everyMs = MINUTE,
    onResult,
    onError,
    ...deps
  }: ReservationDeps & {
    everyMs?: number;
    onResult?: (bilan: Bilan) => void;
    onError?: (erreur: unknown) => void;
  },
): () => void {
  let occupe = false;
  const passer = () => {
    if (occupe) return;
    occupe = true;
    passerReservations(db, deps)
      .then((bilan) => bilan && onResult?.(bilan))
      .catch((erreur: unknown) => onError?.(erreur))
      .finally(() => {
        occupe = false;
      });
  };
  passer();
  const timer = setInterval(passer, everyMs);
  return () => clearInterval(timer);
}
