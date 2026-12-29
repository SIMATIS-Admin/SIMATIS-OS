import { createHash, randomUUID } from 'node:crypto';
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
import { agendaAJour } from './acces.js';
import { DANS_L_OS } from './choix.js';
import { periodeDe, ranger, suivreRdvOs, type Contexte, type Gens } from './copie.js';
import { pendantEcriture } from './ecritures.js';
import {
  agendaPrincipal,
  mesAdresses,
  organisateurDe,
  ouvrirEcrivain,
  type EcrireDeps,
} from './ecrivain.js';
import { PARIS } from './fuseau.js';
import { raisonDe } from './panne.js';
import { corpsDuPilote, mailDe, type Changement, type Horaire } from './prevenir.js';
import { agendaEvenements, agendas, type Agenda, type LigneEvenement } from './schema.js';
import {
  GesteImpossible,
  ModifieAilleurs,
  type EcrivainAgenda,
  type Fait,
  type LectureAgenda,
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
// De quoi annuler et prévenir.
type Geste = {
  agenda: Agenda | null;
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
  // Marc a répondu, ou un geste suivant a repris la question.
  clos?: boolean;
  // Le geste dont celui-ci a repris la question.
  avant?: string | undefined;
  mail?: string;
};
// Le mail que Marc a relu dans le formulaire ; `enReponseA` : le mail reçu auquel il répond.
export type MailDuPilote = {
  objet: string;
  texte: string;
  signatureId: string | null;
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

type Visible = Pick<
  LigneEvenement,
  'titre' | 'debut' | 'fin' | 'journee' | 'lieu' | 'description' | 'lienVisio' | 'rappelMin'
> & { invites: Personne[] };
// Ce que Marc a sous les yeux. Une réponse d'invité, elle, ne gêne pas un geste.
export const empreinte = (e: Visible): string =>
  createHash('sha256')
    .update(
      JSON.stringify([
        e.titre,
        e.debut,
        e.fin,
        e.journee,
        e.lieu ?? null,
        e.description ?? null,
        e.lienVisio ?? null,
        e.rappelMin ?? null,
        e.invites.map((i) => i.adresse).sort(),
      ]),
    )
    .digest('base64url')
    .slice(0, 16);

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
async function liensDuClient(tx: Tx, choisis: Liens, contactIds: string[]) {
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

// Les actions sur un même geste attendent leur tour : deux clics à la fois ne font qu'un mail.
const files = new WeakMap<Geste, Promise<unknown>>();
function aSonTour<T>(geste: Geste, action: () => Promise<T>): Promise<T> {
  const suite = (files.get(geste) ?? Promise.resolve()).then(action, action);
  files.set(geste, suite);
  return suite;
}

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
    chezLui: (e: EcrivainAgenda) => Promise<LectureAgenda | 'relire'>,
    ensuite: (tx: Tx) => Promise<T>,
    gens?: Contexte['gens'],
  ): Promise<T> {
    const ouvert = await ouvrirEcrivain({ db, realWrites, ...acces }, instance, agenda);
    try {
      return await pendantEcriture(agenda.id, async () => {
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
          const moi = await mesAdresses(tx);
          if (lue)
            await ranger(tx, agenda, lue, { moi, maintenant, reprise: () => undefined, gens });
          await suivreRdvOs(tx, maintenant);
          return ensuite(tx);
        });
      });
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

  const rendre = (instance: Instance, geste: Geste): Resultat => ({
    id: geste.reste?.id ?? null,
    jeton: lots.garder(instance.id, geste),
    prevenir: geste.annonce?.a.map((p) => p.nom ?? p.adresse) ?? null,
    dansLOs: geste.dansLOs,
  });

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
          ligne && (await annoncer(tx, ancienne && visibleDe(ancienne), ligne, false));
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
            avant: precedent?.id,
          });
        },
        saisie.invites && { uid: avant.uid, garder: null },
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
            avant: precedent?.id,
          });
        },
      );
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
            if ((await annulerEnvoi(tx, mail)) === 'partie')
              throw new GesteImpossible(
                'Le mail est déjà parti : ce changement ne s’annule plus. Déplacez à nouveau le rendez-vous si besoin.',
              );
            await supprimerRedaction(tx, mail);
            delete geste.mail;
          });
        const remettre = async (tx: Tx) => {
          await remettreFiche(tx, geste);
          await noter(tx, 'Changement annulé dans l’agenda', null);
        };
        try {
          if (agenda && fait)
            await ecrire(
              instance,
              agenda,
              () => fait.defaire(),
              remettre,
              geste.gens ? { uid: fait.uid, garder: geste.gens } : undefined,
            );
          else await dans(instance, remettre);
        } catch (erreur) {
          if (!mail) throw erreur;
          // Le mail attendait encore : il est retiré, et la question revient.
          const raison =
            erreur instanceof ModifieAilleurs || erreur instanceof GesteImpossible
              ? erreur.message
              : raisonDe(erreur);
          throw new GesteImpossible(
            `${raison} Le changement reste en place, et le mail à vos invités n’est pas parti.`,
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

    sansPrevenir(instance: Instance, jeton: string): void {
      const geste = lots.voir(instance.id, jeton);
      if (geste) geste.clos = true;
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
          if (reste && !(await encoreLa(tx, reste))) {
            geste.clos = true;
            throw new GesteImpossible(
              'Ce rendez-vous a encore changé depuis : aucun mail n’est parti. Prévenez vos invités vous-même si besoin.',
            );
          }
          return preparer(tx, annonce, fait, duPilote);
        });
        geste.mail = mail.id;
        return mail;
      });
    },
  };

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
            corps: corpsDuPilote(duPilote.texte, (changement.apres ?? changement.avant)!),
            signature: duPilote.signatureId,
          }
        : mailDe(changement, bonjour)),
    });
    const methode = changement.apres ? 'REQUEST' : 'CANCEL';
    await ajouterPiece(tx, mail.id, {
      nom: 'invitation.ics',
      type: `text/calendar; charset=utf-8; method=${methode}`,
      contenu: Buffer.from(fait.invitation(methode, moi, tous)),
    });
    const parti = await demanderEnvoi(tx, mail.id, { malgre: true });
    if (!parti || typeof parti === 'string' || 'aConfirmer' in parti)
      throw new GesteImpossible('Le mail n’a pas pu être préparé.');
    if ('refus' in parti) throw new GesteImpossible(parti.refus);
    return parti;
  }
}
