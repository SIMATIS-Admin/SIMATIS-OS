import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lte,
  not,
  notExists,
  or,
  sql,
} from 'drizzle-orm';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { recalculer } from '../messages/copie.js';
import { mailMessages, mailPieces, type Boite } from '../messages/schema.js';
import { CopieEffacee, SourceIndisponible, type SourceMail } from '../messages/types.js';
import { jourDe } from '../pilotage/realisees.js';
import { agendaPrincipal, mesAdresses } from './ecrivain.js';
import { empreinte } from './empreinte.js';
import { PARIS } from './fuseau.js';
import { lireIcs, lireInvitation } from './ical.js';
import { prisDe } from './prises.js';
import {
  agendaEvenements,
  agendaInvitations,
  agendas,
  type Agenda,
  type LigneEvenement,
} from './schema.js';
import type { EvenementLu, MaReponse, Personne } from './types.js';

// Une boîte qui se copie en apporte des centaines : quelques-unes à chaque passage.
export const PAR_PASSAGE = 10;
const JOUR = 86_400_000;
// Plus vieux, un rendez-vous a eu lieu, et sa réponse ne change plus rien.
const RECENTS = 60 * JOUR;
const TAILLE_MAX = 200_000;
// Un index refuse les valeurs trop longues.
const UID_MAX = 800;

type Ecrire = <T>(fn: (tx: Tx, boite: Boite) => Promise<T>) => Promise<T>;

const aLire = (tx: Tx, boite: Boite, maintenant: Date) =>
  tx
    .selectDistinctOn([mailMessages.recuLe, mailMessages.id], {
      id: mailMessages.id,
      conversationId: mailMessages.conversationId,
      cleMessage: mailMessages.cle,
      recuLe: mailMessages.recuLe,
      de: mailMessages.de,
      cle: mailPieces.cle,
    })
    .from(mailPieces)
    .innerJoin(mailMessages, eq(mailMessages.id, mailPieces.messageId))
    .where(
      and(
        eq(mailMessages.instanceId, currentInstance),
        eq(mailMessages.boiteId, boite.id),
        eq(mailMessages.seulIci, false),
        gte(mailMessages.recuLe, new Date(maintenant.getTime() - RECENTS)),
        not(sql`${mailMessages.emplacements} && array['envoyes', 'brouillons', 'spam']`),
        or(
          sql`lower(${mailPieces.type}) in ('text/calendar', 'application/ics')`,
          sql`lower(${mailPieces.nom}) like '%.ics'`,
        ),
        lte(mailPieces.taille, TAILLE_MAX),
        notExists(
          tx
            .select({ un: sql`1` })
            .from(agendaInvitations)
            .where(eq(agendaInvitations.messageId, mailMessages.id)),
        ),
      ),
    )
    .orderBy(desc(mailMessages.recuLe), asc(mailMessages.id), asc(mailPieces.cle))
    .limit(PAR_PASSAGE);

// Lit les invitations arrivées avec les mails. Rien ici ne doit empêcher les mails de se copier.
export async function lireInvitationsRecues(
  ecrire: Ecrire,
  source: SourceMail,
  maintenant: Date,
): Promise<void> {
  const recues = await ecrire((tx, b) => aLire(tx, b, maintenant));
  for (const r of recues) {
    let ics: string | null = null;
    try {
      const lu = (await source.pieces(r.cleMessage, [r.cle])).get(r.cle)?.toString('utf8');
      // PostgreSQL refuse le caractère nul.
      ics = lu?.replaceAll('\u0000', '') ?? null;
    } catch (erreur) {
      if (erreur instanceof SourceIndisponible) return;
    }
    const lue = ics === null ? null : lireInvitation(ics, []);
    // « Claire accepte », écrit par quelqu'un d'autre, reste un mail ordinaire.
    const sincere = !lue?.reponse || lue.reponse.adresse === r.de?.adresse.toLowerCase();
    const utile = lue && lue.uid.length <= UID_MAX && sincere ? lue : null;
    const ranger = (contenu: Partial<typeof agendaInvitations.$inferInsert>) =>
      ecrire(async (tx, b) => {
        await tx
          .insert(agendaInvitations)
          .values({ instanceId: currentInstance, messageId: r.id, le: r.recuLe, ...contenu })
          .onConflictDoNothing();
        // « Accepté » n'appelle pas de réponse.
        if (contenu.methode !== 'REPLY') return;
        await tx.update(mailMessages).set({ automatique: true }).where(eq(mailMessages.id, r.id));
        await recalculer(tx, b, [r.conversationId]);
      });
    try {
      const dite = utile?.reponse?.le;
      await ranger(
        utile
          ? {
              // Datée du futur, une réponse l'emporterait sur toutes les suivantes.
              le: dite && dite < r.recuLe ? dite : r.recuLe,
              methode: utile.methode,
              uid: utile.uid,
              occurrence: utile.occurrence,
              debut: utile.debut,
              ics: utile.methode === 'REPLY' ? null : ics,
              adresse: utile.reponse?.adresse ?? null,
              reponse: utile.reponse?.reponse ?? null,
            }
          : {},
      );
    } catch (erreur) {
      if (erreur instanceof CopieEffacee) throw erreur;
      // La base ne veut pas de ce fichier : il est tenu pour lu, sinon il reviendrait à chaque passage.
      await ranger({});
    }
  }
}

type Invitable = Pick<LigneEvenement, 'uid' | 'occurrence' | 'debut' | 'invites'>;

// Les événements avec les réponses reçues par mail. Une réponse vaut pour l'horaire qu'elle cite.
export async function avecReponses<E extends Invitable>(tx: Tx, evenements: E[]): Promise<E[]> {
  const uids = [...new Set(evenements.flatMap((e) => (e.invites.length > 0 ? e.uid : [])))];
  if (uids.length === 0) return evenements;
  const i = agendaInvitations;
  const recues = await tx
    .select({
      uid: i.uid,
      occurrence: i.occurrence,
      debut: i.debut,
      adresse: i.adresse,
      reponse: i.reponse,
    })
    .from(i)
    .where(and(eq(i.instanceId, currentInstance), eq(i.methode, 'REPLY'), inArray(i.uid, uids)))
    // Données ensemble, celle pour une date précise l'emporte sur celle pour toute la série.
    .orderBy(desc(i.le), desc(i.occurrence));
  if (recues.length === 0) return evenements;
  const vaut = (r: (typeof recues)[number], e: E) =>
    r.uid === e.uid &&
    (r.occurrence === '' && e.occurrence !== ''
      ? true
      : r.occurrence === e.occurrence && (!r.debut || r.debut.getTime() === e.debut.getTime()));
  return evenements.map((e) => ({
    ...e,
    invites: e.invites.map((invite) => {
      const r = recues.find((x) => x.adresse === invite.adresse.toLowerCase() && vaut(x, e));
      return r?.reponse ? { ...invite, reponse: r.reponse } : invite;
    }),
  }));
}

type LigneInvitation = typeof agendaInvitations.$inferSelect;
// Passée, remplacée par un mail plus récent, ou envoyée par un autre que l'organisateur : on ne
// répond plus, ou pas, à celle-là.
export type EtatInvitation = 'ouverte' | 'passee' | 'remplacee' | 'etrangere';
type Ecart = 'horaire' | 'lieu' | null;
export type InvitationLue = {
  ligne: LigneInvitation;
  ics: string;
  methode: 'REQUEST' | 'CANCEL';
  etat: EtatInvitation;
  evenement: EvenementLu;
  organisateur: Personne | null;
  // L'expéditeur du mail, si ce n'est pas l'organisateur : un secrétariat, un service, ou un intrus.
  envoyePar: Personne | null;
  serie: boolean;
  moi: string[];
  // Ce que l'agenda de Marc en a déjà ; `change` : ce qui n'y est pas encore à jour.
  dansLAgenda: { agenda: Agenda; ligne: LigneEvenement; change: Ecart } | null;
  maReponse: MaReponse | null;
  // La prochaine date.
  attendu: EvenementLu;
};

const DEUX_ANS = 730 * JOUR;
const memeHoraire = (
  a: Pick<EvenementLu, 'debut' | 'fin'>,
  b: Pick<EvenementLu, 'debut' | 'fin'>,
) => a.debut.getTime() === b.debut.getTime() && a.fin.getTime() === b.fin.getTime();

// Un lieu ou un lien que l'invitation ne donne pas n'a pas changé pour autant.
const autre = (recu: string | null, garde: string | null) =>
  recu !== null && recu.replace(/\s+/g, ' ') !== (garde ?? '').replace(/\s+/g, ' ').trim();
const ecartDe = (ligne: LigneEvenement, attendu: EvenementLu): Ecart =>
  !memeHoraire(ligne, attendu)
    ? 'horaire'
    : autre(attendu.lieu, ligne.lieu) || autre(attendu.lienVisio, ligne.lienVisio)
      ? 'lieu'
      : null;

// L'événement dans un agenda où Marc écrit : sa réponse y va, pas dans celui d'un collègue invité.
async function chezMoi(tx: Tx, uid: string, attendu: EvenementLu) {
  const e = agendaEvenements;
  const lignes = await tx
    .select({ ligne: e, agenda: agendas })
    .from(e)
    .innerJoin(agendas, eq(agendas.id, e.agendaId))
    .where(
      and(
        eq(e.instanceId, currentInstance),
        eq(e.uid, uid),
        isNull(e.supprimeLe),
        isNull(agendas.supprimeLe),
        inArray(agendas.sorte, ['moi', 'os']),
        eq(agendas.droits, 'modification'),
      ),
    )
    .orderBy(desc(agendas.principal), asc(agendas.nom));
  const ecart = (l: LigneEvenement) => Math.abs(l.debut.getTime() - attendu.debut.getTime());
  const trouvee =
    lignes.find(({ ligne }) => ligne.occurrence === attendu.occurrence) ??
    lignes.sort((x, y) => ecart(x.ligne) - ecart(y.ligne))[0];
  return trouvee ? { ...trouvee, change: ecartDe(trouvee.ligne, attendu) } : null;
}

// L'invitation d'un mail, rapprochée de l'agenda ; null s'il n'y a rien à en dire à Marc.
export async function invitationDe(
  tx: Tx,
  messageId: string,
  maintenant: Date,
): Promise<InvitationLue | null> {
  const i = agendaInvitations;
  const [trouvee] = await tx
    .select({ ligne: i, de: mailMessages.de })
    .from(i)
    .innerJoin(mailMessages, eq(mailMessages.id, i.messageId))
    .where(and(eq(i.instanceId, currentInstance), eq(i.messageId, messageId)));
  const ligne = trouvee?.ligne;
  if (!ligne?.ics || !ligne.methode || ligne.methode === 'REPLY') return null;
  const moi = await mesAdresses(tx);
  const lue = lireInvitation(ligne.ics, moi);
  if (!lue?.evenement) return null;
  const { evenement, uid, occurrence } = lue;
  const adresse = lue.organisateur;
  // Marc se lit lui-même : l'invitation est la sienne.
  if (adresse && moi.includes(adresse)) return null;

  const suivantes = await tx
    .select()
    .from(i)
    .where(and(eq(i.instanceId, currentInstance), eq(i.uid, uid), gt(i.le, ligne.le)));
  const remplacee = suivantes.some(
    (s) =>
      s.ics &&
      (s.occurrence === occurrence || (s.methode === 'CANCEL' && s.occurrence === '')) &&
      lireInvitation(s.ics, [])?.organisateur === adresse,
  );
  const serie = evenement.regle !== null;
  const attendu = serie
    ? lireIcs(ligne.ics, {
        du: maintenant,
        au: new Date(maintenant.getTime() + DEUX_ANS),
        moi,
        cle: '',
        version: '',
      })[0]
    : evenement.fin > maintenant
      ? evenement
      : undefined;
  const dansLAgenda = await chezMoi(tx, uid, attendu ?? evenement);
  const siennes = dansLAgenda?.ligne.organisateur?.toLowerCase() ?? adresse;
  const etat: EtatInvitation =
    siennes !== adresse ? 'etrangere' : remplacee ? 'remplacee' : attendu ? 'ouverte' : 'passee';
  // Dans l'agenda, la réponse vaut pour l'horaire accepté ; un téléphone a pu la changer depuis.
  const dite = dansLAgenda?.ligne.maReponse ?? ligne.maReponse;
  const nom = evenement.invites.find((p) => p.adresse === adresse)?.nom ?? null;
  return {
    ligne,
    ics: ligne.ics,
    methode: lue.methode === 'CANCEL' ? 'CANCEL' : 'REQUEST',
    etat,
    evenement,
    organisateur: adresse ? { adresse, nom } : null,
    envoyePar: trouvee?.de && trouvee.de.adresse.toLowerCase() !== adresse ? trouvee.de : null,
    serie,
    moi,
    dansLAgenda,
    maReponse: dansLAgenda?.change === 'horaire' || dite === 'attente' ? null : dite,
    attendu: attendu ?? evenement,
  };
}

export type VueInvitation = {
  methode: 'REQUEST' | 'CANCEL';
  etat: EtatInvitation;
  titre: string;
  debut: string;
  fin: string;
  journee: boolean;
  serie: boolean;
  lieu: string | null;
  lienVisio: string | null;
  organisateur: Personne | null;
  envoyePar: Personne | null;
  maReponse: MaReponse | null;
  // De quoi l'ouvrir ou le retirer, et l'ancien horaire s'il vient de bouger.
  agenda: {
    id: string;
    version: string;
    // Ce que l'invitation concerne : une date d'une série, ou tout.
    portee: 'une' | 'tout';
    change: Ecart;
    debut: string;
    fin: string;
  } | null;
  // Ce que Marc a déjà à cette heure-là ; `libre` : rien, d'après son agenda.
  conflit: string | null;
  libre: boolean;
};

export async function vueInvitation(
  tx: Tx,
  messageId: string,
  maintenant: Date,
): Promise<VueInvitation | null> {
  const lue = await invitationDe(tx, messageId, maintenant);
  if (!lue) return null;
  const { evenement: e, dansLAgenda: a, attendu } = lue;
  const date = (d: Date) => (e.journee ? jourDe(d, PARIS) : d.toISOString());
  // Une journée entière recouvre tout : dire ce qu'elle gêne n'aiderait pas.
  const aDire = lue.methode === 'REQUEST' && lue.etat === 'ouverte' && !e.journee;
  const conflit = aDire ? await prisDe(tx, attendu, e.uid) : null;
  return {
    methode: lue.methode,
    etat: lue.etat,
    titre: e.titre,
    debut: date(e.debut),
    fin: date(e.fin),
    journee: e.journee,
    serie: lue.serie,
    lieu: e.lieu,
    lienVisio: e.lienVisio,
    organisateur: lue.organisateur,
    envoyePar: lue.envoyePar,
    maReponse: lue.maReponse,
    agenda: a && {
      id: a.ligne.id,
      version: empreinte(a.ligne),
      portee: e.occurrence ? 'une' : 'tout',
      change: a.change,
      debut: date(a.ligne.debut),
      fin: date(a.ligne.fin),
    },
    conflit,
    libre: aDire && !conflit && (await agendaPrincipal(tx)) !== undefined,
  };
}
