import { messageLibre, type Client, type Enveloppe, type Message } from 'os-agents-relay';
import {
  assemblerInstantane,
  estMessagePlan,
  PROFIL_PLAN,
  type PartiePlan,
} from '../plan-action/miroir.js';
import type { ContenuPartage } from '../plan-action/partage-vue.js';

// Outil d'essai, jamais lancé par l'OS : un CRM de client fictif qui sait recevoir le plan d'action
// par le relais (profil plan/1, voir docs/PROFIL-PLAN-RELAIS.md) et répondre. Il montre ce que la
// brique client devra faire ; il n'a aucune donnée réelle.
export type CopiePlan = {
  planId: string;
  personne: string;
  publieLe: string;
  empreinte: string;
  contenu: ContenuPartage;
};

const cle = (planId: string, personne: string) => `${planId}|${personne}`;
const donnees = (m: Message): Record<string, unknown> | null => {
  const part = m.parts.find((p) => p.kind === 'data');
  return part && part.kind === 'data' ? part.data : null;
};

export function creerFauxCrm({
  client,
  connexion,
  maintenant = () => new Date(),
}: {
  client: Client;
  connexion: string;
  maintenant?: () => Date;
}) {
  const copies = new Map<string, CopiePlan>();
  const enCours = new Map<string, PartiePlan[]>();
  const journal: string[] = [];
  let numero = 0;
  const noter = (ligne: string) => {
    journal.unshift(`${maintenant().toISOString().slice(11, 19)} · ${ligne}`);
    journal.length = Math.min(journal.length, 30);
  };

  const recevoir = (corps: Message) => {
    const d = donnees(corps);
    if (d?.['genre'] === 'retrait') {
      const supprime = copies.delete(cle(String(d['planId']), String(d['personne'])));
      noter(`Retrait reçu pour ${String(d['personne'])}${supprime ? ' : copie effacée' : ''}`);
      return;
    }
    if (d?.['genre'] !== 'plan') return;
    const partie = d as unknown as PartiePlan;
    const reunies = [...(enCours.get(partie.instantane) ?? []), partie];
    enCours.set(partie.instantane, reunies);
    if (reunies.length < partie.parties) return;
    enCours.delete(partie.instantane);
    const k = cle(partie.planId, partie.personne);
    const actuelle = copies.get(k);
    if (actuelle && actuelle.publieLe > partie.publieLe) {
      noter(`Instantané plus ancien ignoré pour ${partie.personne}`);
      return;
    }
    copies.set(k, {
      planId: partie.planId,
      personne: partie.personne,
      publieLe: partie.publieLe,
      empreinte: partie.empreinte,
      contenu: assemblerInstantane(reunies),
    });
    noter(`Plan reçu pour ${partie.personne} (${partie.parties} partie(s))`);
  };

  // Lit la boîte du relais, range ce qui est du profil plan, acquitte le tout. Rend le nombre de
  // messages du plan lus.
  async function relever(): Promise<number> {
    const { enveloppes } = await client.boite();
    let lus = 0;
    for (const e of enveloppes) {
      if (e.type !== 'message' || !estMessagePlan(e.corps as Message)) continue;
      recevoir(e.corps as Message);
      lus++;
    }
    if (enveloppes.length > 0) await client.acquitter(enveloppes.map((e: Enveloppe) => e.id));
    return lus;
  }

  async function envoyerRetour(donneesRetour: Record<string, unknown>, resume: string) {
    numero += 1;
    const corps = messageLibre({ type: 'info', sujet: 'Retour du plan', texte: resume });
    corps.parts.push({
      kind: 'data',
      data: {
        profil: PROFIL_PLAN,
        genre: 'retour',
        id: `essai-${Date.now().toString(36)}-${numero}`,
        recuLe: maintenant().toISOString(),
        ...donneesRetour,
      },
    });
    corps.metadata = { ...corps.metadata, profil: PROFIL_PLAN };
    await client.envoyer({ connexion, type: 'message', corps });
    noter(`Envoyé à l'OS : ${resume}`);
  }

  return {
    journal,
    relever,
    copie: (planId: string, personne: string) => copies.get(cle(planId, personne)),
    copiesList: () => [...copies.values()],
    signalerAvancement: (a: {
      planId: string;
      personne: string;
      actionId: string;
      statut: 'en_cours' | 'faite' | 'bloquee';
      avancement?: number;
    }) =>
      envoyerRetour(
        { ...a, type: 'avancement' },
        `Avancement : ${a.statut}${a.avancement === undefined ? '' : ` (${a.avancement} %)`}`,
      ),
    proposerDate: (a: {
      planId: string;
      personne: string;
      actionId: string;
      nouvelleFin: string;
      motif: string;
    }) => envoyerRetour({ ...a, type: 'proposition' }, `Proposition de fin au ${a.nouvelleFin}`),
  };
}

export type FauxCrm = ReturnType<typeof creerFauxCrm>;
