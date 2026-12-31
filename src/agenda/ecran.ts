import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  ne,
  notExists,
  or,
  sql,
} from 'drizzle-orm';
import { classerEvenement } from '../cockpit/agenda.js';
import { zoned } from '../connecteurs/google/creneaux.js';
import { statutsAgenda } from '../conversion/classement-rdv.js';
import { liensDe } from '../conversion/liens-rdv.js';
import type { StatutRdv } from '../conversion/rdv.js';
import { nonRelu } from '../crm/compte-rendu.js';
import { contactsParEmails } from '../crm/emails.js';
import { contacts, entreprises, rendezVous } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import type { Instance } from '../instances/schema.js';
import { mailLibelles } from '../messages/schema.js';
import { decaler, estCreneau, jourDe } from '../pilotage/realisees.js';
import { lireTitre } from '../visio/nomenclature.js';
import { mesAdresses } from './ecrivain.js';
import { avecReponses } from './invitations.js';
import { estAlsaceMoselle } from './choix.js';
import { feriesEntre } from './feries.js';
import { PARIS } from './fuseau.js';
import { empreinte } from './empreinte.js';
import { visibleDe } from './gestes.js';
import { repetitionDe } from './ical.js';
import { aConvertir } from './origine.js';
import { agendaEvenements, agendas, type Agenda, type LigneEvenement } from './schema.js';
import type { Invite, Repetition, Reponse } from './types.js';

type Ref = { id: string; nom: string };
export type EvenementVu = {
  // Celui de la copie, ou `os:…` pour un rendez-vous de l'OS qu'aucun agenda n'a encore.
  id: string;
  // Celui de sa fiche et de sa visio.
  rdvId: string;
  agendaId: string | null;
  // Les autres agendas affichés où figure le même rendez-vous.
  aussi: string[];
  titre: string;
  // `fond` : la couleur de son libellé dans les Mails.
  client: { nom: string; fond: string | null } | null;
  motif: string | null;
  // Instants ISO ; pour une journée entière, des dates, la fin étant exclue.
  debut: string;
  fin: string;
  journee: boolean;
  lieu: string | null;
  lienVisio: string | null;
  serie: boolean;
  // Du temps bloqué pour travailler, pas un rendez-vous avec quelqu'un.
  reserve: boolean;
  // Faux : l'agenda laisse Marc libre (un anniversaire, un rappel).
  occupe: boolean;
  // Pour les seuls agendas qui comptent.
  statut: StatutRdv | null;
  maReponse: Reponse | null;
  invites: { total: number; oui: number; non: number } | null;
  modifiable: boolean;
  // Faux : invité par quelqu'un d'autre.
  organise: boolean;
  // À rendre avec un geste, pour ne rien écraser que Marc n'aurait pas vu.
  version: string;
};
export type FicheEvenement = EvenementVu & {
  agenda: Pick<Agenda, 'id' | 'nom' | 'sorte' | 'fournisseur'> | null;
  // Son identifiant dans les Rendez-vous.
  description: string | null;
  organisateur: { adresse: string; nom: string | null } | null;
  participants: (Invite & { contact: Ref | null })[];
  repetition: Repetition | null;
  rappelMin: number | null;
  lien: string | null;
  liens: { contacts: Ref[]; entreprises: Ref[]; affaires: Ref[] };
  compteRendu: boolean;
  // Venu de l'ancien agenda Google : il peut passer dans l'agenda principal.
  aConvertir: boolean;
  // Rangé par Claude, encore lu par personne.
  aRelire?: true;
};

type Fiche = typeof rendezVous.$inferSelect;
type Ligne = {
  id: string;
  rdvId: string;
  // Pour les dates d'une série, que la même fiche relie au client.
  uid: string | null;
  agenda: Agenda | null;
  aussi: string[];
  e: Pick<
    LigneEvenement,
    | 'titre'
    | 'debut'
    | 'fin'
    | 'journee'
    | 'lieu'
    | 'lienVisio'
    | 'invites'
    | 'maReponse'
    | 'occurrence'
    | 'organisateur'
    | 'description'
    | 'occupe'
    | 'rappelMin'
    | 'regle'
    | 'lien'
  >;
  version: string;
};

const deLaCopie = (e: LigneEvenement, agenda: Agenda): Ligne => ({
  id: e.id,
  rdvId: e.idOs ?? e.eventId,
  uid: e.occurrence ? e.uid : null,
  agenda,
  aussi: [],
  e,
  version: empreinte(e),
});
const deLaFiche = (r: Fiche): Ligne => {
  const v = visibleDe(r);
  return {
    id: r.eventId,
    rdvId: r.eventId,
    uid: null,
    agenda: null,
    aussi: [],
    e: {
      ...v,
      invites: v.invites.map((i) => ({ ...i, reponse: 'attente' })),
      maReponse: null,
      occurrence: '',
      organisateur: null,
      occupe: true,
      regle: null,
      lien: null,
    },
    version: empreinte(v),
  };
};

export const horsAgenda = (tx: Tx) =>
  and(
    eq(rendezVous.instanceId, currentInstance),
    like(rendezVous.eventId, 'os:%'),
    ne(rendezVous.statut, 'ignore'),
    notExists(
      tx
        .select({ un: sql`1` })
        .from(agendaEvenements)
        .where(
          and(
            eq(agendaEvenements.instanceId, currentInstance),
            eq(agendaEvenements.idOs, rendezVous.eventId),
            isNull(agendaEvenements.supprimeLe),
          ),
        ),
    ),
  );

const simple = (nom: string) =>
  nom
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase();

// Ce qui reste du titre une fois le client écrit à côté.
function motifDe(titre: string, client: string): string | null {
  const reste = titre.toLowerCase().startsWith(client.toLowerCase())
    ? titre.slice(client.length).replace(/^[\s,:–-]+/, '')
    : titre;
  return reste || null;
}

const enIso = (d: Date, journee: boolean) => (journee ? jourDe(d, PARIS) : d.toISOString());

async function decrire(
  tx: Tx,
  instance: Instance,
  lignes: Ligne[],
  prenom: string,
): Promise<{ vue: EvenementVu; fiche: Fiche | null; liens: FicheEvenement['liens'] }[]> {
  if (lignes.length === 0) return [];
  const miennes = await mesAdresses(tx);
  // Une série n'a qu'une fiche, posée sur une de ses dates.
  const uids = [...new Set(lignes.flatMap((l) => l.uid ?? []))];
  const deSerie = new Map(
    uids.length === 0
      ? []
      : (
          await tx
            .select({ uid: agendaEvenements.uid, idOs: agendaEvenements.idOs })
            .from(agendaEvenements)
            .where(
              and(
                eq(agendaEvenements.instanceId, currentInstance),
                inArray(agendaEvenements.uid, uids),
                isNotNull(agendaEvenements.idOs),
              ),
            )
        ).map((e) => [e.uid, e.idOs!]),
  );
  const fiches = new Map(
    (
      await tx
        .select()
        .from(rendezVous)
        .where(
          and(
            eq(rendezVous.instanceId, currentInstance),
            inArray(rendezVous.eventId, [...lignes.map((l) => l.rdvId), ...deSerie.values()]),
          ),
        )
    ).map((r) => [r.eventId, r]),
  );
  const poses = await liensDe(
    tx,
    [...fiches.values()].map((r) => r.id),
  );
  const parAdresse = await contactsParEmails(
    tx,
    lignes.flatMap((l) => l.e.invites.map((i) => i.adresse)),
  );
  const ids = [
    ...new Set([...parAdresse.values(), ...[...poses.contacts.values()].flat().map((c) => c.id)]),
  ];
  const gens = new Map(
    (ids.length === 0
      ? []
      : await tx
          .select({
            id: contacts.id,
            nom: contacts.nom,
            entrepriseId: entreprises.id,
            entreprise: entreprises.nom,
          })
          .from(contacts)
          .leftJoin(
            entreprises,
            and(
              eq(entreprises.id, contacts.entrepriseId),
              eq(entreprises.instanceId, currentInstance),
            ),
          )
          .where(and(eq(contacts.instanceId, currentInstance), inArray(contacts.id, ids)))
    ).map((c) => [c.id, c]),
  );
  const libelles = await tx
    .select({ nom: mailLibelles.nom, fond: mailLibelles.fond, id: mailLibelles.entrepriseId })
    .from(mailLibelles)
    .where(eq(mailLibelles.instanceId, currentInstance));
  const fondDe = (nom: string, id: string | null) =>
    libelles.find((l) => (id && l.id === id) || simple(l.nom.split('/').at(-1)!) === simple(nom))
      ?.fond ?? null;
  const comptes = lignes.filter((l) => !l.agenda || l.agenda.suivi);
  const statuts = await statutsAgenda(
    tx,
    instance,
    comptes.map((l) => ({
      ...l.e,
      id: l.rdvId,
      agenda: '',
      couleur: null,
      participants: l.e.invites.map((i) => i.adresse),
      recurrent: l.e.occurrence !== '',
      visio: l.e.lienVisio !== null,
    })),
  );

  return lignes.map((l) => {
    const { e, agenda } = l;
    const fiche = fiches.get(l.rdvId) ?? null;
    const relie = fiche ?? fiches.get(deSerie.get(l.uid ?? '') ?? '');
    const liens = {
      contacts: [...((relie && poses.contacts.get(relie.id)) ?? [])],
      entreprises: [...((relie && poses.entreprises.get(relie.id)) ?? [])],
      affaires: [...((relie && poses.affaires.get(relie.id)) ?? [])],
    };
    // Sans lien posé à la main, ce sont les invités qui disent de quel client il s'agit.
    if (liens.contacts.length + liens.entreprises.length + liens.affaires.length === 0) {
      const connus = new Set(e.invites.flatMap((i) => parAdresse.get(i.adresse) ?? []));
      for (const id of connus)
        if (gens.has(id)) liens.contacts.push({ id, nom: gens.get(id)!.nom });
    }
    if (liens.entreprises.length === 0) {
      const siennes = new Map(
        liens.contacts.flatMap((c) => {
          const g = gens.get(c.id);
          return g?.entrepriseId ? [[g.entrepriseId, g.entreprise!] as const] : [];
        }),
      );
      for (const [id, nom] of siennes) liens.entreprises.push({ id, nom });
    }
    const titre = e.titre || (agenda?.droits === 'occupe' ? 'Occupé' : '(sans titre)');
    const lu = lireTitre(titre);
    const entreprise = liens.entreprises[0];
    const client = entreprise?.nom ?? liens.contacts[0]?.nom ?? lu?.client;
    const genre = classerEvenement({ titre, journee: e.journee }, prenom).genre;
    const long = estCreneau(e) && !(fiche?.tri === 'manuel' && fiche.statut === 'rdv');
    const aMoi = !agenda || agenda.sorte !== 'relie';
    const organisateur = e.organisateur?.toLowerCase();
    const vue: EvenementVu = {
      id: l.id,
      rdvId: l.rdvId,
      agendaId: agenda?.id ?? null,
      aussi: l.aussi,
      titre,
      client: client ? { nom: client, fond: fondDe(client, entreprise?.id ?? null) } : null,
      motif: lu ? lu.motif : client ? motifDe(titre, client) : null,
      debut: enIso(e.debut, e.journee),
      fin: enIso(e.fin, e.journee),
      journee: e.journee,
      lieu: e.lieu,
      lienVisio: e.lienVisio,
      serie: e.occurrence !== '',
      reserve:
        aMoi &&
        !e.journee &&
        // Sans personne, un événement qui laisse libre est du temps pour travailler.
        (genre === 'reserve' || ((long || !e.occupe) && e.invites.length === 0 && !e.lienVisio)),
      occupe: e.occupe,
      statut: !agenda || agenda.suivi ? (statuts.get(l.rdvId) ?? null) : null,
      maReponse: aMoi ? e.maReponse : null,
      invites:
        e.invites.length === 0
          ? null
          : {
              total: e.invites.length,
              oui: e.invites.filter((i) => i.reponse === 'oui').length,
              non: e.invites.filter((i) => i.reponse === 'non').length,
            },
      modifiable: !agenda || (agenda.droits === 'modification' && agenda.genre !== 'feries'),
      organise: !organisateur || miennes.includes(organisateur),
      version: l.version,
    };
    return { vue, fiche, liens };
  });
}

// Calculés à la demande : rien à garder, rien à tenir à jour.
async function joursFeriesVus(tx: Tx, du: string, au: string): Promise<EvenementVu[]> {
  const calendriers = await tx
    .select()
    .from(agendas)
    .where(
      and(
        eq(agendas.instanceId, currentInstance),
        eq(agendas.fournisseur, 'os'),
        eq(agendas.genre, 'feries'),
        eq(agendas.affiche, true),
        isNull(agendas.supprimeLe),
      ),
    );
  return calendriers.flatMap((a) =>
    feriesEntre(du, au, estAlsaceMoselle(a)).map(({ jour, nom }) => ({
      id: `ferie:${jour}`,
      rdvId: `ferie:${jour}`,
      agendaId: a.id,
      aussi: [],
      titre: nom,
      client: null,
      motif: null,
      debut: jour,
      fin: decaler(jour, 1),
      journee: true,
      lieu: null,
      lienVisio: null,
      serie: false,
      reserve: false,
      occupe: false,
      statut: null,
      maReponse: null,
      invites: null,
      modifiable: false,
      organise: true,
      version: '',
    })),
  );
}

// Tout ce que l'écran montre d'une période (jours compris), lu dans la copie.
export async function lireEcran(
  tx: Tx,
  instance: Instance,
  { du, au }: { du: string; au: string },
  prenom: string,
): Promise<EvenementVu[]> {
  const [debut, fin] = [zoned(du, '00:00', PARIS), zoned(decaler(au, 1), '00:00', PARIS)];
  const copie = await tx
    .select({ e: agendaEvenements, agenda: agendas })
    .from(agendaEvenements)
    .innerJoin(agendas, eq(agendas.id, agendaEvenements.agendaId))
    .where(
      and(
        eq(agendaEvenements.instanceId, currentInstance),
        isNull(agendaEvenements.supprimeLe),
        isNull(agendas.supprimeLe),
        eq(agendas.affiche, true),
        gt(agendaEvenements.fin, debut),
        lt(agendaEvenements.debut, fin),
      ),
    );
  const rang = (a: Agenda) => (a.sorte === 'relie' ? 2 : a.principal ? 0 : 1);
  const vus = new Map<string, Ligne>();
  const lignes: Ligne[] = [];
  copie.sort((x, y) => rang(x.agenda) - rang(y.agenda));
  const lus = await avecReponses(
    tx,
    copie.map((c) => c.e),
  );
  for (const [n, { agenda }] of copie.entries()) {
    const e = lus[n]!;
    // Déclinée, elle ne prend plus de place chez Marc ; elle peut rester dans l'agenda d'un autre.
    if (agenda.sorte !== 'relie' && e.maReponse === 'non') continue;
    const cles = [`${e.uid}\n${e.occurrence}`, e.eventId];
    const deja = cles.map((c) => vus.get(c)).find(Boolean);
    if (deja) {
      if (!deja.aussi.includes(agenda.id) && deja.agenda?.id !== agenda.id)
        deja.aussi.push(agenda.id);
      continue;
    }
    const l = deLaCopie(e, agenda);
    for (const c of cles) vus.set(c, l);
    lignes.push(l);
  }
  const os = await tx
    .select()
    .from(rendezVous)
    .where(and(horsAgenda(tx), gt(rendezVous.fin, debut), lt(rendezVous.debut, fin)));
  lignes.push(...os.map(deLaFiche));
  const feries = await joursFeriesVus(tx, du, au);
  lignes.sort(
    (a, b) => a.e.debut.getTime() - b.e.debut.getTime() || b.e.fin.getTime() - a.e.fin.getTime(),
  );
  return [...feries, ...(await decrire(tx, instance, lignes, prenom)).map(({ vue }) => vue)];
}

export async function lireFiche(
  tx: Tx,
  instance: Instance,
  id: string,
  prenom: string,
): Promise<{ fiche: FicheEvenement; ligne: LigneEvenement | null; agenda: Agenda | null } | null> {
  let ligne: LigneEvenement | null = null;
  let source: Ligne | null = null;
  if (id.startsWith('os:')) {
    const [r] = await tx
      .select()
      .from(rendezVous)
      .where(and(horsAgenda(tx), eq(rendezVous.eventId, id)));
    source = r ? deLaFiche(r) : null;
  } else {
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
    if (l) [ligne, source] = [l.e, deLaCopie((await avecReponses(tx, [l.e]))[0]!, l.agenda)];
  }
  if (!source) return null;
  const [d] = await decrire(tx, instance, [source], prenom);
  const { vue, fiche: rdv, liens } = d!;
  const { e, agenda } = source;
  const parAdresse = await contactsParEmails(
    tx,
    e.invites.map((i) => i.adresse),
  );
  const noms = new Map(
    parAdresse.size === 0
      ? []
      : (
          await tx
            .select({ id: contacts.id, nom: contacts.nom })
            .from(contacts)
            .where(
              and(
                eq(contacts.instanceId, currentInstance),
                inArray(contacts.id, [...parAdresse.values()]),
              ),
            )
        ).map((c) => [c.id, c]),
  );
  const contactDe = (adresse: string) => noms.get(parAdresse.get(adresse) ?? '') ?? null;
  return {
    ligne,
    agenda,
    fiche: {
      ...vue,
      agenda: agenda && {
        id: agenda.id,
        nom: agenda.nomChoisi ?? agenda.nom,
        sorte: agenda.sorte,
        fournisseur: agenda.fournisseur,
      },
      description: e.description,
      organisateur: e.organisateur
        ? {
            adresse: e.organisateur,
            nom: e.invites.find((i) => i.adresse === e.organisateur)?.nom ?? null,
          }
        : null,
      participants: e.invites.map((i) => ({ ...i, contact: contactDe(i.adresse) })),
      repetition: repetitionDe(e.regle),
      rappelMin: e.rappelMin,
      lien: e.lien,
      liens,
      compteRendu: Boolean(rdv?.compteRendu),
      aConvertir:
        ligne !== null &&
        agenda !== null &&
        (await aConvertir(tx, ligne, agenda, await mesAdresses(tx), new Date())) !== null,
      ...(rdv && nonRelu(rdv) ? { aRelire: true as const } : {}),
    },
  };
}

// La même fiche, par son identifiant dans les Rendez-vous.
export async function lireFicheDuRdv(tx: Tx, instance: Instance, rdvId: string, prenom: string) {
  const [l] = await tx
    .select({ id: agendaEvenements.id })
    .from(agendaEvenements)
    .innerJoin(agendas, eq(agendas.id, agendaEvenements.agendaId))
    .where(
      and(
        eq(agendaEvenements.instanceId, currentInstance),
        or(eq(agendaEvenements.idOs, rdvId), eq(agendaEvenements.eventId, rdvId)),
        isNull(agendaEvenements.supprimeLe),
        isNull(agendas.supprimeLe),
      ),
    )
    .orderBy(desc(agendas.principal))
    .limit(1);
  if (!l && !rdvId.startsWith('os:')) return null;
  return lireFiche(tx, instance, l?.id ?? rdvId, prenom);
}
