import { randomUUID } from 'node:crypto';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { connexions } from '../connexions/schema.js';
import type { Executor, Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { boiteDe } from '../messages/boite.js';
import { nomExpediteur } from '../messages/expediteur.js';
import { mailBoites } from '../messages/schema.js';
import { canWriteReal } from '../propositions/service.js';
import { connexionAgenda, ouvrirSelon, type AccesAgenda } from './acces.js';
import { ranger } from './copie.js';
import { ecrivainIcs, type Depot } from './ecriture.js';
import { pendantEcriture } from './ecritures.js';
import { agendaObjets, agendas, type Agenda } from './schema.js';
import {
  GesteImpossible,
  ModifieAilleurs,
  type AgendaOuvert,
  type EcrivainAgenda,
  type Personne,
  type SaisieEvenement,
} from './types.js';

export type EcrireDeps = AccesAgenda & { db: Executor; realWrites: boolean };

const COUPEES =
  'Les écritures réelles sont coupées dans les paramètres de cet espace : cet agenda ne se modifie pas depuis l’OS.';

const fournisseurDe = (c: { fournisseur: string }) =>
  c.fournisseur === 'infomaniak-agenda' ? 'infomaniak' : 'google';
const NOMS = { google: 'Google', infomaniak: 'Infomaniak' };

// Où va un nouveau rendez-vous quand Marc ne précise rien.
export async function agendaPrincipal(tx: Tx): Promise<Agenda | undefined> {
  const c = await connexionAgenda(tx);
  if (!c) return undefined;
  const miens = await tx
    .select()
    .from(agendas)
    .where(
      and(
        eq(agendas.instanceId, currentInstance),
        eq(agendas.fournisseur, fournisseurDe(c)),
        eq(agendas.sorte, 'moi'),
        eq(agendas.droits, 'modification'),
        isNull(agendas.supprimeLe),
      ),
    )
    .orderBy(asc(agendas.nom));
  return miens.find((a) => a.principal) ?? miens[0];
}

// Les adresses de Marc : celles de sa boîte mail et celles de son agenda.
export async function mesAdresses(tx: Tx): Promise<string[]> {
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

export async function organisateurDe(tx: Tx): Promise<Personne | null> {
  const boite = await boiteDe(tx);
  if (boite) return { adresse: boite.adresse, nom: await nomExpediteur(tx, boite.adresse) };
  const [adresse] = await mesAdresses(tx);
  return adresse ? { adresse, nom: null } : null;
}

// De quoi écrire dans cet agenda, si c'est permis.
export async function ouvrirEcrivain(
  { db, realWrites, ...acces }: EcrireDeps,
  instance: Instance,
  agenda: Agenda,
): Promise<EcrivainAgenda & Partial<Pick<AgendaOuvert, 'lire'>>> {
  if (agenda.droits !== 'modification')
    throw new GesteImpossible('Cet agenda ne se modifie pas : il est en lecture seule.');
  if (agenda.fournisseur === 'os') return ecrivainIcs(depotDansLOs(db, instance, agenda));
  if (!canWriteReal(instance, realWrites)) throw new GesteImpossible(COUPEES);
  const c = await withInstance(db, instance.id, connexionAgenda);
  if (!c) throw new GesteImpossible('Aucun agenda n’est branché. Voyez Paramètres > Connexions.');
  const branche = fournisseurDe(c);
  if (agenda.fournisseur !== branche)
    throw new GesteImpossible(
      `L’OS passe chez ${NOMS[branche]}, mais ce rendez-vous est encore chez ${NOMS[branche === 'google' ? 'infomaniak' : 'google']}. Attendez que son agenda ait été relu, puis réessayez.`,
    );
  return (acces.ouvrir ?? ouvrirSelon(acces))(instance, c);
}

// Un rendez-vous de l'OS, dans l'agenda de Marc et dans la copie, sans attendre le prochain relevé.
export async function poserRdv(
  tx: Tx,
  instance: Instance,
  deps: Omit<EcrireDeps, 'db'>,
  { idOs, saisie }: { idOs: string; saisie: SaisieEvenement },
): Promise<void> {
  const agenda = await agendaPrincipal(tx);
  if (!agenda) throw new GesteImpossible('Aucun agenda n’a encore été lu.');
  const ecrivain = await ouvrirEcrivain({ ...deps, db: tx }, instance, agenda);
  const organisateur = saisie.invites.length > 0 ? await organisateurDe(tx) : null;
  await pendantEcriture(agenda.id, async () => {
    const { lecture } = await ecrivain.creer(agenda.cle, saisie, {
      id: randomUUID(),
      idOs,
      organisateur,
    });
    if (lecture === 'relire') return;
    await ranger(tx, agenda, lecture, {
      moi: await mesAdresses(tx),
      maintenant: new Date(),
      reprise: () => undefined,
    });
  });
}
