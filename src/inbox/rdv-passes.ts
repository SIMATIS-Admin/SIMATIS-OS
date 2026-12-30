import { and, eq, gte, inArray, isNotNull, isNull, like, lte, ne } from 'drizzle-orm';
import { agendaAJour, type AccesAgenda } from '../agenda/acces.js';
import { adresseDuPilote, lireEvenements } from '../agenda/lecture.js';
import { memesRendezVous } from '../agenda/memes.js';
import { agendaEvenements, agendas } from '../agenda/schema.js';
import type { Evenement } from '../connecteurs/google/google.js';
import { rendezVous } from '../crm/schema.js';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { listInstances } from '../instances/service.js';
import { estCreneau } from '../pilotage/realisees.js';
import { SOURCE_RDV_LIBRE } from '../visio/enregistrement.js';
import {
  cleDe,
  enregistresLibres,
  enregistreVers,
  evenementsEnregistres,
  rendreLaMain,
} from '../visio/rangement.js';
import { lireAnnuaire } from './annuaire.js';
import { autresEspaces } from './cle-unique.js';
import { domaineDe, rendezVousExternes, type RendezVousPasse } from './lecture.js';
import {
  creneauxDefinisRdv,
  evenementsEcartes,
  evenementsRediges,
  sansRendezVousClos,
} from './rdv-clos.js';
import { reunionsWispr, sujets } from './schema.js';

const MINUTE = 60_000;
const HEURE = 60 * MINUTE;
// Une heure pour l'écrire de soi-même, ou pour que l'enregistrement arrive.
const ATTENTE = HEURE;
const FENETRE = 24 * HEURE;
// Wispr Flow démarre rarement à l'heure exacte du rendez-vous.
const MEME_HEURE_MS = 15 * MINUTE;

export type DemandesDeps = AccesAgenda & {
  prenom: string;
  onError: (erreur: unknown, slug: string) => void;
};
type Heures = { debut: Date; fin: Date };
type Candidat = { instance: Instance; rdv: RendezVousPasse };

// La copie, dans l'agenda de Marc, des rendez-vous créés dans l'OS : déplacée à la main, c'est son
// heure qui compte. Elle peut se trouver dans un autre espace que le rendez-vous.
async function copiesDansLAgenda(tx: Tx): Promise<[string, Heures][]> {
  const e = agendaEvenements;
  const lignes = await tx
    .select({ id: e.idOs, debut: e.debut, fin: e.fin })
    .from(e)
    .innerJoin(agendas, eq(agendas.id, e.agendaId))
    .where(
      and(
        eq(e.instanceId, currentInstance),
        isNotNull(e.idOs),
        isNull(e.supprimeLe),
        isNull(agendas.supprimeLe),
        ne(agendas.sorte, 'relie'),
      ),
    );
  return lignes.map(({ id, ...heures }) => [id!, heures]);
}

async function creesDansLOs(tx: Tx, copies: Map<string, Heures>, fini: (fin: Date) => boolean) {
  const lignes = await tx
    .select()
    .from(rendezVous)
    .where(
      and(
        eq(rendezVous.instanceId, currentInstance),
        like(rendezVous.eventId, 'os:%'),
        // Un enregistrement lancé hors agenda a déjà son compte rendu, ou n'en aura pas.
        ne(rendezVous.source, SOURCE_RDV_LIBRE),
        isNull(rendezVous.compteRendu),
      ),
    );
  return lignes.flatMap((r): Evenement[] => {
    const { debut, fin } = copies.get(r.eventId) ?? r;
    if (!debut || !fin || !fini(fin)) return [];
    const { eventId: id, titre, lieu, participants } = r;
    const vide = { journee: false, agenda: 'os', couleur: null, lien: null };
    return [{ id, debut, fin, titre, lieu, participants, ...vide }];
  });
}

async function passesDe(
  tx: Tx,
  copies: Map<string, Heures>,
  lisible: boolean,
  du: Date,
  au: Date,
): Promise<RendezVousPasse[]> {
  const agenda = lisible
    ? await lireEvenements(tx, { du, au, agendas: 'suivis', pilote: true })
    : [];
  const os = await creesDansLOs(tx, copies, (fin) => fin > du && fin <= au);
  const finis = [...agenda.filter((e) => !e.id.startsWith('os:') && e.fin <= au), ...os];
  const definis = await creneauxDefinisRdv(
    tx,
    finis.filter((e) => estCreneau(e) || e.recurrent).map((e) => e.id),
  );
  // Une série n'appelle pas un compte rendu à chaque fois : même règle que l'Agenda.
  const liste = finis.filter((e) => !e.recurrent || definis.has(e.id));
  if (liste.length === 0) return [];
  const externes = rendezVousExternes(
    liste,
    domaineDe(await adresseDuPilote(tx)),
    await lireAnnuaire(tx),
    au,
    definis,
  );
  // Créé depuis une fiche, un rendez-vous peut n'avoir aucun invité : ses liens disent avec qui.
  const vus = new Set(externes.map((r) => r.eventId));
  const sansInvite = os
    .filter((e) => !vus.has(e.id) && (!estCreneau(e) || definis.has(e.id)))
    .map((e): RendezVousPasse => ({
      eventId: e.id,
      titre: e.titre,
      debut: e.debut.toISOString(),
      fin: e.fin.toISOString(),
      participants: [],
      lien: null,
      contactId: null,
      entrepriseId: null,
    }));
  return sansRendezVousClos(tx, [...externes, ...sansInvite]);
}

// Écrits, enregistrés ou écartés à la main, dans n'importe quel espace du pilote : rien à demander.
export async function dejaDocumentes(
  db: Executor,
  tx: Tx,
  instance: Instance,
  eventIds: string[],
): Promise<Set<string>> {
  const voisins = await autresEspaces(db, instance);
  const memes = await memesRendezVous(db, [instance, ...voisins], eventIds);
  const tous = [...new Set([...memes.values()].flat())];
  const ici = async (x: Tx) => [
    ...(await evenementsRediges(x, tous)),
    ...(await evenementsEnregistres(x, tous)),
    ...(await evenementsEcartes(x, tous)),
  ];
  const vus = new Set(await ici(tx));
  for (const voisin of voisins)
    for (const id of await withInstance(db, voisin.id, ici)) vus.add(id);
  return new Set(eventIds.filter((id) => memes.get(id)!.some((m) => vus.has(m))));
}

// L'OS a enregistré cette réunion : celle de Wispr Flow n'apprendrait rien de plus.
export async function dejaEnregistree(
  db: Executor,
  tx: Tx,
  instance: Instance,
  debut: Date,
): Promise<boolean> {
  const ici = (x: Tx) => enregistreVers(x, debut, MEME_HEURE_MS);
  if (await ici(tx)) return true;
  for (const voisin of await autresEspaces(db, instance))
    if (await withInstance(db, voisin.id, ici)) return true;
  return false;
}

// Ceux dont l'espace s'est déjà occupé : une entrée posée, un compte rendu, un enregistrement, un refus.
async function dejaPris(tx: Tx, rdvs: RendezVousPasse[]): Promise<Set<string>> {
  const ids = rdvs.map((r) => r.eventId);
  const entrees = await tx
    .select({ cle: sujets.sourceId })
    .from(sujets)
    .where(
      and(
        eq(sujets.instanceId, currentInstance),
        eq(sujets.source, 'routine'),
        inArray(sujets.sourceId, ids.map(cleDe)),
      ),
    );
  const demandes = new Set(entrees.map((e) => e.cle));
  const debuts = rdvs.map((r) => Date.parse(r.debut));
  const des = new Date(Math.min(...debuts) - MEME_HEURE_MS);
  const wispr = await tx
    .select({ debut: reunionsWispr.debutAt })
    .from(reunionsWispr)
    .where(
      and(
        eq(reunionsWispr.instanceId, currentInstance),
        gte(reunionsWispr.debutAt, des),
        lte(reunionsWispr.debutAt, new Date(Math.max(...debuts) + MEME_HEURE_MS)),
      ),
    );
  const libres = await enregistresLibres(
    tx,
    des,
    new Date(Math.max(...rdvs.map((r) => Date.parse(r.fin)))),
  );
  const faits = [
    await evenementsRediges(tx, ids),
    await evenementsEnregistres(tx, ids),
    await evenementsEcartes(tx, ids),
  ];
  return new Set(
    rdvs
      .filter(
        (r) =>
          demandes.has(cleDe(r.eventId)) ||
          faits.some((f) => f.has(r.eventId)) ||
          libres.some(
            (d) => +d >= Date.parse(r.debut) - MEME_HEURE_MS && +d <= Date.parse(r.fin),
          ) ||
          wispr.some((w) => Math.abs(w.debut.getTime() - Date.parse(r.debut)) <= MEME_HEURE_MS),
      )
      .map((r) => r.eventId),
  );
}

// Personne n'a écrit le compte rendu d'un rendez-vous fini : l'Inbox le demande, une fois, dans
// l'espace qui connaît la personne, sinon dans Mon activité.
export async function demanderComptesRendus(
  db: Executor,
  { prenom, onError, ...acces }: DemandesDeps,
  maintenant = new Date(),
): Promise<number> {
  const [du, au] = [maintenant.getTime() - FENETRE, maintenant.getTime() - ATTENTE].map(
    (ms) => new Date(ms),
  ) as [Date, Date];
  // Une démonstration vit à part.
  const espaces = (await listInstances(db))
    .filter((i) => i.type !== 'prospect')
    .sort((a, b) => Number(a.type === 'propre') - Number(b.type === 'propre'));

  const copies = new Map<string, Heures>();
  const lisibles = new Set<string>();
  for (const instance of espaces)
    try {
      const { etat } = await agendaAJour(db, instance, acces, { maintenant });
      if (etat === 'ok') lisibles.add(instance.id);
      for (const [id, heures] of await withInstance(db, instance.id, copiesDansLAgenda))
        copies.set(id, heures);
    } catch (erreur) {
      onError(erreur, instance.slug);
    }

  const candidats: Candidat[] = [];
  for (const instance of espaces)
    try {
      const rdvs = await withInstance(db, instance.id, (tx) =>
        passesDe(tx, copies, lisibles.has(instance.id), du, au),
      );
      candidats.push(...rdvs.map((rdv) => ({ instance, rdv })));
    } catch (erreur) {
      onError(erreur, instance.slug);
    }
  if (candidats.length === 0) return 0;

  const memes = await memesRendezVous(
    db,
    espaces,
    candidats.map(({ rdv }) => rdv.eventId),
  );
  const rdvs = [
    ...new Map(
      candidats.flatMap(({ rdv }) =>
        memes.get(rdv.eventId)!.map((eventId) => [eventId, { ...rdv, eventId }] as const),
      ),
    ).values(),
  ];
  const pris = new Set<string>();
  for (const instance of espaces)
    for (const id of await withInstance(db, instance.id, (tx) => dejaPris(tx, rdvs))) pris.add(id);

  let demandes = 0;
  for (const { instance, rdv } of candidats) {
    if (memes.get(rdv.eventId)!.some((id) => pris.has(id))) continue;
    // Un mandat ne prend que les siens ; Mon activité prend tous les autres.
    const exterieur =
      rdv.participants.length > 0 &&
      (instance.type === 'propre' ||
        rdv.eventId.startsWith('os:') ||
        rdv.contactId !== null ||
        rdv.entrepriseId !== null);
    try {
      const demande = await withInstance(db, instance.id, (tx) =>
        rendreLaMain(
          tx,
          instance,
          rdv.eventId,
          prenom,
          'Rendez-vous passé sans enregistrement : le compte rendu reste à écrire.',
          exterieur ? rdv : null,
        ),
      );
      if (!demande) continue;
      pris.add(rdv.eventId);
      demandes += 1;
    } catch (erreur) {
      onError(erreur, instance.slug);
    }
  }
  return demandes;
}

export function startComptesRendus(
  db: Executor,
  { everyMs = 5 * MINUTE, ...deps }: DemandesDeps & { everyMs?: number },
): () => void {
  let occupe = false;
  const timer = setInterval(() => {
    if (occupe) return;
    occupe = true;
    demanderComptesRendus(db, deps)
      .catch((erreur: unknown) => deps.onError(erreur, ''))
      .finally(() => {
        occupe = false;
      });
  }, everyMs);
  return () => clearInterval(timer);
}
