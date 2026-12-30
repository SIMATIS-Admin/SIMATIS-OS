import { and, between, eq, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { lireFicheDuRdv } from '../agenda/ecran.js';
import { assurerRdv, poserCompteRendu, proposerNote } from '../conversion/rdv.js';
import { liensDe } from '../conversion/liens-rdv.js';
import { contacts, rendezVous } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { deposerSujet, lendemainOuvre } from '../inbox/depot.js';
import { sujets, type DossierRdv } from '../inbox/schema.js';
import { sujetAvecDossierOuvert } from '../inbox/sujet-rdv.js';
import { clos } from '../inbox/service.js';
import type { Instance } from '../instances/schema.js';
import {
  enteteEnregistrement,
  finaliser,
  finaliserCloses,
  SOURCE_RDV_LIBRE,
  tropCourt,
} from './enregistrement.js';
import { enregistrementsVisio } from './schema.js';

const net = (t: string | null) => (t ?? '').trim();
// La clé de la routine de l'Inbox : une réunion n'a qu'une entrée, quel que soit le premier arrivé.
export const cleDe = (eventId: string) => `agenda:${eventId}`;

// L'entrée posée pour ce rendez-vous, tant que personne n'y a touché.
export const entreeIntacte = (eventId: string, notes: string | null) =>
  and(
    eq(sujets.instanceId, currentInstance),
    eq(sujets.type, 'compte_rendu'),
    eq(sujets.source, 'routine'),
    eq(sujets.sourceId, cleDe(eventId)),
    eq(sujets.statut, 'a_traiter'),
    isNull(sujets.compteRenduPrepare),
    sql`coalesce(${sujets.brouillon}, '') = ${notes ?? ''}`,
  );

// Marc a commencé à écrire dans l'Inbox : ce compte rendu est le sien.
async function dejaCommence(tx: Tx, eventId: string, notes: string | null): Promise<boolean> {
  const [entree] = await tx
    .select({ id: sujets.id })
    .from(sujets)
    .where(
      and(
        eq(sujets.instanceId, currentInstance),
        eq(sujets.type, 'compte_rendu'),
        eq(sujets.sourceId, cleDe(eventId)),
        eq(sujets.statut, 'a_traiter'),
        or(
          and(
            isNotNull(sujets.compteRenduPrepare),
            sql`${sujets.compteRenduPrepare}->'dossier'->'range' is null`,
          ),
          and(ne(sql`coalesce(${sujets.brouillon}, '')`, ''), ne(sujets.brouillon, notes ?? '')),
        ),
      ),
    )
    .limit(1);
  return entree !== undefined;
}

// Marc a corrigé le compte rendu d'un premier enregistrement : celui-ci en est la suite.
export async function suitUnAutre(
  tx: Tx,
  s: Pick<typeof enregistrementsVisio.$inferSelect, 'id' | 'rendezVousId' | 'texteRange'>,
): Promise<boolean> {
  if (s.texteRange !== null) return false;
  const [autre] = await tx
    .select({ id: enregistrementsVisio.id })
    .from(enregistrementsVisio)
    .where(
      and(
        eq(enregistrementsVisio.instanceId, currentInstance),
        eq(enregistrementsVisio.rendezVousId, s.rendezVousId),
        ne(enregistrementsVisio.id, s.id),
        isNotNull(enregistrementsVisio.texteRange),
      ),
    )
    .limit(1);
  return autre !== undefined;
}

export type Range = {
  rdvId: string;
  eventId: string;
  titre: string;
  texte: string;
  // Marc a écrit ce texte : celui de Claude n'a pas été rangé.
  deMarc: boolean;
};

// Le résumé de Claude devient le compte rendu du rendez-vous, sans attendre Marc. Un texte de Marc
// n'est jamais touché ; un second enregistrement s'ajoute dessous. Null quand c'est à Marc de
// décider : enregistrement sans rendez-vous connu, ou compte rendu qu'il a commencé.
export async function rangerResume(
  tx: Tx,
  sessionId: string,
  resume: string,
  dossier: DossierRdv,
): Promise<Range | null> {
  const [lu] = await tx
    .select({ s: enregistrementsVisio, r: rendezVous })
    .from(enregistrementsVisio)
    .innerJoin(rendezVous, eq(rendezVous.id, enregistrementsVisio.rendezVousId))
    .where(
      and(
        eq(enregistrementsVisio.instanceId, currentInstance),
        eq(enregistrementsVisio.id, sessionId),
      ),
    )
    // Marc écrit peut-être le sien en ce moment.
    .for('update', { of: rendezVous });
  if (!lu || lu.r.source === SOURCE_RDV_LIBRE) return null;
  const { s, r } = lu;
  const avant = net(r.compteRendu);
  const range = {
    rdvId: r.id,
    eventId: r.eventId,
    titre: r.titre || 'Rendez-vous',
    deMarc: false,
  };
  if (avant && r.compteRenduOrigine !== 'claude' && !(await suitUnAutre(tx, s)))
    return { ...range, texte: avant, deMarc: true };
  if (await dejaCommence(tx, r.eventId, r.notes)) return null;
  // Déjà rangé tel quel, ou retouché depuis par Marc.
  if (avant && s.texteRange && (s.texteRange === resume || !avant.includes(s.texteRange)))
    return { ...range, texte: avant };
  const texte = !avant
    ? resume
    : s.texteRange
      ? avant.replace(s.texteRange, () => resume)
      : `${avant}\n\n${enteteEnregistrement(s.debutAt)}\n${resume}`;

  const liens = await liensDe(tx, [r.id]);
  const contactId =
    liens.contacts.get(r.id)?.[0]?.id ??
    dossier.interlocuteurs.find((i) => i.principal)?.contactId ??
    null;
  const [contact] = contactId
    ? await tx
        .select({ entrepriseId: contacts.entrepriseId })
        .from(contacts)
        .where(and(eq(contacts.instanceId, currentInstance), eq(contacts.id, contactId)))
    : [];
  await poserCompteRendu(tx, {
    ...range,
    texte,
    origine: 'claude',
    contactId,
    entrepriseId: liens.entreprises.get(r.id)?.[0]?.id ?? contact?.entrepriseId ?? null,
    opportuniteId: liens.affaires.get(r.id)?.[0]?.id ?? null,
  });
  await tx
    .update(enregistrementsVisio)
    .set({ texteRange: resume })
    .where(eq(enregistrementsVisio.id, sessionId));
  return { ...range, texte };
}

// Plus rien à demander : l'entrée qui réclamait ce compte rendu est traitée, et la note attend
// l'accord de Marc.
export async function rienADecider(tx: Tx, instance: Instance, range: Range): Promise<void> {
  const [r] = await tx
    .select({ notes: rendezVous.notes, origine: rendezVous.compteRenduOrigine })
    .from(rendezVous)
    .where(and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.id, range.rdvId)));
  await tx
    .update(sujets)
    .set({ statut: 'traite', issue: 'compte_rendu', ...clos('os') })
    .where(entreeIntacte(range.eventId, r?.notes ?? null));
  // Une entrée ouverte sur ce rendez-vous porte déjà la note parmi ses cases.
  if (r?.origine === 'claude' && !(await sujetAvecDossierOuvert(tx, range.eventId)))
    await proposerNote(
      tx,
      { instance, realWrites: false },
      {
        eventId: range.eventId,
        titre: range.titre,
        texte: range.texte,
        accorde: false,
        deClaude: true,
      },
    );
}

// Un enregistrement dont Claude peut tirer un compte rendu, ou dont on ne sait pas encore.
const utile = (s: typeof enregistrementsVisio.$inferSelect) =>
  s.statut !== 'erreur' && !(s.statut === 'transcrit' && (!net(s.transcript) || tropCourt(s)));

// Parmi ces rendez-vous, ceux que l'OS a enregistrés : leur compte rendu arrive tout seul.
export async function evenementsEnregistres(tx: Tx, eventIds: string[]): Promise<Set<string>> {
  if (eventIds.length === 0) return new Set();
  const lignes = await tx
    .select({ s: enregistrementsVisio, eventId: rendezVous.eventId })
    .from(enregistrementsVisio)
    .innerJoin(rendezVous, eq(rendezVous.id, enregistrementsVisio.rendezVousId))
    .where(
      and(
        eq(enregistrementsVisio.instanceId, currentInstance),
        inArray(rendezVous.eventId, eventIds),
      ),
    );
  return new Set(lignes.filter((l) => utile(l.s)).map((l) => l.eventId));
}

// Les enregistrements lancés sans choisir de rendez-vous : leur résumé arrive tout seul lui aussi.
export async function enregistresLibres(tx: Tx, du: Date, au: Date): Promise<Date[]> {
  const lignes = await tx
    .select({ s: enregistrementsVisio })
    .from(enregistrementsVisio)
    .innerJoin(rendezVous, eq(rendezVous.id, enregistrementsVisio.rendezVousId))
    .where(
      and(
        eq(enregistrementsVisio.instanceId, currentInstance),
        eq(rendezVous.source, SOURCE_RDV_LIBRE),
        between(enregistrementsVisio.debutAt, du, au),
      ),
    );
  return lignes.filter((l) => utile(l.s)).map((l) => l.s.debutAt);
}

// L'OS a enregistré une réunion commencée vers cette heure.
export async function enregistreVers(tx: Tx, debut: Date, ecartMs: number): Promise<boolean> {
  const [du, au] = [-ecartMs, ecartMs].map((ms) => new Date(debut.getTime() + ms)) as [Date, Date];
  const lignes = await tx
    .select({ s: enregistrementsVisio })
    .from(enregistrementsVisio)
    .innerJoin(rendezVous, eq(rendezVous.id, enregistrementsVisio.rendezVousId))
    .where(
      and(
        eq(enregistrementsVisio.instanceId, currentInstance),
        or(between(enregistrementsVisio.debutAt, du, au), between(rendezVous.debut, du, au)),
      ),
    );
  return lignes.some((l) => utile(l.s));
}

// Personne n'écrira ce compte rendu à la place de Marc : l'Inbox le lui demande, avec ses notes.
// Null si le rendez-vous n'est plus dans l'agenda ; faux s'il n'y a rien à demander.
export async function rendreLaMain(
  tx: Tx,
  instance: Instance,
  eventId: string,
  prenom: string,
  raison: string,
  // Quelqu'un d'extérieur y était, que l'espace le connaisse ou non.
  avec: { contactId: string | null; entrepriseId: string | null } | null = null,
): Promise<boolean | null> {
  const lue = await lireFicheDuRdv(tx, instance, eventId, prenom);
  if (!lue) return null;
  const { client, motif, titre, liens } = lue.fiche;
  const [garde] = await tx
    .select()
    .from(rendezVous)
    .where(and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.eventId, eventId)));
  const enregistrements = garde
    ? await tx
        .select()
        .from(enregistrementsVisio)
        .where(
          and(
            eq(enregistrementsVisio.instanceId, currentInstance),
            eq(enregistrementsVisio.rendezVousId, garde.id),
          ),
        )
    : [];
  const avecQuelquUn =
    avec !== null || liens.contacts.length + liens.entreprises.length + liens.affaires.length > 0;
  if (enregistrements.some(utile) || garde?.compteRendu != null || (!avecQuelquUn && !garde?.notes))
    return false;
  await assurerRdv(tx, eventId);
  const nom = client ? [client.nom, motif].filter(Boolean).join(', ') : titre;
  const depot = await deposerSujet(tx, {
    type: 'compte_rendu',
    titre: `Compte rendu : ${nom}`.slice(0, 300),
    resume: raison,
    origine: 'agenda',
    source: 'routine',
    sourceId: cleDe(eventId),
    echeance: lendemainOuvre(new Date(lue.fiche.fin)),
    contactId: liens.contacts[0]?.id ?? avec?.contactId ?? null,
    entrepriseId: liens.entreprises[0]?.id ?? avec?.entrepriseId ?? null,
  });
  await tx
    .update(sujets)
    .set({ brouillon: garde?.notes ?? null, updatedAt: new Date() })
    .where(and(entreeIntacte(eventId, null), eq(sujets.id, depot.id)));
  const [entree] = await tx
    .select({ statut: sujets.statut })
    .from(sujets)
    .where(and(eq(sujets.instanceId, currentInstance), eq(sujets.id, depot.id)));
  return entree?.statut === 'a_traiter';
}

type Fin = { instance: Instance; prenom: string; relire: boolean };

async function apres(tx: Tx, id: string, { instance, prenom }: Fin): Promise<void> {
  const [lu] = await tx
    .select({ s: enregistrementsVisio, eventId: rendezVous.eventId, source: rendezVous.source })
    .from(enregistrementsVisio)
    .innerJoin(rendezVous, eq(rendezVous.id, enregistrementsVisio.rendezVousId))
    .where(
      and(eq(enregistrementsVisio.instanceId, currentInstance), eq(enregistrementsVisio.id, id)),
    );
  if (!lu || lu.source === SOURCE_RDV_LIBRE || utile(lu.s)) return;
  await rendreLaMain(
    tx,
    instance,
    lu.eventId,
    prenom,
    'Enregistrement vide ou trop court : le compte rendu reste à écrire.',
  );
}

// La fin d'un enregistrement : son texte est assemblé ; s'il n'a rien donné, Marc reprend la main.
export async function finirSession(tx: Tx, id: string, fin: Fin): Promise<void> {
  if (await finaliser(tx, id, fin.relire)) await apres(tx, id, fin);
}
export async function finirCloses(tx: Tx, fin: Fin): Promise<void> {
  for (const id of await finaliserCloses(tx, fin.relire)) await apres(tx, id, fin);
}
