import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { entreprises } from '../crm/schema.js';
import type { Tx } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { entreprisesParNom, SANS_DOSSIER, sectionDesClients } from './copie.js';
import { verrouiller } from './gestes.js';
import { mailDossiers, mailExemplaires, mailLibelles, mailSections, type Boite } from './schema.js';

export class NomRefuse extends Error {}
export type RetoucheLibelle = {
  nom?: string | undefined;
  fond?: string | null | undefined;
  entrepriseId?: string | null | undefined;
  sectionId?: string | undefined;
};

const NOM_MAX = 120;
// Le serveur donnerait à un dossier de ce nom un autre rôle que celui d'un libellé.
const RESERVES =
  /^(inbox|\[.*\]|bo[iî]te de r[ée]ception|(e-?mails? |messages? |[ée]l[ée]ments )?envoy[ée]s?|sent( .*)?|brouillons?|drafts?|corbeille|trash|bin|deleted( .*)?|(courriers? |messages? )?ind[ée]sirables?|spam|junk( .*)?|archives?|tous les (mails|messages))$/i;

function nomDeLibelle(saisie: string): string {
  const parties = saisie
    .split('/')
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const nom = parties.join('/');
  if (!nom) throw new NomRefuse('Donnez un nom à ce libellé.');
  if (nom.length > NOM_MAX) throw new NomRefuse(`Ce nom dépasse ${NOM_MAX} caractères.`);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\"*%]/.test(nom))
    throw new NomRefuse('Un nom de libellé ne contient ni * ni % ni \\ ni guillemets.');
  if (RESERVES.test(parties.at(-1)!) || /^inbox$/i.test(parties[0]!))
    throw new NomRefuse('Ce nom est celui d’un dossier de la boîte. Choisissez-en un autre.');
  return nom;
}

const deLaBoite = (boite: Boite) =>
  and(eq(mailLibelles.instanceId, currentInstance), eq(mailLibelles.boiteId, boite.id));
const pareil = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

async function connue(tx: Tx, entrepriseId: string): Promise<boolean> {
  const trouvees = await tx
    .select({ id: entreprises.id })
    .from(entreprises)
    .where(and(eq(entreprises.instanceId, currentInstance), eq(entreprises.id, entrepriseId)));
  return trouvees.length > 0;
}

async function sectionConnue(tx: Tx, id: string): Promise<boolean> {
  const trouvees = await tx
    .select({ id: mailSections.id })
    .from(mailSections)
    .where(and(eq(mailSections.instanceId, currentInstance), eq(mailSections.id, id)));
  return trouvees.length > 0;
}

// Le dossier d'un libellé supprimé puis recréé : ses mails le portent de nouveau au prochain relevé.
async function reprendreDossier(tx: Tx, boite: Boite, nom: string): Promise<string | null> {
  const oublies = await tx
    .select()
    .from(mailDossiers)
    .where(
      and(
        eq(mailDossiers.instanceId, currentInstance),
        eq(mailDossiers.boiteId, boite.id),
        eq(mailDossiers.oublie, true),
      ),
    );
  const dossier = oublies.find((d) => pareil(d.nom, nom));
  if (!dossier) return null;
  await tx
    .update(mailDossiers)
    .set({ oublie: false, usage: 'libelle' })
    .where(eq(mailDossiers.id, dossier.id));
  await tx
    .update(mailExemplaires)
    .set({
      version: sql`1 + (select coalesce(max(version), 0) from mail_exemplaires
        where boite_id = ${boite.id})`,
    })
    .where(and(eq(mailExemplaires.dossierId, dossier.id), eq(mailExemplaires.disparu, false)));
  return dossier.chemin;
}

export async function creerLibelle(
  tx: Tx,
  o: {
    nom: string;
    fond: string | null;
    entrepriseId?: string | null | undefined;
    // Sans choix de la main, un client va sous « Clients », le reste sous « Autres ».
    sectionId?: string | undefined;
  },
): Promise<{ id: string }> {
  const nom = nomDeLibelle(o.nom);
  const boite = await verrouiller(tx);
  if (!boite) throw new NomRefuse('Votre boîte n’est pas encore copiée.');
  const la = await tx.select({ nom: mailLibelles.nom }).from(mailLibelles).where(deLaBoite(boite));
  if (la.some((l) => pareil(l.nom, nom))) throw new NomRefuse('Ce libellé existe déjà.');
  const id = randomUUID();
  const entrepriseId =
    o.entrepriseId === undefined
      ? (await entreprisesParNom(tx))(nom)
      : o.entrepriseId && (await connue(tx, o.entrepriseId))
        ? o.entrepriseId
        : null;
  const choisie = o.sectionId !== undefined && (await sectionConnue(tx, o.sectionId));
  await tx.insert(mailLibelles).values({
    id,
    instanceId: currentInstance,
    boiteId: boite.id,
    cle: (await reprendreDossier(tx, boite, nom)) ?? `${SANS_DOSSIER}${id}`,
    nom,
    fond: o.fond,
    entrepriseId,
    sectionId: choisie ? o.sectionId : entrepriseId && (await sectionDesClients(tx)),
  });
  return { id };
}

// Rend false si le libellé, l'entreprise ou la section n'existe pas ici.
export async function modifierLibelle(
  tx: Tx,
  id: string,
  o: RetoucheLibelle,
  maintenant = new Date(),
): Promise<boolean> {
  const boite = await verrouiller(tx);
  const la = boite ? await tx.select().from(mailLibelles).where(deLaBoite(boite)) : [];
  const lui = la.find((l) => l.id === id);
  if (!lui || (o.entrepriseId && !(await connue(tx, o.entrepriseId)))) return false;
  if (o.sectionId && !(await sectionConnue(tx, o.sectionId))) return false;
  if (o.nom !== undefined) {
    const nom = nomDeLibelle(o.nom);
    if (nom !== lui.nom) {
      if (nom.toLowerCase().startsWith(`${lui.nom.toLowerCase()}/`))
        throw new NomRefuse('Un libellé ne se range pas dans lui-même.');
      const suivent = la.filter((l) => l.id === id || l.nom.startsWith(`${lui.nom}/`));
      const autres = la.filter((l) => !suivent.includes(l));
      const nouveaux = suivent.map((l) => ({ id: l.id, nom: nom + l.nom.slice(lui.nom.length) }));
      if (nouveaux.some((n) => autres.some((l) => pareil(l.nom, n.nom))))
        throw new NomRefuse('Ce libellé existe déjà.');
      for (const n of nouveaux)
        await tx
          .update(mailLibelles)
          .set({ nom: n.nom, aPousserAt: maintenant, updatedAt: maintenant })
          .where(eq(mailLibelles.id, n.id));
    }
  }
  await tx
    .update(mailLibelles)
    .set({
      ...(o.fond === undefined ? {} : { fond: o.fond, encre: null }),
      ...(o.entrepriseId === undefined ? {} : { entrepriseId: o.entrepriseId }),
      ...(o.sectionId === undefined ? {} : { sectionId: o.sectionId }),
      updatedAt: maintenant,
    })
    .where(eq(mailLibelles.id, id));
  return true;
}

// Ses mails restent, dans l'OS comme dans leur dossier au téléphone.
export async function supprimerLibelle(tx: Tx, id: string): Promise<boolean> {
  const boite = await verrouiller(tx);
  if (!boite) return false;
  const [retire] = await tx
    .delete(mailLibelles)
    .where(and(deLaBoite(boite), eq(mailLibelles.id, id)))
    .returning({ cle: mailLibelles.cle });
  if (!retire) return false;
  await tx
    .update(mailDossiers)
    .set({ oublie: true, usage: 'aucun' })
    .where(
      and(
        eq(mailDossiers.instanceId, currentInstance),
        eq(mailDossiers.boiteId, boite.id),
        eq(mailDossiers.chemin, retire.cle),
      ),
    );
  return true;
}
