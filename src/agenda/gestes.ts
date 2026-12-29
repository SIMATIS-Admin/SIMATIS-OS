import { createHash, randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { connexions } from '../connexions/schema.js';
import { ajouterLien, verifierCible, type CibleRdv } from '../conversion/liens-rdv.js';
import { contactsParEmails } from '../crm/emails.js';
import { contacts, opportunites, rendezVous } from '../crm/schema.js';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { logEvent } from '../journal/service.js';
import { salutation } from '../mail/gabarit.js';
import { boiteDe } from '../messages/boite.js';
import { nomExpediteur } from '../messages/expediteur.js';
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
import { mailBoites } from '../messages/schema.js';
import { canWriteReal } from '../propositions/service.js';
import { agendaAJour, connexionAgenda, ouvrirSelon, type AccesAgenda } from './acces.js';
import { periodeDe, ranger, suivreRdvOs } from './copie.js';
import { ecrivainIcs, type Depot } from './ecriture.js';
import { pendantEcriture } from './ecritures.js';
import { mailDe, type Changement, type Horaire } from './prevenir.js';
import {
  agendaEvenements,
  agendaObjets,
  agendas,
  type Agenda,
  type LigneEvenement,
} from './schema.js';
import {
  GesteImpossible,
  ModifieAilleurs,
  type AgendaOuvert,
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
// De quoi annuler et prévenir.
type Geste = {
  agenda: Agenda | null;
  fait: Fait | null;
  // La fiche du rendez-vous avant le geste ; « creee » : elle est née avec lui.
  fiche: Fiche | 'creee' | null;
  annonce: { changement: Changement; a: Personne[]; tous: Personne[] } | null;
  mail?: string;
  enCours?: boolean;
};
export type GestesDeps = AccesAgenda & {
  db: Executor;
  realWrites: boolean;
  lots?: Lots<Geste>;
};
export type Gestes = ReturnType<typeof creerGestes>;

const TROP_TARD = 'Il est trop tard pour annuler ce changement ici.';
const COUPEES =
  'Les écritures réelles sont coupées dans les paramètres de cet espace : cet agenda ne se modifie pas depuis l’OS.';
const DANS_L_OS = 'dans-l-os';

type Visible = Pick<LigneEvenement, 'titre' | 'debut' | 'fin' | 'journee' | 'lieu' | 'description'>;
// Ce que Marc a sous les yeux. Une réponse d'invité, elle, ne gêne pas un geste.
export const empreinte = (e: Visible): string =>
  createHash('sha256')
    .update(
      JSON.stringify([e.titre, e.debut, e.fin, e.journee, e.lieu ?? null, e.description ?? null]),
    )
    .digest('base64url')
    .slice(0, 16);

// Un rendez-vous de l'OS que l'agenda n'a pas encore, au format d'un événement.
export const visibleDe = (r: Fiche): Visible & Horaire => ({
  titre: r.titre,
  debut: r.debut ?? r.createdAt,
  fin: r.fin ?? r.debut ?? r.createdAt,
  journee: false,
  lieu: r.lieu,
  description: null,
  lienVisio: r.lienVisio,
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

async function agendaPrincipal(tx: Tx): Promise<Agenda | undefined> {
  const c = await connexionAgenda(tx);
  if (!c) return undefined;
  const miens = await tx
    .select()
    .from(agendas)
    .where(
      and(
        eq(agendas.instanceId, currentInstance),
        eq(agendas.fournisseur, c.fournisseur === 'infomaniak-agenda' ? 'infomaniak' : 'google'),
        eq(agendas.sorte, 'moi'),
        eq(agendas.droits, 'modification'),
        isNull(agendas.supprimeLe),
      ),
    )
    .orderBy(asc(agendas.nom));
  return miens.find((a) => a.principal) ?? miens[0];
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

async function mesAdresses(tx: Tx): Promise<string[]> {
  const boites = await tx
    .select({ adresse: mailBoites.adresse, alias: mailBoites.alias })
    .from(mailBoites)
    .where(eq(mailBoites.instanceId, currentInstance));
  const [c] = await tx
    .select({ reglages: connexions.reglages })
    .from(connexions)
    .where(and(eq(connexions.instanceId, currentInstance), eq(connexions.kind, 'agenda')));
  const duCompte = c?.reglages.adresses;
  return [
    ...boites.flatMap((b) => [b.adresse, ...b.alias]),
    ...(Array.isArray(duCompte) ? (duCompte as string[]) : []),
  ].map((a) => a.toLowerCase());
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

// Les fichiers d'un agenda de l'OS sont ceux de la copie : elle les écrit en rangeant le geste.
function depotDansLOs(db: Executor, instance: Instance, agenda: Agenda): Depot {
  const lire: Depot['lire'] = (cle) =>
    withInstance(db, instance.id, async (tx) => {
      const [o] = await tx
        .select({ cle: agendaObjets.cle, version: agendaObjets.version, ics: agendaObjets.ics })
        .from(agendaObjets)
        .where(and(eq(agendaObjets.agendaId, agenda.id), eq(agendaObjets.cle, cle)));
      return o ?? null;
    });
  const verifier = async (cle: string, version: string | null) => {
    if (((await lire(cle))?.version ?? null) !== version) throw new ModifieAilleurs();
  };
  return {
    lire,
    async poser(cle, ics, version) {
      await verifier(cle, version);
      return { cle, ics, version: randomUUID() };
    },
    retirer: verifier,
  };
}

const horaireChange = (a: Horaire, b: Horaire) =>
  a.debut.getTime() !== b.debut.getTime() ||
  a.fin.getTime() !== b.fin.getTime() ||
  a.journee !== b.journee;

export function creerGestes({ db, realWrites, lots = creerLots<Geste>(), ...acces }: GestesDeps) {
  const dans = <T>(i: Instance, fn: (tx: Tx) => Promise<T>) => withInstance(db, i.id, fn);

  async function ouvrir(
    instance: Instance,
    agenda: Agenda,
  ): Promise<EcrivainAgenda & Partial<Pick<AgendaOuvert, 'lire'>>> {
    if (agenda.droits !== 'modification')
      throw new GesteImpossible('Cet agenda ne se modifie pas : il est en lecture seule.');
    if (agenda.fournisseur === 'os') return ecrivainIcs(depotDansLOs(db, instance, agenda));
    if (!canWriteReal(instance, realWrites)) throw new GesteImpossible(COUPEES);
    const c = await dans(instance, connexionAgenda);
    if (!c) throw new GesteImpossible('Aucun agenda n’est branché. Voyez Paramètres > Connexions.');
    return (acces.ouvrir ?? ouvrirSelon(acces))(instance, c);
  }

  // Chez le fournisseur d'abord, puis dans la copie. S'il refuse, rien ne change dans l'OS.
  async function ecrire<T>(
    instance: Instance,
    agenda: Agenda,
    chezLui: (e: EcrivainAgenda) => Promise<LectureAgenda | 'relire'>,
    ensuite: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    const ouvert = await ouvrir(instance, agenda);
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
          if (lue) await ranger(tx, agenda, lue, { moi, maintenant, reprise: () => undefined });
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
    avant: (Horaire & { invites: Personne[]; organisateur?: string | null }) | null,
    apres: LigneEvenement | null,
    serie: boolean,
  ): Promise<Geste['annonce']> {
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
    };
  }

  const rendre = (instance: Instance, geste: Geste, id: string | null, dansLOs = false) => ({
    id,
    jeton: lots.garder(instance.id, geste),
    prevenir: geste.annonce?.a.map((p) => p.nom ?? p.adresse) ?? null,
    dansLOs,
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
      const boite = await boiteDe(tx);
      return {
        agenda: dansLOs ? await agendaDansLOs(tx) : voulu,
        dansLOs,
        client,
        invites: nommer(saisie.invites, qui),
        organisateur: boite && {
          adresse: boite.adresse,
          nom: await nomExpediteur(tx, boite.adresse),
        },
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
          const [fiche] = await tx
            .insert(rendezVous)
            .values({
              instanceId: currentInstance,
              eventId: idOs,
              titre: ligne.titre,
              debut: ligne.debut,
              fin: ligne.fin,
              lieu: ligne.lieu,
              lienVisio: ligne.lienVisio,
              participants: invites.map((i) => i.adresse),
              statut: 'rdv',
            })
            .onConflictDoNothing()
            .returning({ id: rendezVous.id });
          if (fiche) for (const [cle, cible] of client) await ajouterLien(tx, fiche.id, cle, cible);
        }
        await noter(tx, 'Rendez-vous créé dans l’OS', ligne?.id ?? null);
        const avant = ancienne && {
          ...visibleDe(ancienne),
          invites: ancienne.participants.map((adresse) => ({ adresse, nom: null })),
        };
        const annonce = ligne && (await annoncer(tx, avant, ligne, false));
        const fiche = ancienne ?? (idOs ? 'creee' : null);
        return rendre(instance, { agenda, fait, fiche, annonce }, ligne?.id ?? null, p.dansLOs);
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
      return l && { ...l, fiche: await ficheDe(tx, l.e.idOs) };
    });
    if (!vu || empreinte(vu.e) !== version) throw new ModifieAilleurs();
    return vu;
  }
  // Un rendez-vous de l'OS qui n'est dans aucun agenda.
  async function regardeFiche(instance: Instance, eventId: string, version: string) {
    const fiche = await dans(instance, async (tx) => {
      const copies = await tx.$count(
        agendaEvenements,
        and(
          eq(agendaEvenements.instanceId, currentInstance),
          eq(agendaEvenements.idOs, eventId),
          isNull(agendaEvenements.supprimeLe),
        ),
      );
      return copies > 0 ? null : ficheDe(tx, eventId);
    });
    if (!fiche || empreinte(visibleDe(fiche)) !== version) throw new ModifieAilleurs();
    return fiche;
  }
  const porteeDe = (e: LigneEvenement, portee: Vu['portee']) =>
    portee === 'tout' || !e.occurrence ? ('tout' as const) : { occurrence: e.occurrence };

  async function remettreFiche(tx: Tx, geste: Geste, eventId: string | null) {
    if (geste.fiche === 'creee') {
      if (eventId)
        await tx
          .delete(rendezVous)
          .where(
            and(
              eq(rendezVous.instanceId, currentInstance),
              eq(rendezVous.eventId, eventId),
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
        const fiche = await regardeFiche(instance, id, version);
        const { debut, fin, titre, lieu, lienVisio } = visibleDe(fiche);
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
              invites: fiche.participants.map((adresse) => ({ adresse, nom: null })),
              rappelMin: null,
              occupe: true,
              ...saisie,
            },
          },
          fiche,
        );
      }
      const { e: avant, agenda, fiche } = await regarde(instance, id, version);
      let fait: Fait | null = null;
      return ecrire(
        instance,
        agenda,
        async (e) => {
          fait = await e.modifier(agenda.cle, avant, porteeDe(avant, portee), saisie);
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
          const serie = portee === 'tout' && avant.occurrence !== '';
          const annonce = apres && (await annoncer(tx, avant, apres, serie));
          return rendre(instance, { agenda, fait, fiche, annonce }, apres?.id ?? null);
        },
      );
    },

    async supprimer(instance: Instance, id: string, { version, portee }: Vu): Promise<Resultat> {
      if (id.startsWith('os:')) {
        const fiche = await regardeFiche(instance, id, version);
        return dans(instance, async (tx) => {
          await tx
            .update(rendezVous)
            .set({ statut: 'ignore', tri: 'manuel' })
            .where(and(eq(rendezVous.instanceId, currentInstance), eq(rendezVous.id, fiche.id)));
          await noter(tx, 'Rendez-vous supprimé dans l’OS', id);
          return rendre(instance, { agenda: null, fait: null, fiche, annonce: null }, null);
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
          const serie = portee === 'tout' && avant.occurrence !== '';
          const annonce = await annoncer(tx, avant, null, serie);
          return rendre(instance, { agenda, fait, fiche, annonce }, null);
        },
      );
    },

    async annuler(instance: Instance, jeton: string): Promise<void> {
      const geste = lots.voir(instance.id, jeton);
      if (!geste || geste.enCours) throw new GesteImpossible(TROP_TARD);
      geste.enCours = true;
      try {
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
        const idOs = geste.fiche === 'creee' ? `os:${fait!.uid}` : null;
        const remettre = async (tx: Tx) => {
          await remettreFiche(tx, geste, idOs);
          await noter(tx, 'Changement annulé dans l’agenda', null);
        };
        if (agenda && fait) await ecrire(instance, agenda, () => fait.defaire(), remettre);
        else await dans(instance, remettre);
        lots.prendre(instance.id, jeton);
      } finally {
        geste.enCours = false;
      }
    },

    // Le mail part par la file de l'OS, dix secondes plus tard, avec l'invitation jointe.
    async prevenir(instance: Instance, jeton: string): Promise<RedactionVue> {
      const geste = lots.voir(instance.id, jeton);
      const { annonce, fait } = geste ?? {};
      if (!geste || !annonce || !fait) throw new GesteImpossible(TROP_TARD);
      return dans(instance, async (tx) => {
        const deja = geste.mail ? await lireRedaction(tx, geste.mail) : null;
        if (deja) return deja;
        const [boite, mail] = [await boiteDe(tx), await creerRedaction(tx, { mode: 'nouveau' })];
        if (!boite || !mail)
          throw new GesteImpossible(
            'Aucune boîte mail n’est branchée. Voyez Paramètres > Connexions.',
          );
        const { a, tous, changement } = annonce;
        const qui = a.length === 1 ? (await connus(tx, a)).get(a[0]!.adresse) : undefined;
        const bonjour =
          a.length === 1 ? salutation(qui?.nom ?? a[0]!.nom, qui?.prenom) : 'Bonjour,';
        await modifierRedaction(tx, mail.id, { a, ...mailDe(changement, bonjour) });
        const methode = changement.apres ? 'REQUEST' : 'CANCEL';
        const moi = { adresse: boite.adresse, nom: await nomExpediteur(tx, boite.adresse) };
        await ajouterPiece(tx, mail.id, {
          nom: 'invitation.ics',
          type: `text/calendar; charset=utf-8; method=${methode}`,
          contenu: Buffer.from(fait.invitation(methode, moi, tous)),
        });
        const parti = await demanderEnvoi(tx, mail.id, { malgre: true });
        if (!parti || typeof parti === 'string' || 'aConfirmer' in parti)
          throw new GesteImpossible('Le mail n’a pas pu être préparé.');
        if ('refus' in parti) throw new GesteImpossible(parti.refus);
        geste.mail = mail.id;
        return parti;
      });
    },
  };
}
