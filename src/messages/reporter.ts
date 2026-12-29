import type { Database, Tx } from '../db.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { listInstances } from '../instances/service.js';
import { canWriteReal } from '../propositions/service.js';
import { technique } from '../db/technique.js';
import { boiteDe, entreDeuxPassages } from './passage.js';
import { libellesAReporter, mailsAReporter } from './infomaniak/pousser.js';
import { mailLibelles, mailMessages, type Boite } from './schema.js';
import { SourceIndisponible, type SourceMail } from './types.js';

export const PAS_CHEZ_GMAIL = 'Disponible quand votre boîte sera chez Infomaniak.';
const COUPES =
  'Les écritures réelles sont coupées dans les paramètres de cet espace : vos rangements restent dans l’OS.';

// Le temps d'annuler : un geste repris aussitôt ne fait pas voyager les mails pour rien.
const DELAI = 10_000;
const MINUTE = 60_000;
const ATTENTES = [1, 2, 4, 8, 16, 30];
// Un report prend quelques secondes : au-delà, c'est qu'il est retenu, et l'écran le dit.
const EN_RETARD = 2 * MINUTE;

export type Classement = { possible: boolean; raison: string | null; enAttente: number };
export type ReportDeps = {
  ouvrir: (instance: Instance) => Promise<SourceMail>;
  realWrites: boolean;
};

const aReporter = (tx: Tx, boite: Boite, avant: Date, sauf?: string[]): Promise<number> =>
  tx.$count(mailMessages, mailsAReporter(boite, avant, sauf));

// Ce que l'écran dit des rangements : permis ou non, et ceux qu'Infomaniak n'a pas encore reçus.
export async function classementDe(
  tx: Tx,
  instance: Instance,
  boite: Boite,
  realWrites: boolean,
): Promise<Classement> {
  if (boite.fournisseur === 'gmail')
    return { possible: false, raison: PAS_CHEZ_GMAIL, enAttente: 0 };
  return {
    possible: true,
    raison: canWriteReal(instance, realWrites) ? null : COUPES,
    enAttente: await aReporter(tx, boite, new Date(Date.now() - EN_RETARD)),
  };
}

type Essais = Map<string, { echecs: number; reprise: number }>;
// Par boîte, quand le fournisseur ne répond pas ; par mail, quand il en refuse un.
const pannes: Essais = new Map();
const refus: Essais = new Map();

function espacer(essais: Essais, cle: string, maintenant: Date): void {
  const echecs = essais.get(cle)?.echecs ?? 0;
  const attente = ATTENTES[Math.min(echecs, ATTENTES.length - 1)]!;
  essais.set(cle, { echecs: echecs + 1, reprise: maintenant.getTime() + attente * MINUTE });
}

// Reporte chez le fournisseur ce que le pilote a classé dans l'OS. Sous double verrou : fermé, rien
// n'est écrit et les rangements attendent.
export async function tournerReports(
  db: Database,
  deps: ReportDeps,
  onError: (probleme: string, slug: string) => void,
  maintenant = new Date(),
): Promise<void> {
  const avant = new Date(maintenant.getTime() - DELAI);
  const sauf = [...refus].flatMap(([id, r]) => (r.reprise > maintenant.getTime() ? [id] : []));
  for (const instance of await listInstances(db)) {
    if (instance.type !== 'propre' || !canWriteReal(instance, deps.realWrites)) continue;
    const boite = await withInstance(db, instance.id, async (tx) => {
      const b = await boiteDe(tx);
      if (!b || b.fournisseur === 'gmail') return null;
      const aFaire =
        (await aReporter(tx, b, avant, sauf)) +
        (await tx.$count(mailLibelles, libellesAReporter(b, avant)));
      return aFaire > 0 ? b : null;
    });
    if (!boite) continue;
    const panne = pannes.get(boite.id);
    if (panne && panne.reprise > maintenant.getTime()) continue;
    try {
      await entreDeuxPassages(boite.id, async () => {
        const source = await deps.ouvrir(instance);
        if (source.fournisseur !== boite.fournisseur) return;
        const refuses = (await source.pousser?.(avant, sauf)) ?? [];
        pannes.delete(boite.id);
        // Les autres essais arrivés à terme ont abouti, ou n'ont plus lieu d'être.
        for (const id of refus.keys())
          if (!sauf.includes(id) && !refuses.includes(id)) refus.delete(id);
        for (const id of refuses) espacer(refus, id, maintenant);
      });
    } catch (erreur) {
      espacer(pannes, boite.id, maintenant);
      if (!(erreur instanceof SourceIndisponible)) onError(technique(erreur), instance.slug);
    }
  }
}

export function startReports(
  db: Database,
  o: ReportDeps & { everyMs?: number; onError: (probleme: string, slug: string) => void },
): () => Promise<void> {
  let enCours: Promise<void> | null = null;
  const timer = setInterval(() => {
    enCours ??= tournerReports(db, o, o.onError)
      .catch((e: unknown) => o.onError(technique(e), ''))
      .finally(() => {
        enCours = null;
      });
  }, o.everyMs ?? 5_000);
  // Un déplacement commencé se termine : coupé, il laisserait le mail en double.
  return async () => {
    clearInterval(timer);
    await enCours;
  };
}
