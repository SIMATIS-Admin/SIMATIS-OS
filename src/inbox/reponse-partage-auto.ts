import { and, eq } from 'drizzle-orm';
import { demander, type Operation, type Resultat } from '../cerveau/file.js';
import type { Executor } from '../db.js';
import { currentInstance } from '../db/columns.js';
import { withInstance } from '../db/context.js';
import type { Instance } from '../instances/schema.js';
import { questionDuRelais } from '../partenaires/echanges.js';
import { canWriteReal } from '../propositions/service.js';
import { deposerSujet } from './depot.js';
import { PREFIXE_PARTAGE, PREFIXE_RELAIS } from './questions-partenaire.js';
import { preparerReponse } from './reponse-preparee.js';
import { sujets } from './schema.js';
import { DepotRefuse, repondreMessagePartage, SujetRefuse } from './service.js';

export type ReponsePartage = {
  cle: string;
  sujet: string;
  texte: string;
  // Jugé par la routine : une question qui demande un fait, sans rien engager pour le pilote.
  informative: boolean;
  sources: string;
};

export type IssueReponsePartage =
  { statut: 'envoyee' } | { statut: 'preparee'; raison: string } | { statut: 'introuvable' };

// Le pilote a donné une autorisation permanente : à une question informative de l'espace partagé,
// l'agent répond seul puis le prévient par une entrée « Réponse envoyée ». Tout le reste, et tout
// envoi impossible (écritures réelles fermées, exécuteur injoignable), devient une réponse préparée
// que le pilote valide d'un clic dans « Répondre ».
export async function repondrePartage(
  db: Executor,
  instance: Instance,
  realWrites: boolean,
  r: ReponsePartage,
  demanderOperation: (op: Operation) => Promise<Resultat> = demander,
): Promise<IssueReponsePartage> {
  const relais = r.cle.startsWith(PREFIXE_RELAIS);
  if (!relais && !r.cle.startsWith(PREFIXE_PARTAGE)) return { statut: 'introuvable' };
  const [sujet] = await withInstance(db, instance.id, (tx) =>
    tx
      .select({ id: sujets.id })
      .from(sujets)
      .where(
        and(
          eq(sujets.instanceId, currentInstance),
          eq(sujets.source, 'routine'),
          eq(sujets.sourceId, r.cle),
          eq(sujets.statut, 'a_traiter'),
        ),
      ),
  );
  if (!sujet) return { statut: 'introuvable' };

  const preparer = async (raison: string): Promise<IssueReponsePartage> => {
    const fait = await withInstance(db, instance.id, (tx) =>
      preparerReponse(tx, r.cle, { objet: r.sujet, texte: r.texte }),
    );
    return fait.statut === 'enregistree'
      ? { statut: 'preparee', raison }
      : { statut: 'introuvable' };
  };
  if (!r.informative) return preparer('question qui demande l’avis ou la décision du pilote');
  if (instance.type !== 'propre' || !canWriteReal(instance, realWrites))
    return preparer('écritures réelles fermées : rien ne part sans le pilote');

  // L'autorisation du pilote vaut pour Christophe (Alpes IA), pas pour tout partenaire du relais.
  if (relais) {
    const q = await questionDuRelais(db, instance, r.cle.slice(PREFIXE_RELAIS.length));
    if (!q || !/alpes|alpia/i.test(q.partenaire.nom))
      return preparer('partenaire sans autorisation de réponse automatique');
  }

  try {
    await repondreMessagePartage(
      db,
      instance,
      sujet.id,
      { sujet: r.sujet, corps: r.texte },
      demanderOperation,
      realWrites,
      'agent',
    );
  } catch (error) {
    if (error instanceof DepotRefuse || error instanceof SujetRefuse)
      return preparer(`envoi impossible : ${error.message}`);
    throw error;
  }
  await withInstance(db, instance.id, (tx) =>
    deposerSujet(tx, {
      type: 'autre',
      titre: `Réponse envoyée : ${r.sujet}`,
      resume: `${r.texte}\n\nSources : ${r.sources}`,
      origine: 'os',
      source: 'os',
      sourceId: `reponse-auto:${r.cle}`,
      priorite: 2,
    }),
  );
  return { statut: 'envoyee' };
}
