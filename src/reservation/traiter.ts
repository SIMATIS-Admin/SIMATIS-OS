import { and, eq, gt, inArray, isNull, like, or, sql } from 'drizzle-orm';
import { agendaAJour, agendasPerimes, type AccesAgenda } from '../agenda/acces.js';
import { agendaPrincipal, mesAdresses } from '../agenda/ecrivain.js';
import { creerGestes } from '../agenda/gestes.js';
import { releverLocaux } from '../agenda/lien.js';
import { corpsDuPilote } from '../agenda/prevenir.js';
import { agendaEvenements } from '../agenda/schema.js';
import { GesteImpossible } from '../agenda/types.js';
import { contactsParEmails } from '../crm/emails.js';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { deposerSujet, type DepotSujet } from '../inbox/depot.js';
import { sujets } from '../inbox/schema.js';
import type { Instance } from '../instances/schema.js';
import { boiteDe } from '../messages/boite.js';
import { propositions } from '../propositions/schema.js';
import { canWriteReal, propose } from '../propositions/service.js';
import { evaluerDemande } from '../site/filtre.js';
import { nouvelleSalle } from '../visio/salle.js';
import { debutDe, dire, finDe, resumeDe, type DemandeRdv } from './demande.js';
import { A_CONFIRMER, estPrise, uidsDe } from './heures.js';
import { envoyer, mailConfirme, mailHeurePrise } from './mails.js';

export type TraiterDeps = AccesAgenda & { realWrites: boolean };
export type Suite = 'deja' | 'confirmee' | 'prise' | 'a_valider' | 'manquee';
// Ce qui reste à faire d'une demande suspecte une fois validée.
export type AConfirmer = DemandeRdv & { titreRdv: string; raisons: string[] };

const HEURE = 3_600_000;
// Au-delà, Marc confirme lui-même : un afflux ne remplit pas son agenda.
const MAX_PAR_JOUR = 5;
// Dans une transaction, une lecture laissée en route s'en servirait encore une fois close : on attend
// sa fin, que les délais de chaque appel bornent.
const JUSQU_AU_BOUT = 10 * 60_000;
const PREFIXE = 'rdv:';
const ADRESSE = /^[^\s@<>,;:"']+@[^\s@<>,;:"']+\.[^\s@<>,;:"'.]+$/;

const qui = (d: DemandeRdv) => `${d.entreprise} (${d.nom})`;

// Pourquoi rien ne peut être confirmé pour l'instant ; null quand tout est prêt.
export async function empechement(
  tx: Tx,
  instance: Instance,
  realWrites: boolean,
  maintenant: Date,
): Promise<string | null> {
  if (!canWriteReal(instance, realWrites))
    return 'Les écritures réelles sont coupées dans les paramètres de cet espace.';
  if (!(await agendaPrincipal(tx))) return 'Aucun agenda où écrire n’est branché.';
  if (!(await boiteDe(tx))) return 'Aucune boîte mail n’est branchée.';
  const perimes = await agendasPerimes(tx, maintenant);
  if (perimes.length > 0)
    return `Pas relu depuis plus d’une heure : ${perimes.map((n) => `« ${n} »`).join(', ')}.`;
  return null;
}

// Tout ce qui compte est relu juste avant de confirmer. Une panne ne lève rien : la copie dit elle-même
// si elle est trop vieille.
export async function relireAgendas(
  db: Executor,
  instance: Instance,
  deps: AccesAgenda,
  { maintenant, patience }: { maintenant: Date; patience: number },
): Promise<void> {
  const { telecharger } = deps;
  await releverLocaux(db, instance, { telecharger, maintenant, force: true });
  await agendaAJour(db, instance, deps, { maintenant, force: true, patience });
}

async function dejaTraitee(tx: Tx, id: string): Promise<boolean> {
  const s = await tx.$count(
    sujets,
    and(
      eq(sujets.instanceId, currentInstance),
      eq(sujets.source, 'site'),
      eq(sujets.sourceId, `${PREFIXE}${id}`),
    ),
  );
  return s > 0;
}
const dejaProposee = async (tx: Tx, id: string) =>
  (await tx.$count(
    propositions,
    and(
      eq(propositions.instanceId, currentInstance),
      eq(propositions.type, A_CONFIRMER),
      sql`${propositions.contenu}->>'id' = ${id}`,
    ),
  )) > 0;

// Écrit par un passage interrompu avant d'être enregistré : il n'y a plus qu'à finir.
const dejaDansLAgenda = async (tx: Tx, id: string) =>
  (await tx.$count(
    agendaEvenements,
    and(
      eq(agendaEvenements.instanceId, currentInstance),
      inArray(agendaEvenements.uid, uidsDe(id)),
      isNull(agendaEvenements.supprimeLe),
    ),
  )) > 0;

async function soupcons(tx: Tx, d: DemandeRdv, maintenant: Date): Promise<string[]> {
  const { raisons } = evaluerDemande(d);
  const e = agendaEvenements;
  const parLaPage = await tx
    .select({ invites: e.invites, debut: e.debut })
    .from(e)
    .innerJoin(
      sujets,
      and(
        eq(sujets.instanceId, currentInstance),
        eq(sujets.source, 'site'),
        // Les deux formes de `uidsDe`.
        or(
          eq(sujets.sourceId, sql`${PREFIXE} || ${e.uid}`),
          sql`replace(${sujets.sourceId}, '-', '') || '@google.com' = ${PREFIXE} || ${e.uid}`,
        ),
      ),
    )
    .where(and(eq(e.instanceId, currentInstance), isNull(e.supprimeLe), gt(e.debut, maintenant)));
  const autre = parLaPage.find((r) =>
    r.invites.some((i) => i.adresse.toLowerCase() === d.email.toLowerCase()),
  );
  if (autre) raisons.push(`a déjà un rendez-vous pris sur le site, ${dire(autre.debut)}`);
  const recentes = await tx.$count(
    sujets,
    and(
      eq(sujets.instanceId, currentInstance),
      eq(sujets.source, 'site'),
      like(sujets.sourceId, `${PREFIXE}%`),
      gt(sujets.createdAt, new Date(maintenant.getTime() - 24 * HEURE)),
    ),
  );
  if (recentes >= MAX_PAR_JOUR) raisons.push(`plus de ${MAX_PAR_JOUR} réservations en 24 heures`);
  return raisons;
}

async function confirmer(
  tx: Tx,
  instance: Instance,
  { realWrites, ...acces }: TraiterDeps,
  d: DemandeRdv,
  titre: string,
): Promise<void> {
  // Les mêmes gestes que depuis l'écran Agenda : même écriture, même fiche, même invitation.
  const gestes = creerGestes({ db: tx, realWrites, ...acces });
  const lienVisio = nouvelleSalle();
  const { jeton, prevenir } = await gestes.creer(instance, {
    id: d.id,
    saisie: {
      titre,
      description: [
        'Pris sur la page de rendez-vous du site.',
        d.telephone && `Téléphone : ${d.telephone}`,
        d.message,
      ]
        .filter(Boolean)
        .join('\n\n'),
      lieu: null,
      debut: debutDe(d).toISOString(),
      fin: finDe(d).toISOString(),
      journee: false,
      repetition: null,
      invites: [{ adresse: d.email, nom: d.nom }],
      rappelMin: 15,
      occupe: true,
      lienVisio,
    },
  });
  const mail = mailConfirme(d);
  if (prevenir) {
    await gestes.prevenir(instance, jeton, mail);
    return;
  }
  // Marc qui essaie avec sa propre adresse : on ne s'invite pas soi-même, mais le mail part.
  if (!(await mesAdresses(tx)).includes(d.email.toLowerCase()))
    throw new GesteImpossible('L’invitation n’a pas pu être préparée.');
  const apres = { debut: debutDe(d), fin: finDe(d), journee: false, lieu: null, lienVisio };
  await envoyer(tx, d, {
    objet: mail.objet,
    corps: corpsDuPilote(mail.texte, { avant: null, apres, serie: false }),
  });
}

// Une demande du site, jusqu'au bout. Tout est dans la transaction de l'appelant : interrompue, elle
// recommence sans doubler ni le rendez-vous, ni le mail.
export async function traiterDemande(
  tx: Tx,
  instance: Instance,
  deps: TraiterDeps,
  d: DemandeRdv,
  {
    titreRdv,
    maintenant = new Date(),
    validee = false,
  }: { titreRdv: string; maintenant?: Date; validee?: boolean },
): Promise<Suite> {
  // Un passage et une validation de Marc au même moment regardent l'agenda l'un après l'autre.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`reservation:${instance.id}`}, 0))`,
  );
  if (await dejaTraitee(tx, d.id)) return 'deja';
  if (!validee && (await dejaProposee(tx, d.id))) return 'deja';
  // Le passage a déjà relu l'agenda ; l'Inbox, non.
  if (validee) await relireAgendas(tx, instance, deps, { maintenant, patience: JUSQU_AU_BOUT });

  const contactId = (await contactsParEmails(tx, [d.email])).get(d.email.toLowerCase()) ?? null;
  const deposer = (s: Pick<DepotSujet, 'type' | 'titre' | 'resume' | 'echeance'>) =>
    deposerSujet(tx, {
      ...s,
      origine: 'site',
      source: 'site',
      sourceId: `${PREFIXE}${d.id}`,
      contactId,
    });
  const [debut, quand] = [debutDe(d), dire(debutDe(d))];
  const ecrit = await dejaDansLAgenda(tx, d.id);
  const adresse = ADRESSE.test(d.email);
  const reste = debut.getTime() - maintenant.getTime();

  if (!adresse || reste <= 0 || (!ecrit && reste < HEURE)) {
    const raison = adresse
      ? `L’heure choisie, ${quand}, était trop proche ou déjà passée quand l’OS a lu la demande.`
      : `L’adresse mail ne permet pas d’envoyer l’invitation. Heure choisie : ${quand}.`;
    await deposer({
      type: 'mail_a_repondre',
      titre: `À rappeler : ${qui(d)} voulait un rendez-vous`,
      resume: [
        raison,
        ecrit
          ? 'Le rendez-vous est dans votre agenda, mais personne n’a été prévenu.'
          : 'Rien n’est dans votre agenda et aucun mail n’est parti.',
        resumeDe(d),
      ].join('\n'),
      echeance: maintenant,
    });
    return 'manquee';
  }

  const empeche = await empechement(tx, instance, deps.realWrites, maintenant);
  if (empeche) throw new GesteImpossible(empeche);

  if (!ecrit && (await estPrise(tx, d))) {
    await envoyer(tx, d, mailHeurePrise(d));
    await deposer({
      type: 'autre',
      titre: `Heure déjà prise : ${qui(d)} doit en choisir une autre`,
      resume: `${quand} n’était plus libre dans votre agenda. Un mail lui propose de choisir une autre heure.\n${resumeDe(d)}`,
      echeance: null,
    });
    return 'prise';
  }

  if (!ecrit && !validee) {
    const raisons = await soupcons(tx, d, maintenant);
    if (raisons.length > 0) {
      await proposer(tx, instance, deps, { ...d, titreRdv, raisons });
      return 'a_valider';
    }
  }

  await confirmer(tx, instance, deps, d, titreRdv);
  const { id } = await deposer({
    type: 'autre',
    titre: `Rendez-vous pris sur le site : ${qui(d)}, ${quand}`,
    resume: `Il est dans votre agenda et l’invitation part par mail. Rien à répondre.\n${resumeDe(d)}`,
    echeance: null,
  });
  // Marc vient de le valider : il n'a pas à le relire.
  if (validee)
    await tx
      .update(sujets)
      .set({ statut: 'traite', issue: 'fait', traiteAt: maintenant, traitePar: 'os' })
      .where(and(eq(sujets.instanceId, currentInstance), eq(sujets.id, id)));
  return 'confirmee';
}

// L'accord de Marc est toujours demandé, quel que soit le niveau d'autonomie réglé pour les rendez-vous.
export async function proposer(
  tx: Tx,
  instance: Instance,
  { realWrites, secretsDir }: Pick<TraiterDeps, 'realWrites' | 'secretsDir'>,
  c: AConfirmer,
): Promise<void> {
  await propose(
    tx,
    { instance, realWrites, secretsDir },
    {
      type: A_CONFIRMER,
      contenu: { ...c, titre: `Rendez-vous à confirmer : ${qui(c)}, ${dire(debutDe(c))}` },
      auteur: 'site',
      niveau: 'L2',
    },
  );
}
