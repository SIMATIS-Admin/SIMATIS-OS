import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { ajouterLien, verifierCible, type CibleRdv } from '../conversion/liens-rdv.js';
import { contactsParEmails } from '../crm/emails.js';
import { contacts, opportunites, rendezVous } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { logEvent } from '../journal/service.js';
import { salutation } from '../mail/gabarit.js';
import { creerLots, type Lots } from '../messages/lots.js';
import {
  ajouterPiece,
  annulerEnvoi,
  creerRedaction,
  demanderEnvoi,
  lireRedaction,
  modifierRedaction,
  supprimerRedaction,
  type RedactionVue,
} from '../messages/redaction.js';
import { jourDe } from '../pilotage/realisees.js';
import { canWriteReal } from '../propositions/service.js';
import { signatureExiste } from '../prospection/signatures.js';
import { demandeAccord } from '../visio/invitation.js';
import { agendaAJour } from './acces.js';
import { DANS_L_OS } from './choix.js';
import { periodeDe, ranger, suivreRdvOs, type Contexte, type Gens } from './copie.js';
import { pendantEcriture } from './ecritures.js';
import { empreinte, type Visible } from './empreinte.js';
import {
  agendaPrincipal,
  mesAdresses,
  organisateurDe,
  ouvrirEcrivain,
  type EcrireDeps,
} from './ecrivain.js';
import { PARIS } from './fuseau.js';
import { reponseIcs } from './ical.js';
import { invitationDe, type InvitationLue } from './invitations.js';
import { aConvertir, chezGoogle } from './origine.js';
import { raisonDe } from './panne.js';
import { corpsDuPilote, mailDe, mailDeReponse, type Changement, type Horaire } from './prevenir.js';
import {
  agendaEvenements,
  agendaInvitations,
  agendas,
  type Agenda,
  type LigneEvenement,
} from './schema.js';
import { estMeet, sansBlocMeet, sansInvitesGoogle } from './traces-google.js';
import {
  GesteImpossible,
  ModifieAilleurs,
  type EcrivainAgenda,
  type Ecriture,
  type Envoi,
  type Fait,
  type MaReponse,
  type Personne,
  type SaisieEvenement,
} from './types.js';

type Fiche = typeof rendezVous.$inferSelect;
type Liens = Partial<Record<CibleRdv, string>>;
type Contact = { nom: string; prenom: string | null };
export type Demande = {
  // Choisi par l'écran : le même formulaire envoyé deux fois ne fait qu'un rendez-vous.
  id: string;
  agendaId?: string | undefined;
  saisie: SaisieEvenement;
  liens?: Liens | undefined;
};
type Vu = { version: string; portee: 'une' | 'tout' };
export type Resultat = {
  id: string | null;
  jeton: string;
  // Ceux à qui un mail peut l'annoncer ; null quand il n'y a rien à annoncer.
  prevenir: string[] | null;
  // Rien n'est parti chez le fournisseur.
  dansLOs: boolean;
};
// Ce que les invités savent du rendez-vous ; null s'ils ne savent même pas qu'il existe.
type Connu = Horaire & { invites: Personne[]; organisateur?: string | null };
type Annonce = { changement: Changement; a: Personne[]; tous: Personne[]; connu: Connu | null };
const HEURE = 3_600_000;
// De quoi annuler et prévenir.
type Geste = {
  agenda: Agenda | null;
  // L'agenda d'où le geste a pris l'événement, lequel c'était, et ce que Marc y changeait.
  repris?: { source: Agenda; id: string; saisie: string };
  fait: Fait | null;
  // Pour une série, la seule date changée ; '' pour tout l'événement.
  occurrence: string;
  // La fiche du rendez-vous avant le geste ; `creee` : elle est née avec lui, sous cet identifiant.
  fiche: Fiche | { creee: string } | null;
  // Les invités d'avant, quand le geste les a changés.
  gens: Gens | null;
  // L'événement que le geste a laissé.
  reste: LigneEvenement | null;
  titre: string;
  dansLOs: boolean;
  annonce: Annonce | null;
  envoi?: Envoi | undefined;
  // Marc a répondu, ou un geste suivant a repris la question.
  clos?: boolean;
  // Le geste dont celui-ci a repris la question.
  avant?: string | undefined;
  mail?: string;
  // Une réponse à l'invitation d'un autre, et ce que Marc en disait avant.
  repondu?: { invitationId: string; reponse: MaReponse; avant: MaReponse | null };
};
export type Repondu = Pick<Resultat, 'id' | 'jeton' | 'dansLOs'> & { mail: RedactionVue };
// Le mail que Marc a relu dans le formulaire ; `enReponseA` : le mail reçu auquel il répond.
export type MailDuPilote = {
  objet: string;
  texte: string;
  // Absente : celle par défaut.
  signatureId?: string | null | undefined;
  enReponseA?: string | undefined;
};
export type Question = {
  jeton: string;
  // null : supprimé.
  id: string | null;
  qui: string[];
  titre: string;
  debut: string;
  fin: string;
  journee: boolean;
  supprime: boolean;
  dansLOs: boolean;
};
export type GestesDeps = EcrireDeps & { lots?: Lots<Geste> };
export type Gestes = ReturnType<typeof creerGestes>;

const TROP_TARD = 'Il est trop tard pour annuler ce changement ici.';
const UNE_HEURE = 60 * 60_000;

// Un rendez-vous de l'OS que l'agenda n'a pas encore, au format d'un événement.
export const visibleDe = (r: Fiche): Visible => ({
  titre: r.titre,
  debut: r.debut ?? r.createdAt,
  fin: r.fin ?? r.debut ?? r.createdAt,
  journee: false,
  lieu: r.lieu,
  description: null,
  lienVisio: r.lienVisio,
  rappelMin: null,
  invites: r.participants.map((adresse) => ({ adresse, nom: null })),
});

async function agendaDe(tx: Tx, id: string): Promise<Agenda | undefined> {
  const [a] = await tx
    .select()
    .from(agendas)
    .where(
      and(eq(agendas.instanceId, currentInstance), eq(agendas.id, id), isNull(agendas.supprimeLe)),
    );
  return a;
}

// Pour les rendez-vous qu'aucun fournisseur ne peut recevoir.
async function agendaDansLOs(tx: Tx): Promise<Agenda> {
  const [a] = await tx
    .insert(agendas)
    .values({
      instanceId: currentInstance,
      sorte: 'os',
      fournisseur: 'os',
      cle: DANS_L_OS,
      nom: 'Dans l’OS',
      droits: 'modification',
      suivi: true,
    })
    .onConflictDoUpdate({
      target: [agendas.instanceId, agendas.fournisseur, agendas.cle],
      set: { supprimeLe: null },
    })
    .returning();
  return a!;
}

async function ficheDe(tx: Tx, eventId: string | null): Promise<Fiche | null> {
  if (!eventId) return null;
  const [r] = await tx
    .select()
    .from(rendezVous)
    .where(and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.eventId, eventId)));
  return r ?? null;
}

async function connus(tx: Tx, invites: Personne[]): Promise<Map<string, Contact & { id: string }>> {
  const ids = await contactsParEmails(
    tx,
    invites.map((i) => i.adresse),
  );
  if (ids.size === 0) return new Map();
  const lus = await tx
    .select({ id: contacts.id, nom: contacts.nom, prenom: contacts.prenom })
    .from(contacts)
    .where(and(eq(contacts.instanceId, currentInstance), inArray(contacts.id, [...ids.values()])));
  const parId = new Map(lus.map((c) => [c.id, c]));
  return new Map(
    [...ids].flatMap(([adresse, id]) => (parId.has(id) ? [[adresse, parId.get(id)!]] : [])),
  );
}
const nommer = (invites: Personne[], qui: Map<string, Contact>): Personne[] =>
  invites.map((i) => ({
    adresse: i.adresse.trim().toLowerCase(),
    nom: i.nom ?? qui.get(i.adresse.trim().toLowerCase())?.nom ?? null,
  }));

// Les fiches du client : celles choisies, sinon celles des invités. Une affaire n'est reprise que
// s'il n'y en a qu'une d'ouverte.
export async function liensDuClient(tx: Tx, choisis: Liens, contactIds: string[]) {
  const liens: [CibleRdv, string][] = [];
  const cles: CibleRdv[] = ['contact', 'entreprise', 'affaire'];
  for (const cle of cles) {
    const id = choisis[cle];
    if (!id) continue;
    await verifierCible(tx, cle, id);
    liens.push([cle, id]);
  }
  if (liens.length > 0 || contactIds.length === 0) return liens;
  const gens = await tx
    .select({ entrepriseId: contacts.entrepriseId })
    .from(contacts)
    .where(and(eq(contacts.instanceId, currentInstance), inArray(contacts.id, contactIds)));
  const entreprises = [...new Set(gens.flatMap((c) => c.entrepriseId ?? []))];
  const ouvertes = await tx
    .select({
      id: opportunites.id,
      contactId: opportunites.contactId,
      entrepriseId: opportunites.entrepriseId,
    })
    .from(opportunites)
    .where(and(eq(opportunites.instanceId, currentInstance), isNull(opportunites.clos)));
  const siennes = ouvertes.filter(
    (o) =>
      (o.contactId && contactIds.includes(o.contactId)) ||
      (o.entrepriseId && entreprises.includes(o.entrepriseId)),
  );
  for (const id of new Set(contactIds)) liens.push(['contact', id]);
  for (const id of entreprises) liens.push(['entreprise', id]);
  if (siennes.length === 1) liens.push(['affaire', siennes[0]!.id]);
  return liens;
}

const horaireChange = (a: Horaire, b: Horaire) =>
  a.debut.getTime() !== b.debut.getTime() ||
  a.fin.getTime() !== b.fin.getTime() ||
  a.journee !== b.journee;

const DEJA_PARTI = 'Ce mail est déjà parti.';
async function retirerMail(tx: Tx, mail: string, refus: string): Promise<void> {
  const etat = await annulerEnvoi(tx, mail);
  // Sans rédaction, il est déjà rangé parmi les messages envoyés.
  if (etat === 'partie' || etat === null) throw new GesteImpossible(refus);
  await supprimerRedaction(tx, mail);
}

// Les actions sur un même geste attendent leur tour : deux clics à la fois ne font qu'un mail.
const files = new WeakMap<Geste, Promise<unknown>>();
function aSonTour<T>(geste: Geste, action: () => Promise<T>): Promise<T> {
  const suite = (files.get(geste) ?? Promise.resolve()).then(action, action);
  files.set(geste, suite);
  return suite;
}

const FERMEES: Record<InvitationLue['etat'], string | null> = {
  ouverte: null,
  passee: 'Ce rendez-vous est passé : il n’y a plus rien à répondre.',
  remplacee: 'Un mail plus récent remplace cette invitation. Répondez depuis celui-là.',
  etrangere:
    'Ce mail ne vient pas de l’organisateur du rendez-vous que vous avez dans l’agenda : l’OS n’y touche pas.',
};

export function creerGestes({
  db,
  realWrites,
  lots = creerLots<Geste>(UNE_HEURE),
  ...acces
}: GestesDeps) {
  const dans = <T>(i: Instance, fn: (tx: Tx) => Promise<T>) => withInstance(db, i.id, fn);

  // Chez le fournisseur d'abord, puis dans la copie. S'il refuse, rien ne change dans l'OS.
  async function ecrire<T>(
    instance: Instance,
    agenda: Agenda,
    chezLui: (e: EcrivainAgenda) => Promise<Ecriture | 'relire'>,
    ensuite: (tx: Tx) => Promise<T>,
    {
      gens,
      source,
      dates,
    }: Pick<Contexte, 'gens' | 'dates'> & { source?: Agenda | undefined } = {},
  ): Promise<T> {
    const ouvert = await ouvrirEcrivain({ db, realWrites, ...acces }, instance, agenda);
    try {
      const ecriture = async () => {
        const lecture = await chezLui(ouvert);
        const maintenant = new Date();
        const lue =
          lecture === 'relire'
            ? // Fait chez le fournisseur : s'il ne répond plus, le prochain relevé le montrera.
              await ouvert
                .lire?.(agenda.cle, { repere: null, connus: new Map() }, periodeDe(maintenant))
                .catch(() => null)
            : lecture;
        return dans(instance, async (tx) => {
          const contexte = {
            moi: await mesAdresses(tx),
            maintenant,
            reprise: () => undefined,
            gens,
            dates,
          };
          if (lue) await ranger(tx, agenda, lue, contexte);
          if (source && lecture !== 'relire' && lecture.source)
            await ranger(tx, source, lecture.source, { ...contexte, gens: undefined });
          await suivreRdvOs(tx, maintenant);
          return ensuite(tx);
        });
      };
      return await pendantEcriture(agenda.id, () =>
        source ? pendantEcriture(source.id, ecriture) : ecriture(),
      );
    } catch (erreur) {
      if (erreur instanceof ModifieAilleurs) await relire(instance);
      throw erreur;
    }
  }
  const relire = (instance: Instance) => agendaAJour(db, instance, acces, { force: true });

  // L'événement tel que le geste l'a laissé ; pour une série, la date la plus proche.
  async function retrouver(
    tx: Tx,
    agenda: Agenda,
    uid: string,
    { occurrence, debut }: { occurrence?: string; debut: Date },
  ): Promise<LigneEvenement | null> {
    const lignes = await tx
      .select()
      .from(agendaEvenements)
      .where(
        and(
          eq(agendaEvenements.agendaId, agenda.id),
          eq(agendaEvenements.uid, uid),
          isNull(agendaEvenements.supprimeLe),
        ),
      );
    const ecart = (e: LigneEvenement) => Math.abs(e.debut.getTime() - debut.getTime());
    return (
      lignes.find((e) => e.occurrence === occurrence) ??
      lignes.sort((x, y) => ecart(x) - ecart(y))[0] ??
      null
    );
  }

  // Qui prévenir : personne si Marc n'est pas l'organisateur, si c'est passé, ou si l'horaire n'a
  // pas bougé ; un nouvel invité, lui, ne sait encore rien.
  async function annoncer(
    tx: Tx,
    avant: Connu | null,
    apres: LigneEvenement | null,
    serie: boolean,
  ): Promise<Annonce | null> {
    const organisateur = (apres ?? avant)?.organisateur?.toLowerCase();
    if (organisateur && !(await mesAdresses(tx)).includes(organisateur)) return null;
    const maintenant = new Date();
    if (!serie && (apres ?? avant)!.fin <= maintenant) return null;
    const tous = apres?.invites ?? avant?.invites ?? [];
    const deja = new Set(avant?.invites.map((i) => i.adresse));
    const nouvelHoraire = !avant || !apres || horaireChange(avant, apres);
    const concernes = nouvelHoraire ? tous : tous.filter((i) => !deja.has(i.adresse));
    const a = concernes.filter((i) => !i.adresse.endsWith('.calendar.google.com'));
    if (a.length === 0) return null;
    const qui = await connus(tx, tous);
    return {
      changement: nouvelHoraire ? { avant, apres, serie } : { avant: null, apres, serie },
      a: nommer(a, qui),
      tous: nommer(tous, qui),
      connu: avant,
    };
  }

  // Les questions qui attendent encore la réponse de Marc.
  const ouvertes = (instance: Instance) =>
    lots.lister(instance.id).filter(({ lot }) => lot.annonce && !lot.mail && !lot.clos);
  const questionSur = (instance: Instance, agenda: Agenda, uid: string, occurrence: string) =>
    ouvertes(instance).findLast(
      ({ lot }) =>
        lot.agenda?.id === agenda.id && lot.fait?.uid === uid && lot.occurrence === occurrence,
    );

  const resultat = (jeton: string, geste: Geste): Resultat => ({
    id: geste.reste?.id ?? null,
    jeton,
    prevenir: geste.annonce?.a.map((p) => p.nom ?? p.adresse) ?? null,
    dansLOs: geste.dansLOs,
  });
  const rendre = (instance: Instance, geste: Geste): Resultat =>
    resultat(lots.garder(instance.id, geste), geste);

  // Deux clics sur la même invitation ne font qu'une réponse ; sur le même ancien rendez-vous,
  // qu'une conversion.
  const reponses = new Map<string, Promise<unknown>>();
  function lUneApresLAutre<T>(cle: string, action: () => Promise<T>): Promise<T> {
    const suite = (reponses.get(cle) ?? Promise.resolve()).then(action, action);
    const fini = () => {
      if (reponses.get(cle) === garde) reponses.delete(cle);
    };
    const garde = suite.then(fini, fini);
    reponses.set(cle, garde);
    return suite;
  }

  const noter = (tx: Tx, action: string, evenement: string | null) =>
    logEvent(tx, { acteur: 'pilote', action, niveau: 'L1', details: { evenement } });

  async function creerDans(
    instance: Instance,
    { id, agendaId, saisie, liens = {} }: Demande,
    // Un rendez-vous de l'OS qui n'était dans aucun agenda.
    ancienne: Fiche | null = null,
  ): Promise<Resultat> {
    const p = await dans(instance, async (tx) => {
      const voulu = agendaId ? await agendaDe(tx, agendaId) : await agendaPrincipal(tx);
      if (agendaId && !voulu) throw new GesteImpossible('Cet agenda n’existe plus.');
      const dansLOs = !voulu || (voulu.fournisseur !== 'os' && !canWriteReal(instance, realWrites));
      const qui = await connus(tx, saisie.invites);
      const client = await liensDuClient(
        tx,
        liens,
        [...qui.values()].map((c) => c.id),
      );
      return {
        agenda: dansLOs ? await agendaDansLOs(tx) : voulu,
        dansLOs,
        client,
        invites: nommer(saisie.invites, qui),
        organisateur: await organisateurDe(tx),
      };
    });
    const { agenda, client, invites } = p;
    const idOs = ancienne?.eventId ?? (client.length > 0 ? `os:${id}` : null);
    let fait: Fait | null = null;
    return ecrire(
      instance,
      agenda,
      async (e) => {
        fait = await e.creer(
          agenda.cle,
          { ...saisie, invites },
          { id, idOs, organisateur: invites.length > 0 ? p.organisateur : null },
        );
        return fait.lecture;
      },
      async (tx) => {
        const debut = new Date(saisie.debut);
        const ligne = await retrouver(tx, agenda, fait!.uid, { debut });
        if (idOs && ligne) {
          const deja = await ficheDe(tx, idOs);
          const champs = {
            titre: ligne.titre,
            debut: ligne.debut,
            fin: ligne.fin,
            lieu: ligne.lieu,
            lienVisio: ligne.lienVisio,
            participants: invites.map((i) => i.adresse),
          };
          if (deja) await tx.update(rendezVous).set(champs).where(eq(rendezVous.id, deja.id));
          else {
            const [fiche] = await tx
              .insert(rendezVous)
              .values({ ...champs, instanceId: currentInstance, eventId: idOs, statut: 'rdv' })
              .returning({ id: rendezVous.id });
            for (const [cle, cible] of client) await ajouterLien(tx, fiche!.id, cle, cible);
          }
        }
        await noter(tx, 'Rendez-vous créé dans l’OS', ligne?.id ?? null);
        const annonce =
          ligne &&
          (await annoncer(
            tx,
            ancienne && visibleDe(ancienne),
            ligne,
            !ancienne && ligne.occurrence !== '',
          ));
        // Le même formulaire, envoyé deux fois : une seule question.
        const deux = questionSur(instance, agenda, fait!.uid, '');
        if (deux) lots.prendre(instance.id, deux.id);
        return rendre(instance, {
          agenda,
          fait,
          occurrence: '',
          fiche: ancienne ?? (idOs ? { creee: idOs } : null),
          gens: null,
          reste: ligne,
          titre: saisie.titre,
          dansLOs: p.dansLOs,
          annonce,
        });
      },
    );
  }

  // L'événement que Marc regarde, s'il n'a pas changé depuis.
  async function regarde(instance: Instance, id: string, version: string) {
    const vu = await dans(instance, async (tx) => {
      const [l] = await tx
        .select({ e: agendaEvenements, agenda: agendas })
        .from(agendaEvenements)
        .innerJoin(agendas, eq(agendas.id, agendaEvenements.agendaId))
        .where(
          and(
            eq(agendaEvenements.instanceId, currentInstance),
            eq(agendaEvenements.id, id),
            isNull(agendaEvenements.supprimeLe),
            isNull(agendas.supprimeLe),
          ),
        );
      return l && { ...l, moi: await mesAdresses(tx), fiche: await ficheDe(tx, l.e.idOs) };
    });
    if (!vu || empreinte(vu.e) !== version) throw new ModifieAilleurs();
    return vu;
  }
  // Un rendez-vous de l'OS que la copie ne connaît pas. L'agenda l'a peut-être déjà : il est relu
  // d'abord, pour ne pas l'y mettre deux fois.
  async function regardeFiche(instance: Instance, eventId: string, version: string) {
    const fiche = await dans(instance, (tx) => ficheDe(tx, eventId));
    if (!fiche || empreinte(visibleDe(fiche)) !== version) throw new ModifieAilleurs();
    await relire(instance);
    const [copie] = await dans(instance, (tx) =>
      tx
        .select()
        .from(agendaEvenements)
        .where(
          and(
            eq(agendaEvenements.instanceId, currentInstance),
            eq(agendaEvenements.idOs, eventId),
            isNull(agendaEvenements.supprimeLe),
          ),
        ),
    );
    return { fiche, copie };
  }
  const porteeDe = (e: LigneEvenement, portee: Vu['portee']) =>
    portee === 'tout' || !e.occurrence ? ('tout' as const) : { occurrence: e.occurrence };

  async function remettreFiche(tx: Tx, geste: Geste) {
    if (geste.fiche && 'creee' in geste.fiche) {
      await tx
        .delete(rendezVous)
        .where(
          and(
            eq(rendezVous.instanceId, currentInstance),
            eq(rendezVous.eventId, geste.fiche.creee),
            isNull(rendezVous.compteRendu),
            isNull(rendezVous.transcript),
          ),
        );
    } else if (geste.fiche) {
      const { id, titre, debut, fin, lieu, lienVisio, participants, statut, tri } = geste.fiche;
      await tx
        .update(rendezVous)
        .set({ titre, debut, fin, lieu, lienVisio, participants, statut, tri })
        .where(and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.id, id)));
    }
  }

  return {
    creer: (instance: Instance, demande: Demande) => creerDans(instance, demande),

    async modifier(
      instance: Instance,
      id: string,
      { version, portee, saisie: voulue }: Vu & { saisie: Partial<SaisieEvenement> },
    ): Promise<Resultat> {
      const saisie = voulue.invites
        ? {
            ...voulue,
            invites: await dans(instance, async (tx) =>
              nommer(voulue.invites!, await connus(tx, voulue.invites!)),
            ),
          }
        : voulue;
      if (id.startsWith('os:')) {
        const { fiche, copie } = await regardeFiche(instance, id, version);
        if (copie)
          return this.modifier(instance, copie.id, {
            version: empreinte(copie),
            portee,
            saisie,
          });
        const { debut, fin, titre, lieu, lienVisio, invites } = visibleDe(fiche);
        return creerDans(
          instance,
          {
            // Pas celui de la fiche : après une annulation, Google refuserait de le reprendre.
            id: randomUUID(),
            saisie: {
              titre,
              lieu,
              lienVisio,
              description: null,
              debut: debut.toISOString(),
              fin: fin.toISOString(),
              journee: false,
              repetition: null,
              invites,
              rappelMin: null,
              occupe: true,
              ...saisie,
            },
          },
          fiche,
        );
      }
      const { e: avant, agenda, fiche, moi } = await regarde(instance, id, version);
      let fait: Fait | null = null;
      return ecrire(
        instance,
        agenda,
        async (e) => {
          fait = await e.modifier(agenda.cle, { ...avant, moi }, porteeDe(avant, portee), saisie);
          return fait.lecture;
        },
        async (tx) => {
          const apres = await retrouver(tx, agenda, avant.uid, {
            occurrence: avant.occurrence,
            debut: saisie.debut ? new Date(saisie.debut) : avant.debut,
          });
          if (apres?.idOs && (saisie.invites || saisie.lienVisio !== undefined))
            await tx
              .update(rendezVous)
              .set({
                participants: apres.invites.map((i) => i.adresse),
                lienVisio: apres.lienVisio,
              })
              .where(
                and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.eventId, apres.idOs)),
              );
          await noter(tx, 'Rendez-vous modifié dans l’OS', id);
          const occurrence = portee === 'une' ? avant.occurrence : '';
          const serie = portee === 'tout' && avant.occurrence !== '';
          const precedent = questionSur(instance, agenda, avant.uid, occurrence);
          const connu = precedent ? precedent.lot.annonce!.connu : avant;
          const annonce = apres && (await annoncer(tx, connu, apres, serie));
          if (precedent) precedent.lot.clos = true;
          return rendre(instance, {
            agenda,
            fait,
            occurrence,
            fiche,
            gens: saisie.invites ? avant : null,
            reste: apres,
            titre: apres?.titre ?? avant.titre,
            dansLOs: false,
            annonce,
            envoi: { uid: (await chezGoogle(tx, avant, agenda))?.uid },
            avant: precedent?.id,
          });
        },
        { gens: saisie.invites && { uid: avant.uid, garder: null } },
      );
    },

    async supprimer(instance: Instance, id: string, { version, portee }: Vu): Promise<Resultat> {
      if (id.startsWith('os:')) {
        const { fiche, copie } = await regardeFiche(instance, id, version);
        if (copie) return this.supprimer(instance, copie.id, { version: empreinte(copie), portee });
        return dans(instance, async (tx) => {
          await tx
            .update(rendezVous)
            .set({ statut: 'ignore', tri: 'manuel' })
            .where(and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.id, fiche.id)));
          await noter(tx, 'Rendez-vous supprimé dans l’OS', id);
          return rendre(instance, {
            agenda: null,
            fait: null,
            occurrence: '',
            fiche,
            gens: null,
            reste: null,
            titre: fiche.titre,
            dansLOs: false,
            annonce: null,
          });
        });
      }
      const { e: avant, agenda, fiche } = await regarde(instance, id, version);
      let fait: Fait | null = null;
      return ecrire(
        instance,
        agenda,
        async (e) => {
          fait = await e.supprimer(agenda.cle, avant, porteeDe(avant, portee));
          return fait.lecture;
        },
        async (tx) => {
          await noter(tx, 'Rendez-vous supprimé dans l’OS', id);
          const occurrence = portee === 'une' ? avant.occurrence : '';
          const serie = portee === 'tout' && avant.occurrence !== '';
          const precedent = questionSur(instance, agenda, avant.uid, occurrence);
          const connu = precedent ? precedent.lot.annonce!.connu : avant;
          const annonce = connu && (await annoncer(tx, connu, null, serie));
          if (precedent) precedent.lot.clos = true;
          return rendre(instance, {
            agenda,
            fait,
            occurrence,
            fiche,
            gens: null,
            reste: null,
            titre: avant.titre,
            dansLOs: false,
            annonce,
            envoi: { uid: (await chezGoogle(tx, avant, agenda))?.uid },
            avant: precedent?.id,
          });
        },
      );
    },

    // Un rendez-vous importé de Google passe dans l'agenda principal, avec sa série, sous l'identité
    // que ses invités lui connaissent.
    convertir(
      instance: Instance,
      id: string,
      { version, saisie = {} }: { version: string; saisie?: Partial<SaisieEvenement> },
    ): Promise<Resultat> {
      return lUneApresLAutre(`${instance.id} ${id}`, async () => {
        const deja = lots.lister(instance.id).findLast(({ lot }) => lot.repris?.id === id);
        if (deja) {
          // Rendre le premier résultat ferait annoncer un horaire que l'agenda n'a pas.
          if (deja.lot.repris!.saisie !== JSON.stringify(saisie))
            throw new GesteImpossible(
              'Ce rendez-vous est déjà converti, sans vos derniers changements. Fermez cette fenêtre et modifiez-le dans l’agenda.',
            );
          return resultat(deja.id, deja.lot);
        }
        const { e: avant, agenda: source, fiche, moi } = await regarde(instance, id, version);
        // Les invités s'écrivent à part, avec leurs réponses.
        const { invites: choisis, ...champs } = saisie;
        const { vers, dates, invites, organisateur } = await dans(instance, async (tx) => {
          const voulus = choisis ?? avant.invites;
          const reponses = new Map(avant.invites.map((i) => [i.adresse, i.reponse]));
          return {
            vers: await aConvertir(tx, avant, source, moi, new Date()),
            dates: await tx
              .select()
              .from(agendaEvenements)
              .where(
                and(
                  eq(agendaEvenements.agendaId, source.id),
                  eq(agendaEvenements.uid, avant.uid),
                  isNull(agendaEvenements.supprimeLe),
                ),
              ),
            invites: nommer(voulus, await connus(tx, voulus)).map((i) => ({
              ...i,
              reponse: reponses.get(i.adresse) ?? ('attente' as const),
            })),
            organisateur: await organisateurDe(tx),
          };
        });
        if (!vers) throw new GesteImpossible('Ce rendez-vous ne se convertit pas.');
        const { uid, principal } = vers;
        const description = sansInvitesGoogle(
          champs.description === undefined ? avant.description : champs.description,
        );
        const sansMeet = champs.lienVisio !== undefined && estMeet(avant.lienVisio);
        // Une série décalée : ses dates changent de clé, d'un écart qui varie d'une heure entre été et hiver.
        const ecart =
          champs.debut && avant.occurrence
            ? Date.parse(champs.debut) - Date.parse(avant.occurrence)
            : 0;
        const memeDate = (ancienne: string, nouvelle: string) =>
          ecart === 0
            ? ancienne === nouvelle
            : Math.abs(Date.parse(ancienne) + ecart - Date.parse(nouvelle)) <= HEURE;
        let fait: Fait | null = null;
        return ecrire(
          instance,
          principal,
          async (e) => {
            if (!e.adopter) throw new GesteImpossible('Ce rendez-vous ne se convertit pas.');
            fait = await e.adopter(
              principal.cle,
              { ...avant, moi },
              {
                uid,
                organisateur,
                invites,
                saisie: {
                  ...champs,
                  description: sansMeet ? sansBlocMeet(description) : description,
                  ...(sansMeet && estMeet(champs.lieu ?? avant.lieu) ? { lieu: null } : {}),
                },
              },
            );
            return fait.lecture;
          },
          async (tx) => {
            const reste = await retrouver(tx, principal, uid, {
              occurrence: avant.occurrence,
              debut: saisie.debut ? new Date(saisie.debut) : avant.debut,
            });
            if (reste?.idOs)
              await tx
                .update(rendezVous)
                .set({
                  participants: reste.invites.map((i) => i.adresse),
                  lienVisio: reste.lienVisio,
                })
                .where(
                  and(
                    eq(rendezVous.instanceId, currentInstance),
                    eq(rendezVous.eventId, reste.idOs),
                  ),
                );
            await noter(tx, 'Rendez-vous de Google converti dans l’OS', reste?.id ?? null);
            // Une question restée sans réponse sur l'ancien n'a plus d'objet.
            const enAttente = ouvertes(instance).filter(
              ({ lot }) => lot.agenda?.id === source.id && lot.fait?.uid === avant.uid,
            );
            for (const { lot } of enAttente) lot.clos = true;
            const precedent = enAttente.at(-1);
            const annonce = reste && (await annoncer(tx, null, reste, reste.occurrence !== ''));
            return rendre(instance, {
              agenda: principal,
              repris: { source, id, saisie: JSON.stringify(saisie) },
              fait,
              occurrence: '',
              fiche,
              gens: null,
              reste,
              titre: reste?.titre ?? avant.titre,
              dansLOs: false,
              // Ses invités en connaissent déjà l'horaire.
              annonce: annonce && { ...annonce, connu: precedent?.lot.annonce!.connu ?? avant },
              envoi: { aRepondre: true },
              avant: precedent?.id,
            });
          },
          {
            source,
            // Ses dates gardent leur identifiant, et avec lui leurs comptes rendus.
            dates: {
              uid,
              avant: (occurrence) => dates.find((d) => memeDate(d.occurrence, occurrence)),
            },
            gens: { uid, garder: null },
          },
        );
      });
    },

    // Rien ne change dans l'agenda : seule l'invitation, avec toute sa série, repart.
    async renvoyer(
      instance: Instance,
      id: string,
      { version }: { version: string },
    ): Promise<Resultat> {
      const { e, agenda, moi } = await regarde(instance, id, version);
      let fait: Fait | null = null;
      return ecrire(
        instance,
        agenda,
        async (ecrivain) => {
          fait = await ecrivain.relire(agenda.cle, { ...e, moi });
          return fait.lecture;
        },
        async (tx) => {
          const annonce = await annoncer(tx, null, e, e.occurrence !== '');
          if (!annonce) throw new GesteImpossible('Il n’y a personne à inviter à ce rendez-vous.');
          const precedent = questionSur(instance, agenda, e.uid, '');
          if (precedent) precedent.lot.clos = true;
          return rendre(instance, {
            agenda,
            fait,
            occurrence: '',
            fiche: null,
            gens: null,
            reste: e,
            titre: e.titre,
            dansLOs: false,
            annonce: { ...annonce, connu: precedent?.lot.annonce!.connu ?? e },
            envoi: { uid: (await chezGoogle(tx, e, agenda))?.uid, aRepondre: true },
            avant: precedent?.id,
          });
        },
      );
    },

    // L'agenda d'abord ; la réponse part ensuite à l'organisateur, par la file de l'OS.
    repondre(instance: Instance, messageId: string, reponse: MaReponse): Promise<Repondu> {
      return lUneApresLAutre(`${instance.id} ${messageId}`, async () => {
        const lire = () => dans(instance, (tx) => aRepondre(tx, messageId));
        const { ligne } = await lire();
        const precedent = lots
          .lister(instance.id)
          .findLast(({ lot }) => lot.repondu?.invitationId === ligne.id);
        if (precedent?.lot.mail) {
          const mail = await dans(instance, (tx) => lireRedaction(tx, precedent.lot.mail!));
          if (mail && precedent.lot.repondu!.reponse === reponse)
            return {
              id: precedent.lot.reste?.id ?? null,
              jeton: precedent.id,
              dansLOs: precedent.lot.dansLOs,
              mail,
            };
          // Un autre avis avant que le premier ne parte : l'organisateur n'en reçoit qu'un.
          if (mail?.etat === 'a_envoyer')
            await this.annuler(instance, precedent.id).catch(() => undefined);
        }
        // Relue : l'avis d'avant vient peut-être d'être retiré.
        return poserReponse(instance, await lire(), reponse);
      });
    },

    async annuler(instance: Instance, jeton: string): Promise<void> {
      const garde = lots.voir(instance.id, jeton);
      if (!garde) throw new GesteImpossible(TROP_TARD);
      await aSonTour(garde, async () => {
        const geste = lots.voir(instance.id, jeton);
        if (!geste) throw new GesteImpossible(TROP_TARD);
        const { agenda, fait, mail } = geste;
        if (mail)
          await dans(instance, async (tx) => {
            await retirerMail(
              tx,
              mail,
              geste.repondu
                ? 'Votre réponse est déjà partie. Choisissez-en une autre pour prévenir l’organisateur.'
                : 'Le mail est déjà parti : ce changement ne s’annule plus. Déplacez à nouveau le rendez-vous si besoin.',
            );
            if (geste.repondu)
              await noterReponse(tx, geste.repondu.invitationId, geste.repondu.avant);
            delete geste.mail;
          });
        const remettre = async (tx: Tx) => {
          await remettreFiche(tx, geste);
          await noter(tx, 'Changement annulé dans l’agenda', null);
        };
        try {
          if (agenda && fait)
            await ecrire(instance, agenda, () => fait.defaire(), remettre, {
              gens: geste.gens ? { uid: fait.uid, garder: geste.gens } : undefined,
              source: geste.repris?.source,
            });
          else await dans(instance, remettre);
        } catch (erreur) {
          if (!mail) throw erreur;
          // Le mail attendait encore : il est retiré, et la question revient.
          const raison =
            erreur instanceof ModifieAilleurs || erreur instanceof GesteImpossible
              ? erreur.message
              : raisonDe(erreur);
          throw new GesteImpossible(
            `${raison} Le changement reste en place, et le mail ${geste.repondu ? 'à l’organisateur' : 'à vos invités'} n’est pas parti.`,
          );
        }
        lots.prendre(instance.id, jeton);
        // Les invités ne savent toujours rien du geste d'avant.
        const precedent = geste.avant ? lots.voir(instance.id, geste.avant) : null;
        if (precedent) precedent.clos = false;
      });
    },

    questions: (instance: Instance): Question[] =>
      ouvertes(instance).map(({ id: jeton, lot }) => {
        const { a, changement } = lot.annonce!;
        const h = (changement.apres ?? changement.avant)!;
        const date = (d: Date) => (h.journee ? jourDe(d, PARIS) : d.toISOString());
        return {
          jeton,
          id: lot.reste?.id ?? null,
          qui: a.map((p) => p.nom ?? p.adresse),
          titre: lot.titre,
          debut: date(h.debut),
          fin: date(h.fin),
          journee: h.journee,
          supprime: !changement.apres,
          dansLOs: lot.dansLOs,
        };
      }),

    async sansPrevenir(instance: Instance, jeton: string): Promise<void> {
      const garde = lots.voir(instance.id, jeton);
      if (!garde) return;
      await aSonTour(garde, async () => {
        const geste = lots.voir(instance.id, jeton);
        if (!geste) return;
        const { mail } = geste;
        // Sa réponse s'est perdue : l'écran ne sait pas que ce mail attend de partir.
        if (mail) await dans(instance, (tx) => retirerMail(tx, mail, `${DEJA_PARTI} Voyez Mails.`));
        delete geste.mail;
        geste.clos = true;
      });
    },

    // Le mail part par la file de l'OS, dix secondes plus tard, avec l'invitation jointe.
    async prevenir(
      instance: Instance,
      jeton: string,
      duPilote?: MailDuPilote,
    ): Promise<RedactionVue> {
      const garde = lots.voir(instance.id, jeton);
      if (!garde) throw new GesteImpossible(TROP_TARD);
      return aSonTour(garde, async () => {
        const geste = lots.voir(instance.id, jeton);
        const { annonce, fait, reste } = geste ?? {};
        if (!geste || !annonce || !fait) throw new GesteImpossible(TROP_TARD);
        const mail = await dans(instance, async (tx) => {
          const deja = geste.mail ? await lireRedaction(tx, geste.mail) : null;
          if (deja) return deja;
          if (geste.mail) throw new GesteImpossible(`${DEJA_PARTI} Voyez Mails.`);
          if (reste && !(await encoreLa(tx, reste))) {
            geste.clos = true;
            throw new GesteImpossible(
              'Ce rendez-vous a encore changé depuis : aucun mail n’est parti. Prévenez vos invités vous-même si besoin.',
            );
          }
          const pret = await preparer(tx, annonce, fait, geste.envoi, duPilote);
          if (reste && duPilote && demandeAccord(duPilote.texte))
            await noterAccord(tx, reste, geste);
          return pret;
        });
        geste.mail = mail.id;
        return mail;
      });
    },
  };

  // Le volet de la visio saura que l'accord pour enregistrer a été demandé par écrit.
  async function noterAccord(tx: Tx, e: LigneEvenement, geste: Geste) {
    const eventId = e.idOs ?? e.eventId;
    const { titre, debut, fin, lieu } = e;
    const connue = await ficheDe(tx, eventId);
    if (connue)
      await tx.update(rendezVous).set({ accordDemande: true }).where(eq(rendezVous.id, connue.id));
    else {
      await tx.insert(rendezVous).values({
        ...{ instanceId: currentInstance, eventId, titre, debut, fin, lieu },
        participants: e.invites.map((i) => i.adresse),
        accordDemande: true,
      });
      // Née ici, elle part avec le rendez-vous si Marc annule.
      geste.fiche ??= { creee: eventId };
    }
  }

  async function aRepondre(tx: Tx, messageId: string): Promise<InvitationLue> {
    const lue = await invitationDe(tx, messageId, new Date());
    if (!lue) throw new GesteImpossible('Ce mail ne contient plus d’invitation.');
    const fermee =
      FERMEES[lue.etat] ??
      (lue.methode === 'CANCEL' ? 'Ce rendez-vous est annulé : il n’y a rien à répondre.' : null);
    if (fermee) throw new GesteImpossible(fermee);
    return lue;
  }

  async function noterReponse(tx: Tx, invitationId: string, maReponse: MaReponse | null) {
    const i = agendaInvitations;
    await tx
      .update(i)
      .set({ maReponse })
      .where(and(eq(i.instanceId, currentInstance), eq(i.id, invitationId)));
  }

  async function poserReponse(
    instance: Instance,
    lue: InvitationLue,
    reponse: MaReponse,
  ): Promise<Repondu> {
    const { ligne, ics, moi, dansLAgenda, evenement } = lue;
    const [agenda, dansLOs] = await dans(instance, async (tx) => {
      if (dansLAgenda) return [dansLAgenda.agenda, false] as const;
      // Un refus n'a rien à mettre dans l'agenda.
      if (reponse === 'non') return [null, false] as const;
      const principal = await agendaPrincipal(tx);
      return principal ? ([principal, false] as const) : ([await agendaDansLOs(tx), true] as const);
    });
    let fait: Fait | null = null;
    const suite = async (tx: Tx): Promise<Repondu> => {
      const reste =
        agenda && fait
          ? await retrouver(tx, agenda, fait.uid, {
              occurrence: lue.attendu.occurrence,
              debut: lue.attendu.debut,
            })
          : null;
      const mail = await repondreParMail(tx, lue, reponse);
      await noterReponse(tx, ligne.id, reponse);
      await noter(tx, 'Réponse à une invitation', reste?.id ?? null);
      const geste: Geste = {
        agenda,
        fait,
        occurrence: evenement.occurrence,
        fiche: null,
        gens: null,
        reste,
        titre: evenement.titre,
        dansLOs,
        annonce: null,
        mail: mail.id,
        repondu: { invitationId: ligne.id, reponse, avant: lue.maReponse },
      };
      return {
        id: reste?.id ?? null,
        jeton: lots.garder(instance.id, geste),
        dansLOs,
        mail,
      };
    };
    if (!agenda) return dans(instance, suite);
    const cle = dansLAgenda?.ligne.cle ?? null;
    try {
      return await ecrire(
        instance,
        agenda,
        async (e) => {
          fait = await e.repondre(agenda.cle, { ics, cle, id: randomUUID(), moi, reponse });
          return fait.lecture;
        },
        suite,
      );
    } catch (erreur) {
      const pose = fait as Fait | null;
      // Le mail n'a pas pu être préparé : l'agenda ne dit pas « oui » à la place de Marc.
      if (pose)
        await ecrire(
          instance,
          agenda,
          () => pose.defaire(),
          () => Promise.resolve(),
        ).catch(() => undefined);
      throw erreur;
    }
  }

  async function repondreParMail(tx: Tx, lue: InvitationLue, reponse: MaReponse) {
    const { organisateur, evenement, ics, moi, serie } = lue;
    const mail = await ouvrirMail(tx, lue.ligne.messageId ?? undefined);
    if (!mail)
      throw new GesteImpossible('Aucune boîte mail n’est branchée. Voyez Paramètres > Connexions.');
    const qui = organisateur
      ? (await connus(tx, [organisateur])).get(organisateur.adresse)
      : undefined;
    const bonjour = salutation(qui?.nom ?? organisateur?.nom, qui?.prenom);
    await modifierRedaction(tx, mail.id, {
      a: organisateur ? nommer([organisateur], new Map()) : mail.a,
      cc: [],
      ...mailDeReponse(reponse, { ...evenement, serie }, bonjour),
    });
    await ajouterPiece(tx, mail.id, {
      nom: 'reponse.ics',
      type: 'text/calendar; charset=utf-8; method=REPLY',
      contenu: Buffer.from(reponseIcs(ics, moi, reponse, new Date())),
    });
    return envoyer(tx, mail.id);
  }

  async function envoyer(tx: Tx, id: string): Promise<RedactionVue> {
    const parti = await demanderEnvoi(tx, id, { malgre: true });
    if (!parti || typeof parti === 'string' || 'aConfirmer' in parti)
      throw new GesteImpossible('Le mail n’a pas pu être préparé.');
    if ('refus' in parti) throw new GesteImpossible(parti.refus);
    return parti;
  }

  async function encoreLa(tx: Tx, reste: LigneEvenement): Promise<boolean> {
    const [e] = await tx
      .select()
      .from(agendaEvenements)
      .where(
        and(
          eq(agendaEvenements.instanceId, currentInstance),
          eq(agendaEvenements.id, reste.id),
          isNull(agendaEvenements.supprimeLe),
        ),
      );
    return !!e && !horaireChange(e, reste);
  }

  // Un mail d'origine disparu depuis n'empêche pas d'inviter : l'invitation part à part.
  async function ouvrirMail(tx: Tx, messageId?: string) {
    const reponse =
      messageId && (await creerRedaction(tx, { mode: 'repondre', messageId, aPart: true }));
    return reponse || creerRedaction(tx, { mode: 'nouveau' });
  }

  async function preparer(
    tx: Tx,
    { a, tous, changement }: Annonce,
    fait: Fait,
    envoi: Envoi | undefined,
    duPilote?: MailDuPilote,
  ) {
    const [moi, mail] = [await organisateurDe(tx), await ouvrirMail(tx, duPilote?.enReponseA)];
    if (!moi || !mail)
      throw new GesteImpossible('Aucune boîte mail n’est branchée. Voyez Paramètres > Connexions.');
    if (duPilote?.signatureId && !(await signatureExiste(tx, duPilote.signatureId)))
      throw new GesteImpossible('Cette signature n’existe plus.');
    const qui = a.length === 1 ? (await connus(tx, a)).get(a[0]!.adresse) : undefined;
    const bonjour = a.length === 1 ? salutation(qui?.nom ?? a[0]!.nom, qui?.prenom) : 'Bonjour,';
    await modifierRedaction(tx, mail.id, {
      a,
      cc: [],
      ...(duPilote
        ? {
            objet: duPilote.objet,
            corps: corpsDuPilote(duPilote.texte, changement),
            signature: duPilote.signatureId,
          }
        : mailDe(changement, bonjour)),
    });
    const methode = changement.apres ? 'REQUEST' : 'CANCEL';
    await ajouterPiece(tx, mail.id, {
      nom: 'invitation.ics',
      type: `text/calendar; charset=utf-8; method=${methode}`,
      contenu: Buffer.from(fait.invitation(methode, moi, tous, envoi)),
    });
    return envoyer(tx, mail.id);
  }
}
