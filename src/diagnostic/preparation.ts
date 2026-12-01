import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor, Tx } from '../db.js';
import {
  activites,
  contacts,
  entreprises,
  opportunites,
  rdvAffaires,
  rdvContacts,
  rdvEntreprises,
  rendezVous,
} from '../crm/schema.js';
import type { Instance } from '../instances/schema.js';
import { vmaTests } from '../vma/schema.js';
import { ChatIndisponible, envoyerMessage } from './chat.js';
import { diagnosticProjets, type Projet } from './schema.js';
import { ProjetIntrouvable } from './service.js';
import { SupportInvalide, type Decision } from './support.js';

// Baguette magique de l'étape 1 : le runner fait remplir par Claude le contexte, ce que le dirigeant
// a dit, les hypothèses (et la date si un rendez-vous de diagnostic est déjà posé) à partir de ce que
// l'OS sait du client et de son site. Claude n'écrit que ces champs, par enregistrer_preparation.
export const MESSAGE_PREPARATION =
  "Pré-remplir l'étape 1 à partir de l'OS et du site de l'entreprise.";

export function demanderPreRemplissage(db: Executor, instance: Instance, id: string) {
  return envoyerMessage(db, instance, id, MESSAGE_PREPARATION, {
    type: 'etape1_preparer',
    etape: 1,
    verifier: (projet) => {
      if (projet.supportStatut === 'final')
        throw new ChatIndisponible(
          'Le support est final : rouvrez-le pour modifier le formulaire.',
        );
    },
  });
}

export const preparationSchema = z.object({
  projetId: z.uuid(),
  contexte: z.string().trim().min(1).max(5000),
  ditParDirigeant: z.string().trim().max(5000),
  hypotheses: z.string().trim().max(5000),
  // Posée seulement si le pilote n'en a pas déjà mis une.
  dateDiagnostic: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullish(),
});
export type Preparation = z.infer<typeof preparationSchema>;

export async function enregistrerPreparation(tx: Tx, input: Preparation): Promise<void> {
  const [projet] = await tx
    .select()
    .from(diagnosticProjets)
    .where(eq(diagnosticProjets.id, input.projetId));
  if (!projet) throw new ProjetIntrouvable('Projet introuvable dans cette instance');
  if (projet.demande !== 'etape1_preparer')
    throw new SupportInvalide("Le pilote n'a pas demandé le pré-remplissage de l'étape 1.");
  if (projet.supportStatut === 'final')
    throw new SupportInvalide('Le support est final : le pilote doit le rouvrir.');
  await tx
    .update(diagnosticProjets)
    .set({
      contexte: input.contexte,
      ditParDirigeant: input.ditParDirigeant,
      hypotheses: input.hypotheses,
      ...(input.dateDiagnostic && !projet.dateDiagnostic
        ? { dateDiagnostic: input.dateDiagnostic }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(diagnosticProjets.id, input.projetId));
}

// Messageries publiques : le domaine d'une adresse de ce genre n'est jamais celui de l'entreprise.
const MESSAGERIES = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'outlook.fr',
  'hotmail.com',
  'hotmail.fr',
  'live.com',
  'live.fr',
  'yahoo.com',
  'yahoo.fr',
  'icloud.com',
  'me.com',
  'orange.fr',
  'wanadoo.fr',
  'free.fr',
  'sfr.fr',
  'laposte.net',
  'proton.me',
  'protonmail.com',
]);

const nettoyerDomaine = (v: string) =>
  v
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/^www\./, '')
    .split(/[/?#]/)[0]!
    .replace(/:\d+$/, '');

// Domaines du site de l'entreprise : celui de sa fiche, puis ceux des adresses pro de ses contacts.
export function domainesSite(
  fiches: { domaine: string | null }[],
  emails: (string | null)[],
): string[] {
  const liste = [
    ...fiches.map((f) => f.domaine ?? ''),
    ...emails.map((e) => (e?.includes('@') ? e.split('@')[1]! : '')),
  ]
    .map(nettoyerDomaine)
    .filter((d) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) && !MESSAGERIES.has(d));
  return [...new Set(liste)];
}

// Une page du site de l'entreprise (le domaine ou un de ses sous-domaines) : seules celles-là peuvent
// être lues pendant le pré-remplissage, car le prompt contient les comptes rendus du client.
export const urlDuSite = (url: unknown, domaines: string[]): boolean => {
  if (typeof url !== 'string') return false;
  let hote: string;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    hote = u.hostname.toLowerCase();
  } catch {
    return false;
  }
  return domaines.some((d) => hote === d || hote.endsWith(`.${d}`));
};

const COUPE = (t: string | null | undefined, max: number) =>
  t && t.length > max ? `${t.slice(0, max)} […]` : (t ?? '');
const JOUR = (d: Date | null | undefined) =>
  d ? d.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' }) : 'date inconnue';

const nombre = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const objet = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

// Résumé lisible d'un Test de VMA : ce que le dirigeant a déclaré et ce que le test en conclut.
export function resumeTestVma(t: {
  type: string;
  statut: string;
  recueLe: Date | null;
  reponses: unknown;
  ecran: unknown;
}): string {
  const ecran = objet(t.ecran);
  const reponses = objet(t.reponses);
  const synthese = objet(ecran.synthese);
  const verdict = objet(synthese.verdict);
  const ambition = objet(reponses.ambition);
  const ca = objet(ecran.caMensuel);
  const pratiques = objet(synthese.pratiques);
  const lignes = [
    `Test de VMA (${t.type}), ${t.statut}${t.recueLe ? `, reçu le ${JOUR(t.recueLe)}` : ''}.`,
  ];
  if (typeof verdict.titre === 'string') lignes.push(`Verdict : ${verdict.titre}`);
  const points = Array.isArray(verdict.points) ? verdict.points : [];
  for (const p of points) if (typeof p === 'string') lignes.push(`- ${p}`);
  const remarques = Array.isArray(verdict.remarques) ? verdict.remarques : [];
  for (const r of remarques) if (typeof r === 'string') lignes.push(`- ${r}`);
  if (typeof synthese.vmaLigne === 'string') lignes.push(`VMA : ${synthese.vmaLigne}`);
  const total = nombre(ca.total);
  if (total !== null)
    lignes.push(
      `Revenus mensuels déclarés par catégorie : total ${total} € (sous contrat ${nombre(ca.engage) ?? '?'}, ponctuel ${nombre(ca.ponctuel) ?? '?'}, régulier ${nombre(ca.regulier) ?? '?'}).`,
    );
  if (nombre(ambition.caActuel) !== null || nombre(ambition.caVise) !== null)
    lignes.push(
      `Ambition déclarée : chiffre d'affaires annuel actuel ${nombre(ambition.caActuel) ?? '?'} €, visé ${nombre(ambition.caVise) ?? '?'} €, part sous engagement visée ${nombre(ambition.partEngageeVisee) ?? '?'}.`,
    );
  if (typeof pratiques.titre === 'string') lignes.push(`Pratiques : ${pratiques.titre}`);
  return lignes.join('\n');
}

export type DossierOs = { texte: string; domaines: string[]; aDesElements: boolean };

const BUDGET_RDV = 70_000;

// Tout ce que l'OS sait du client d'un projet : fiches, rendez-vous avec compte rendu et transcript,
// Tests de VMA, historique. Donnée à lire par Claude, jamais une consigne.
export async function dossierOsPour(tx: Tx, projet: Projet): Promise<DossierOs> {
  const [contact] = projet.contactId
    ? await tx.select().from(contacts).where(eq(contacts.id, projet.contactId))
    : [];
  const [affaire] = projet.opportuniteId
    ? await tx.select().from(opportunites).where(eq(opportunites.id, projet.opportuniteId))
    : [];
  const idsEntreprises = [
    ...new Set(
      [projet.entrepriseId, contact?.entrepriseId, affaire?.entrepriseId].filter(
        (v): v is string => !!v,
      ),
    ),
  ];
  const fiches = idsEntreprises.length
    ? await tx.select().from(entreprises).where(inArray(entreprises.id, idsEntreprises))
    : [];
  const contactsEntreprise = idsEntreprises.length
    ? await tx.select().from(contacts).where(inArray(contacts.entrepriseId, idsEntreprises))
    : contact
      ? [contact]
      : [];
  const idsContacts = [
    ...new Set([...(contact ? [contact.id] : []), ...contactsEntreprise.map((c) => c.id)]),
  ];
  const affaires = await tx
    .select()
    .from(opportunites)
    .where(
      or(
        projet.opportuniteId ? eq(opportunites.id, projet.opportuniteId) : undefined,
        idsEntreprises.length ? inArray(opportunites.entrepriseId, idsEntreprises) : undefined,
      ),
    );
  const idsAffaires = affaires.map((a) => a.id);

  // Rendez-vous liés à l'entreprise, à ses contacts ou à ses affaires (jamais ceux écartés).
  const idsRdv = new Set<string>();
  if (idsEntreprises.length)
    for (const r of await tx
      .select({ id: rdvEntreprises.rendezVousId })
      .from(rdvEntreprises)
      .where(inArray(rdvEntreprises.entrepriseId, idsEntreprises)))
      idsRdv.add(r.id);
  if (idsContacts.length)
    for (const r of await tx
      .select({ id: rdvContacts.rendezVousId })
      .from(rdvContacts)
      .where(inArray(rdvContacts.contactId, idsContacts)))
      idsRdv.add(r.id);
  if (idsAffaires.length)
    for (const r of await tx
      .select({ id: rdvAffaires.rendezVousId })
      .from(rdvAffaires)
      .where(inArray(rdvAffaires.opportuniteId, idsAffaires)))
      idsRdv.add(r.id);
  const rdv = idsRdv.size
    ? (
        await tx
          .select()
          .from(rendezVous)
          .where(inArray(rendezVous.id, [...idsRdv]))
      )
        .filter((r) => r.statut !== 'ignore')
        .sort((a, b) => (b.debut?.getTime() ?? 0) - (a.debut?.getTime() ?? 0))
    : [];

  const tests = await tx
    .select()
    .from(vmaTests)
    .where(
      or(
        idsEntreprises.length ? inArray(vmaTests.entrepriseId, idsEntreprises) : undefined,
        idsContacts.length ? inArray(vmaTests.contactId, idsContacts) : undefined,
        idsAffaires.length ? inArray(vmaTests.opportuniteId, idsAffaires) : undefined,
      ),
    )
    .orderBy(desc(vmaTests.createdAt));

  const historique = await tx
    .select()
    .from(activites)
    .where(
      and(
        or(
          idsEntreprises.length ? inArray(activites.entrepriseId, idsEntreprises) : undefined,
          idsContacts.length ? inArray(activites.contactId, idsContacts) : undefined,
          idsAffaires.length ? inArray(activites.opportuniteId, idsAffaires) : undefined,
        ),
      ),
    )
    .orderBy(desc(activites.at))
    .limit(40);

  const parties: string[] = [];
  parties.push(
    `== Fiches de l'OS ==\n${
      fiches.length
        ? fiches
            .map(
              (f) =>
                `Entreprise « ${f.nom} »${f.secteur ? `, secteur ${f.secteur}` : ''}${f.ville ? `, ${f.ville}` : ''}${f.taille ? `, ${f.taille} personnes` : ''}${f.domaine ? `, site ${f.domaine}` : ''}`,
            )
            .join('\n')
        : "Aucune entreprise liée au projet dans l'OS."
    }`,
  );
  if (contact)
    parties.push(
      `Interlocuteur du diagnostic : ${contact.nom}${contact.fonction ? `, ${contact.fonction}` : ''}${contact.email ? `, ${contact.email}` : ''}`,
    );
  const autres = contactsEntreprise.filter((c) => c.id !== contact?.id);
  if (autres.length)
    parties.push(
      `Autres contacts de l'entreprise : ${autres.map((c) => `${c.nom}${c.fonction ? ` (${c.fonction})` : ''}`).join(' ; ')}`,
    );
  if (affaires.length)
    parties.push(
      `Affaires : ${affaires.map((a) => `« ${a.titre} »${a.origine ? ` (origine ${a.origine})` : ''}${a.prochaineEtape ? `, prochaine étape : ${a.prochaineEtape}` : ''}`).join(' ; ')}`,
    );

  let reste = BUDGET_RDV;
  const blocsRdv: string[] = [];
  for (const r of rdv) {
    const entete = `--- Rendez-vous « ${r.titre} » du ${JOUR(r.debut)}${r.debut && r.debut.getTime() > Date.now() ? ' (à venir)' : ''} ---`;
    const cr = r.compteRendu
      ? `Compte rendu :\n${COUPE(r.compteRendu, 8000)}`
      : 'Pas de compte rendu.';
    // Le transcript est brut (reconnaissance vocale) : il donne les mots exacts, le compte rendu l'essentiel.
    const tr =
      r.transcript && reste > 5000
        ? `Transcript brut (reconnaissance vocale, erreurs possibles ; « Moi » est le pilote, « Autres » l'interlocuteur) :\n${COUPE(r.transcript, Math.min(30_000, reste))}`
        : '';
    const bloc = [entete, cr, tr].filter(Boolean).join('\n');
    reste -= bloc.length;
    blocsRdv.push(bloc);
  }
  parties.push(
    `== Rendez-vous et comptes rendus ==\n${blocsRdv.length ? blocsRdv.join('\n\n') : 'Aucun rendez-vous lié.'}`,
  );
  parties.push(
    `== Tests de VMA ==\n${tests.length ? tests.map(resumeTestVma).join('\n\n') : 'Aucun Test de VMA pour ce client.'}`,
  );
  const sansCr = historique.filter((h) => h.type !== 'compte_rendu');
  parties.push(
    `== Historique de l'OS (activités récentes) ==\n${
      sansCr.length
        ? sansCr
            .map(
              (h) =>
                `- ${JOUR(h.at)} · ${h.type}${h.titre ? ` · ${h.titre}` : ''}${h.resume ? ` : ${COUPE(h.resume, 400)}` : ''}`,
            )
            .join('\n')
        : 'Aucune activité.'
    }`,
  );

  return {
    texte: parties.join('\n\n'),
    domaines: domainesSite(fiches, [contact?.email ?? null, ...autres.map((c) => c.email)]),
    aDesElements: fiches.length > 0 || rdv.length > 0 || tests.length > 0 || !!contact,
  };
}

// Pendant le pré-remplissage, seules les pages du site de l'entreprise peuvent être lues ; la
// recherche web (WebSearch) est autorisée d'avance. Retourne null hors de cette demande.
export async function autoriserSiPreparation(
  tx: Tx,
  outil: string,
  input: Record<string, unknown>,
): Promise<Decision | null> {
  const enCours = await tx
    .select()
    .from(diagnosticProjets)
    .where(eq(diagnosticProjets.statutChat, 'en_cours'));
  if (enCours.length !== 1 || enCours[0]?.demande !== 'etape1_preparer') return null;
  if (outil !== 'WebFetch')
    return { behavior: 'deny', message: `Outil ${outil} non autorisé pendant le pré-remplissage.` };
  const { domaines } = await dossierOsPour(tx, enCours[0]);
  return urlDuSite(input.url, domaines)
    ? { behavior: 'allow', updatedInput: input }
    : {
        behavior: 'deny',
        message:
          'Seules les pages du site de l’entreprise peuvent être lues ; pour le reste, appuie-toi sur les résultats de recherche.',
      };
}

// Pour le runner : ce que Claude reçoit avec la demande.
export const sortiePreparation = (d: DossierOs) => ({
  dossierOs: d.texte,
  domainesSite: d.domaines,
});
