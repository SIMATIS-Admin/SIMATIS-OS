import { createHash } from 'node:crypto';
import { lookup } from 'node:dns';
import { request } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { and, eq, isNull } from 'drizzle-orm';
import type { Executor } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { jourDe } from '../pilotage/realisees.js';
import { adressePrivee } from '../site-entreprise/reseau.js';
import { ranger } from './copie.js';
import { mesAdresses } from './ecrivain.js';
import { nomDuFichier } from './ical.js';
import { PanneAgenda, raisonDe } from './panne.js';
import { agendas, type Agenda } from './schema.js';
import type { LectureAgenda } from './types.js';

const MAX_OCTETS = 5 * 1024 * 1024;
const DELAI_MS = 10_000;
const MAX_REDIRECTIONS = 3;
const RYTHME_MS = 30 * 60_000;
// Un agenda relié tient dans un seul fichier.
const FICHIER = 'calendrier';

export type ReponseLien = {
  statut: number;
  entetes: Record<string, string | undefined>;
  corps: string;
};
export type Telecharger = (url: URL, entetes: Record<string, string>) => Promise<ReponseLien>;

const PRIVEE = 'Ce lien mène à un réseau privé : l’OS ne l’ouvre pas.';

// L'adresse est contrôlée au moment même de la connexion : un nom ne peut pas en changer entre les
// deux.
const versPublique: LookupFunction = (hote, options, rendre) => {
  lookup(hote, { ...options, all: true }, (erreur, adresses) => {
    if (erreur) return rendre(erreur, '');
    if (adresses.some((a) => adressePrivee(a.address))) return rendre(new PanneAgenda(PRIVEE), '');
    if (options.all) return rendre(null, adresses);
    rendre(null, adresses[0]!.address, adresses[0]!.family);
  });
};

const parHttps: Telecharger = (url, entetes) =>
  new Promise((resolve, reject) => {
    const hote = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(hote) && adressePrivee(hote)) return reject(new PanneAgenda(PRIVEE));
    const signal = AbortSignal.timeout(DELAI_MS);
    const demande = request(url, { headers: entetes, lookup: versPublique, signal }, (r) => {
      const morceaux: Buffer[] = [];
      let taille = 0;
      r.on('data', (m: Buffer) => {
        taille += m.length;
        if (taille > MAX_OCTETS)
          demande.destroy(new PanneAgenda('Cet agenda est trop gros (plus de 5 Mo).'));
        else morceaux.push(m);
      });
      r.on('error', reject);
      r.on('end', () =>
        resolve({
          statut: r.statusCode ?? 0,
          entetes: Object.fromEntries(
            ['location', 'etag', 'last-modified'].map((n) => [n, [r.headers[n]].flat()[0]]),
          ),
          corps: Buffer.concat(morceaux).toString('utf8'),
        }),
      );
    });
    demande.on('error', (e) =>
      reject(e instanceof PanneAgenda ? e : new PanneAgenda('Ce lien ne répond pas.')),
    );
    demande.end();
  });

export function adresseDuLien(lien: string): URL {
  const url = URL.parse(lien.trim().replace(/^webcals?:\/\//i, 'https://'));
  if (
    url?.protocol !== 'https:' ||
    url.username ||
    url.password ||
    (url.port && url.port !== '443')
  )
    throw new PanneAgenda('Le lien doit commencer par https:// ou webcal://.');
  return url;
}

type Lu = { ics: string; nom: string | null; repere: string | null } | 'inchange';

// `repere` : l'étiquette ou la date rendue à la dernière lecture.
export async function lireLien(
  lien: string,
  repere: string | null,
  telecharger: Telecharger = parHttps,
): Promise<Lu> {
  let url = adresseDuLien(lien);
  for (let saut = 0; saut <= MAX_REDIRECTIONS; saut += 1) {
    const { statut, entetes, corps } = await telecharger(url, {
      'user-agent': 'SIMATIS-OS/1.0 (agenda)',
      accept: 'text/calendar, */*;q=0.1',
      ...(repere
        ? { [/^(W\/)?"/.test(repere) ? 'if-none-match' : 'if-modified-since']: repere }
        : {}),
    });
    if (statut === 304 && repere) return 'inchange';
    if (statut >= 300 && statut < 400 && entetes.location) {
      const suite = URL.parse(entetes.location, url.href);
      if (!suite) break;
      url = adresseDuLien(suite.href);
      continue;
    }
    if ([401, 403, 404, 410].includes(statut))
      throw new PanneAgenda('Ce lien ne donne plus accès à l’agenda. Demandez-en un nouveau.');
    if (statut !== 200) throw new PanneAgenda(`Ce lien répond par une erreur (${statut}).`);
    if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(corps))
      throw new PanneAgenda(
        'Ce lien ouvre une page, pas un agenda. Prenez le lien d’abonnement, au format iCal.',
      );
    try {
      const nom = nomDuFichier(corps);
      return { ics: corps, nom, repere: entetes.etag ?? entetes['last-modified'] ?? null };
    } catch {
      throw new PanneAgenda('Cet agenda est abîmé : l’OS ne sait pas le lire.');
    }
  }
  throw new PanneAgenda('Ce lien renvoie sans fin vers un autre.');
}

const empreinte = (texte: string) => createHash('sha256').update(texte).digest('base64url');

async function rangerFichier(
  db: Executor,
  instance: Instance,
  agenda: Agenda,
  lu: Lu,
  maintenant: Date,
) {
  const lecture: LectureAgenda =
    lu === 'inchange'
      ? { objets: [], presents: null, retires: [], repere: agenda.repere }
      : {
          objets: [{ cle: FICHIER, version: empreinte(lu.ics), ics: lu.ics }],
          presents: [FICHIER],
          retires: [],
          repere: lu.repere,
        };
  await withInstance(db, instance.id, async (tx) =>
    ranger(tx, agenda, lecture, {
      moi: await mesAdresses(tx),
      maintenant,
      reprise: () => undefined,
    }),
  );
}

// Lu avant d'être ajouté : un mauvais lien se dit tout de suite.
export async function relierLien(
  db: Executor,
  instance: Instance,
  { lien, nom }: { lien: string; nom?: string | undefined },
  {
    telecharger,
    maintenant = new Date(),
  }: { telecharger?: Telecharger | undefined; maintenant?: Date } = {},
): Promise<string> {
  const url = adresseDuLien(lien);
  const lu = await lireLien(url.href, null, telecharger);
  if (lu === 'inchange') throw new PanneAgenda('Ce lien ne répond pas.');
  const agenda = await withInstance(db, instance.id, async (tx) => {
    const [a] = await tx
      .insert(agendas)
      .values({
        instanceId: currentInstance,
        sorte: 'relie',
        fournisseur: 'lien',
        // Le lien est un secret : il ne sert jamais d'identifiant.
        cle: empreinte(url.href),
        nom: nom || lu.nom || url.hostname,
        lien: url.href,
        droits: 'lecture',
      })
      .onConflictDoUpdate({
        target: [agendas.instanceId, agendas.fournisseur, agendas.cle],
        set: {
          supprimeLe: null,
          deplieLe: null,
          affiche: true,
          ...(nom ? { nomChoisi: nom } : {}),
        },
      })
      .returning();
    return a!;
  });
  await rangerFichier(db, instance, agenda, lu, maintenant);
  return agenda.id;
}

// Les agendas qui ne viennent d'aucun compte : ceux par lien, relus toutes les trente minutes, et
// ceux de l'OS, dont les séries avancent chaque jour.
export async function releverLocaux(
  db: Executor,
  instance: Instance,
  {
    telecharger,
    maintenant = new Date(),
    force = false,
  }: { telecharger?: Telecharger | undefined; maintenant?: Date; force?: boolean } = {},
): Promise<void> {
  const liste = await withInstance(db, instance.id, (tx) =>
    tx
      .select()
      .from(agendas)
      .where(and(eq(agendas.instanceId, currentInstance), isNull(agendas.supprimeLe))),
  );
  for (const a of liste) {
    if (a.fournisseur === 'os' && a.genre !== 'feries' && a.deplieLe !== jourDe(maintenant))
      await rangerFichier(db, instance, a, 'inchange', maintenant);
    if (a.fournisseur !== 'lien' || !a.lien) continue;
    // La minuterie passe toutes les cinq minutes : une marge évite de sauter un tour.
    const age = maintenant.getTime() - (a.releveLe?.getTime() ?? 0);
    if (age < RYTHME_MS - 60_000 && !force) continue;
    try {
      const lu = await lireLien(a.lien, a.repere, telecharger);
      await rangerFichier(db, instance, a, lu, maintenant);
    } catch (erreur) {
      await withInstance(db, instance.id, (tx) =>
        tx
          .update(agendas)
          .set({ erreur: raisonDe(erreur) })
          .where(and(eq(agendas.instanceId, currentInstance), eq(agendas.id, a.id))),
      );
    }
  }
}
