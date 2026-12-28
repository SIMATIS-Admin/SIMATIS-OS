// L'envoi d'une relance et ce qui le suit, hors de l'écran : un départ programmé va au bout même si
// le pilote a changé de page.
import {
  createTache,
  decider,
  envoyerMailRelanceProspection,
  marquerTacheFaite,
  updateTache,
} from './api.js';
import { dansJours, type ActionRelance, type Suite } from './aideRelance.js';

export type Relance = {
  // Une action d'un autre mandat s'écrit dans ce mandat, jamais dans l'espace affiché.
  espace: string;
  to: string;
  objet: string;
  corps: string;
  signatureId: string | null;
  // Conversation à laquelle répondre.
  fil: string | null;
  // Texte préparé par Claude, à ranger une fois le mail parti.
  propositionId: string | null;
  tacheIds: string[];
  suite: Suite;
  action: Pick<ActionRelance, 'entreprise' | 'contactId' | 'entrepriseId' | 'opportuniteId'>;
};
type Suivi = Omit<Relance, 'to' | 'objet' | 'corps' | 'signatureId' | 'fil'>;
export const A_VERIFIER =
  "L'OS n'a pas pu confirmer l'envoi. Regardez dans vos mails envoyés avant de recommencer.";
export type Issue =
  | { etat: 'parti'; simulation: boolean }
  // Écritures réelles fermées : rien n'est parti, la relance reste à faire.
  | { etat: 'ferme' }
  | { etat: 'refuse'; motif: string }
  // Personne ne sait si le mail est parti : à vérifier avant de recommencer.
  | { etat: 'incertain' }
  // Le mail est parti, mais pas ce qui devait suivre : il ne se renvoie jamais.
  | { etat: 'sans_suite'; motif: string };

// Seul un refus net de l'OS dit que rien n'est parti. Coupure ou panne en route : le mail a pu partir.
const refuse = (e: unknown) => {
  const { status } = e as { status?: unknown };
  return typeof status === 'number' && status < 500;
};
const motifDe = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const rangerBrouillon = async ({ espace, propositionId }: Suivi) => {
  if (propositionId) await decider(espace, propositionId, 'ecarter').catch(() => undefined);
};

export async function envoyerRelance(r: Relance): Promise<Issue> {
  try {
    const { simulation } = await envoyerMailRelanceProspection(r.espace, {
      to: r.to,
      objet: r.objet,
      corps: r.corps,
      signatureId: r.signatureId,
      mode: 'envoi',
      ...(r.fil ? { threadId: r.fil } : {}),
    });
    if (simulation) return { etat: 'ferme' };
  } catch (e) {
    return refuse(e) ? { etat: 'refuse', motif: motifDe(e) } : { etat: 'incertain' };
  }
  await rangerBrouillon(r);
  try {
    return { etat: 'parti', ...(await cloreRelance(r, { mailParti: true })) };
  } catch (e) {
    return { etat: 'sans_suite', motif: motifDe(e) };
  }
}

// L'action est faite : tâches closes, suite planifiée dans l'OS (jamais dans le CRM).
export async function cloreRelance(
  r: Suivi,
  { mailParti }: { mailParti: boolean },
): Promise<{ simulation: boolean }> {
  let simulation = false;
  for (const id of r.tacheIds) {
    const recu = await marquerTacheFaite(r.espace, id);
    if ((recu as { simulation?: boolean } | null)?.simulation === true) simulation = true;
  }
  if (r.suite.canal)
    await createTache(r.espace, {
      titre: `${r.suite.canal === 'appel' ? 'Rappeler' : 'Relancer par mail'} ${r.action.entreprise}`,
      type: r.suite.canal,
      echeance: dansJours(r.suite.jours).toISOString(),
      contactId: r.action.contactId,
      entrepriseId: r.action.entrepriseId,
      opportuniteId: r.action.opportuniteId,
      hubspot: false,
    });
  // Écrit ailleurs ou appelé : le texte préparé ne doit pas revenir plus tard. Après un envoi, il
  // est déjà rangé.
  if (!mailParti) await rangerBrouillon(r);
  return { simulation };
}

// Le CRM refuse de cocher la tâche, mais le mail est parti : elle se décale dans l'OS seul, pour que
// ce contact ne soit pas proposé de nouveau tout de suite.
export async function decalerRelance(r: Pick<Relance, 'espace' | 'tacheIds'>): Promise<void> {
  for (const id of r.tacheIds)
    await updateTache(r.espace, id, { echeance: dansJours(7).toISOString(), localSeul: true });
}
