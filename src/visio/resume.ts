import { and, eq, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { retirerNote } from '../conversion/rdv.js';
import { rendezVous } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { deposerSujet } from '../inbox/depot.js';
import { construireDossier } from '../inbox/dossier-rdv.js';
import { sujets } from '../inbox/schema.js';
import { proposerResumeAuSujet } from '../inbox/sujet-rdv.js';
import { aDecider, construireSuite } from '../inbox/suite-rdv.js';
import type { SuiteAnnoncee } from '../inbox/schema.js';
import type { Instance } from '../instances/schema.js';
import { DUREE_MIN_S, SOURCE_RDV_LIBRE } from './enregistrement.js';
import { rangerResume, rienADecider } from './rangement.js';
import { enregistrementsVisio } from './schema.js';

const PAR_PASSAGE = 3;
// Au-delà, le résumé n'est plus un résumé ; l'entrée d'Inbox n'en montre que le début.
export const RESUME_MAX = 20_000;
const EXTRAIT_INBOX = 2_000;

// Visios transcrites que personne n'a encore résumées. Une visio sans parole transcrite n'a rien à
// résumer ; celle d'un rendez-vous, interrompue aussitôt, non plus.
export async function sessionsAResumer(tx: Tx) {
  return tx
    .select({
      id: enregistrementsVisio.id,
      rendezVousId: enregistrementsVisio.rendezVousId,
      titre: rendezVous.titre,
      transcript: enregistrementsVisio.transcript,
      debut: enregistrementsVisio.debutAt,
      finEnregistrement: enregistrementsVisio.finAt,
      finRendezVous: rendezVous.fin,
      participants: rendezVous.participants,
      notes: rendezVous.notes,
    })
    .from(enregistrementsVisio)
    .innerJoin(rendezVous, eq(rendezVous.id, enregistrementsVisio.rendezVousId))
    .where(
      and(
        eq(enregistrementsVisio.instanceId, currentInstance),
        eq(enregistrementsVisio.statut, 'transcrit'),
        isNull(enregistrementsVisio.resume),
        isNotNull(enregistrementsVisio.transcript),
        ne(enregistrementsVisio.transcript, ''),
        or(
          eq(rendezVous.source, SOURCE_RDV_LIBRE),
          sql`coalesce(${enregistrementsVisio.secondes}, extract(epoch from (${enregistrementsVisio.finAt} - ${enregistrementsVisio.debutAt})), ${DUREE_MIN_S}) >= ${DUREE_MIN_S}`,
        ),
        sql`(${enregistrementsVisio.relecture} IS NULL OR ${enregistrementsVisio.relecture}->>'etat' IN ('corrige', 'manuelle'))`,
      ),
    )
    .limit(PAR_PASSAGE);
}

// Enregistre le résumé et en fait le compte rendu du rendez-vous. L'Inbox n'est sollicitée que s'il
// reste à décider : une suite à valider, ou un enregistrement que l'OS ne sait pas où ranger. Une
// seule entrée par visio, même si l'exécuteur rend deux fois son résultat.
export async function poserResume(
  tx: Tx,
  id: string,
  resume: string,
  instance: Instance,
  annoncee?: SuiteAnnoncee,
): Promise<boolean> {
  const [s] = await tx
    .update(enregistrementsVisio)
    .set({ resume, resumeAt: new Date() })
    .where(
      and(
        eq(enregistrementsVisio.instanceId, currentInstance),
        eq(enregistrementsVisio.id, id),
        eq(enregistrementsVisio.statut, 'transcrit'),
      ),
    )
    .returning({ rendezVousId: enregistrementsVisio.rendezVousId });
  if (!s) return false;
  const [r] = await tx
    .select({
      titre: rendezVous.titre,
      participants: rendezVous.participants,
      debut: rendezVous.debut,
    })
    .from(rendezVous)
    .where(and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.id, s.rendezVousId)));
  const [session] = await tx
    .select({ debutAt: enregistrementsVisio.debutAt })
    .from(enregistrementsVisio)
    .where(
      and(eq(enregistrementsVisio.instanceId, currentInstance), eq(enregistrementsVisio.id, id)),
    );
  const dossier = await construireDossier(tx, {
    sessionVisioId: id,
    rdvId: s.rendezVousId,
    debutAt: session?.debutAt ?? r?.debut ?? new Date(),
    participants: r?.participants ?? [],
  });
  if (annoncee) {
    const lignes = await construireSuite(tx, { instance, annoncee, dossier });
    if (lignes.length > 0) dossier.suite = lignes;
  }
  const range = await rangerResume(tx, id, resume, dossier);
  if (range) {
    if (!dossier.suite?.some(aDecider)) {
      await rienADecider(tx, instance, range);
      return true;
    }
    dossier.range = true;
    // La note devient une case de l'entrée.
    await retirerNote(tx, range.eventId);
  }
  const texte = range?.texte ?? resume;
  const deMarc = range?.deMarc ?? false;
  // Le rendez-vous a déjà son entrée « compte rendu » (agenda) : le résumé s'y range, sans doublon.
  if (await proposerResumeAuSujet(tx, s.rendezVousId, texte, dossier, deMarc)) return true;
  const { id: sujetId } = await deposerSujet(tx, {
    type: 'compte_rendu',
    titre: `${range ? 'Suite' : 'Résumé'} de la visio : ${r?.titre ?? 'rendez-vous'}`.slice(0, 300),
    resume: resume.slice(0, EXTRAIT_INBOX),
    origine: 'os',
    source: 'visio',
    sourceId: id,
    contactId: dossier.interlocuteurs.find((i) => i.principal)?.contactId ?? null,
  });
  // Le texte complet et le dossier remplissent l'entrée ; un second dépôt du même résultat ne
  // remplace ni le texte ni les corrections déjà faites.
  await tx
    .update(sujets)
    .set({
      compteRenduPrepare: { texte, prepareeLe: new Date().toISOString(), dossier, deMarc },
      updatedAt: new Date(),
    })
    .where(and(eq(sujets.id, sujetId), sql`${sujets.compteRenduPrepare} is null`));
  return true;
}
