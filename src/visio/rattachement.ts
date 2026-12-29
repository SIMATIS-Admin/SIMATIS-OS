import { and, eq } from 'drizzle-orm';
import { liensDe } from '../conversion/liens-rdv.js';
import { poserCompteRendu, retirerCompteRendu } from '../conversion/rdv.js';
import { rendezVous } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { sujets, type LigneSuite, type SuiteAnnoncee } from '../inbox/schema.js';
import type { Instance } from '../instances/schema.js';
import { enteteEnregistrement, rattacherSession } from './enregistrement.js';
import { poserResume } from './resume.js';
import { enregistrementsVisio } from './schema.js';

// Marc dit que l'enregistrement est celui d'un autre rendez-vous : le compte rendu que Claude en
// avait tiré, l'historique et la suite à valider partent avec lui. Null si l'un des deux manque.
export async function rattacher(
  tx: Tx,
  instance: Instance,
  id: string,
  rdvEventId: string,
): Promise<{ rdvId: string } | null> {
  const [lu] = await tx
    .select({ s: enregistrementsVisio, r: rendezVous })
    .from(enregistrementsVisio)
    .innerJoin(rendezVous, eq(rendezVous.id, enregistrementsVisio.rendezVousId))
    .where(
      and(eq(enregistrementsVisio.instanceId, currentInstance), eq(enregistrementsVisio.id, id)),
    );
  const [cible] = await tx
    .select({ id: rendezVous.id })
    .from(rendezVous)
    .where(and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.eventId, rdvEventId)));
  if (!lu || !cible) return null;
  const { s, r } = lu;
  if (r.id === cible.id || s.texteRange === null) return rattacherSession(tx, id, rdvEventId);

  await reprendreA(tx, r, s.texteRange, s.debutAt);
  const suite = await reprendreSuite(tx, id);
  await tx
    .update(enregistrementsVisio)
    .set({ texteRange: null })
    .where(eq(enregistrementsVisio.id, id));
  const fait = await rattacherSession(tx, id, rdvEventId);
  if (s.resume) await poserResume(tx, id, s.resume, instance, suite);
  return fait;
}

// Ce que Marc a corrigé reste où il l'a corrigé.
async function reprendreA(
  tx: Tx,
  r: typeof rendezVous.$inferSelect,
  morceau: string,
  debutAt: Date,
): Promise<void> {
  const texte = r.compteRendu;
  if (r.compteRenduOrigine !== 'claude' || !texte?.includes(morceau)) return;
  const avecTitre = `${enteteEnregistrement(debutAt)}\n${morceau}`;
  const reste = texte.replace(texte.includes(avecTitre) ? avecTitre : morceau, '').trim();
  if (!reste) return retirerCompteRendu(tx, r.eventId);
  const liens = await liensDe(tx, [r.id]);
  await poserCompteRendu(tx, {
    rdvId: r.id,
    eventId: r.eventId,
    titre: r.titre || 'Rendez-vous',
    texte: reste,
    origine: 'claude',
    contactId: liens.contacts.get(r.id)?.[0]?.id ?? null,
    entrepriseId: liens.entreprises.get(r.id)?.[0]?.id ?? null,
    opportuniteId: liens.affaires.get(r.id)?.[0]?.id ?? null,
  });
}

const annoncee = (lignes: LigneSuite[]): SuiteAnnoncee =>
  Object.fromEntries(
    lignes.map(({ genre, coche: certain, ...l }) => [genre, { ...l, certain }]),
  ) as SuiteAnnoncee;

// L'entrée qui attendait Marc parlait du premier rendez-vous. Celle de l'agenda redevient une simple
// demande de compte rendu.
async function reprendreSuite(tx: Tx, sessionId: string): Promise<SuiteAnnoncee | undefined> {
  const ouvertes = await tx
    .select()
    .from(sujets)
    .where(
      and(
        eq(sujets.instanceId, currentInstance),
        eq(sujets.type, 'compte_rendu'),
        eq(sujets.statut, 'a_traiter'),
      ),
    );
  let suite: LigneSuite[] | undefined;
  for (const s of ouvertes) {
    const dossier = s.compteRenduPrepare?.dossier;
    if (!dossier?.range || dossier.sessionVisioId !== sessionId) continue;
    suite = dossier.suite;
    if (s.source === 'visio') await tx.delete(sujets).where(eq(sujets.id, s.id));
    else
      await tx
        .update(sujets)
        .set({ compteRenduPrepare: null, updatedAt: new Date() })
        .where(eq(sujets.id, s.id));
  }
  return suite && annoncee(suite);
}
