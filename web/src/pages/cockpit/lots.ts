// Ce que l'écran propose, en deux listes : ce que Claude ou l'OS a déjà préparé et qu'il reste à
// valider, et ce que le pilote fait lui-même. Fonctions pures.
import type { AttenteCockpit, CandidatCockpit, NatureEntree, SelectionCockpit } from '../../api.js';
import { adresseMails, adresseOnglet } from '../messages/onglets.js';

export const PRIORITES_MAX = 5;
const MINUTES_MAIL = 5;
const MINUTES_ENTREE = 5;
// Une entrée dont Claude propose déjà le rangement s'acquitte en un geste.
const MINUTES_PROPOSEE = 1;
const NATURES_MAX = 3;

export type Lot = {
  id: string;
  genre: 'relances' | 'campagne' | 'mails' | 'inbox';
  icone: string;
  titre: string;
  detail: string;
  minutes: number;
  // Écran où il se traite.
  lien: string;
  taches: CandidatCockpit[];
};

// Les mails d'un même espace, sur une seule ligne. Ceux qui ne visent personne de connu ont la leur :
// la feuille de relance ne saurait pas les écrire.
export type Mails = {
  genre: 'mails';
  mail: 'relance' | 'autre';
  id: string;
  espace: string;
  taches: CandidatCockpit[];
  // Une personne citée par deux tâches ne reçoit qu'un mail : elle compte une fois, son temps aussi.
  personnes: number;
  minutes: number;
};
export type LigneCockpit = CandidatCockpit | Mails;

export const personneDe = (c: CandidatCockpit) => c.personne ?? c.id;

// La page où l'on écrit : les relances prêtes, les contacts d'un espace, ou une seule tâche.
const CONTACTS = 'contacts-';
const adresseEnchainer = (slug: string, lot: string) => `#/${slug}/cockpit/enchainer/${lot}`;
export function adresseDe(slug: string, l: LigneCockpit): string | null {
  if (l.genre === 'mails')
    return l.mail === 'relance' ? adresseEnchainer(slug, `${CONTACTS}${l.espace}`) : null;
  const sEcrit = l.mail === 'relance' || l.mail === 'prete' || l.mail === 'attendue';
  return sEcrit || l.appel || l.ecrire ? adresseEnchainer(slug, l.sourceId) : null;
}
// Un mail répond à toutes les tâches de la personne, même ouvert depuis l'une d'elles. Celle en
// cours a quitté les listes, mais elle en fait partie.
export function tachesDuLot(
  lot: string,
  { candidats, enCours }: { candidats: CandidatCockpit[]; enCours: CandidatCockpit | null },
): CandidatCockpit[] {
  const memePersonne = (a: CandidatCockpit, b: CandidatCockpit) =>
    a.espace === b.espace && personneDe(a) === personneDe(b);
  const toutes = enCours ? [enCours, ...candidats] : candidats;
  const seule = toutes.find((c) => c.sourceId === lot);
  if (seule)
    return seule.mail
      ? toutes.filter((c) => c.mail === seule.mail && memePersonne(c, seule))
      : [seule];
  const taches = candidats.filter((c) =>
    lot === 'relances'
      ? c.mail === 'prete'
      : c.mail === 'relance' && lot === `${CONTACTS}${c.espace}`,
  );
  return enCours?.mail && taches.some((c) => memePersonne(c, enCours))
    ? [enCours, ...taches]
    : taches;
}

const compter = (taches: CandidatCockpit[]) => {
  const vues = new Set<string>();
  let minutes = 0;
  for (const c of taches) {
    const cle = `${c.espace}:${personneDe(c)}`;
    if (vues.has(cle)) continue;
    vues.add(cle);
    minutes += c.minutes;
  }
  return { personnes: vues.size, minutes };
};
const s = (n: number) => (n > 1 ? 's' : '');
const enumerer = (mots: string[]) =>
  mots.length > 1 ? `${mots.slice(0, -1).join(', ')} et ${mots.at(-1)}` : (mots[0] ?? '');

const NATURES: Record<Exclude<NatureEntree, 'autre'>, [string, string]> = {
  visio: ['visio enregistrée', 'visios enregistrées'],
  linkedin: ['message LinkedIn', 'messages LinkedIn'],
  test: ['Test de VMA', 'Tests de VMA'],
  mail_a_repondre: ['réponse à préparer', 'réponses à préparer'],
  devis: ['devis à préparer', 'devis à préparer'],
  diagnostic: ['diagnostic à préparer', 'diagnostics à préparer'],
  compte_rendu: ['compte rendu à écrire', 'comptes rendus à écrire'],
  brouillon_non_envoye: ['brouillon non envoyé', 'brouillons non envoyés'],
  a_valider: ['proposition à valider', 'propositions à valider'],
};

function detailInbox({ n, natures, proposees }: AttenteCockpit['inbox']) {
  const nommees = (Object.keys(NATURES) as (keyof typeof NATURES)[])
    .map((k) => ({ k, n: natures[k] ?? 0 }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, NATURES_MAX);
  const autres = n - nommees.reduce((total, x) => total + x.n, 0);
  const liste = enumerer([
    ...nommees.map((x) => `${x.n} ${NATURES[x.k][x.n > 1 ? 1 : 0]}`),
    ...(autres > 0
      ? [nommees.length > 0 ? `${autres} autre${s(autres)}` : `${autres} à lire`]
      : []),
  ]);
  if (proposees === 0) return liste;
  return `${liste}. ${proposees} ${proposees > 1 ? 'peuvent être rangées' : 'peut être rangée'} tout de suite.`;
}

export function lots(
  candidats: CandidatCockpit[],
  { inbox, mails }: AttenteCockpit,
  {
    slug,
    dansBoite,
    nomEspace,
  }: { slug: string; dansBoite: string; nomEspace: (slug: string) => string },
): Lot[] {
  const liste: Lot[] = [];
  const pretes = candidats.filter((c) => c.mail === 'prete');
  if (pretes.length > 0) {
    const { personnes, minutes } = compter(pretes);
    liste.push({
      id: 'relances',
      genre: 'relances',
      icone: 'send',
      titre: `${personnes} relance${s(personnes)} à relire`,
      detail: enumerer([...new Set(pretes.map((c) => c.espace))].map(nomEspace)),
      minutes,
      lien: adresseEnchainer(slug, 'relances'),
      taches: pretes,
    });
  }
  const campagnes = candidats.filter((c) => c.mail === 'campagne');
  for (const campagne of new Set(campagnes.map((c) => c.campagne))) {
    const taches = campagnes.filter((c) => c.campagne === campagne);
    const [premiere] = taches;
    if (!premiere?.ecran) continue;
    const { espace, ecran } = premiere;
    const { personnes, minutes } = compter(taches);
    liste.push({
      id: `campagne:${campagne}`,
      genre: 'campagne',
      icone: 'users',
      titre: `${personnes} relance${s(personnes)} de campagne à relire`,
      detail: nomEspace(espace),
      minutes,
      lien: ecran,
      taches,
    });
  }
  if (mails.n > 0) {
    const autres = mails.n - mails.noms.length;
    // Moins de noms que le serveur n'en donne : tout le monde y est, avec plusieurs mails chacun.
    const reste = mails.noms.length < 3 ? 0 : autres;
    liste.push({
      id: 'mails',
      genre: 'mails',
      icone: 'mail',
      titre: `${mails.n} mail${s(mails.n)} à répondre`,
      detail: enumerer([
        ...mails.noms,
        ...(reste > 0 ? [`${reste} autre${s(reste)} mail${s(reste)}`] : []),
      ]),
      minutes: mails.n * MINUTES_MAIL,
      lien: adresseMails(slug),
      taches: [],
    });
  }
  if (inbox.n > 0)
    liste.push({
      id: 'inbox',
      genre: 'inbox',
      icone: 'inbox',
      titre: `${inbox.n} entrée${s(inbox.n)} ${dansBoite}`,
      detail: detailInbox(inbox),
      minutes: (inbox.n - inbox.proposees) * MINUTES_ENTREE + inbox.proposees * MINUTES_PROPOSEE,
      lien: adresseOnglet(slug, 'inbox'),
      taches: [],
    });
  return liste;
}

export function aFaire(candidats: CandidatCockpit[]): {
  priorites: LigneCockpit[];
  plusTard: LigneCockpit[];
} {
  const lignes: LigneCockpit[] = [];
  const groupes = new Map<string, Mails>();
  for (const c of candidats) {
    // Les entrées de l'Inbox et les mails déjà rédigés ont leur lot ; Claude écrira les autres.
    if (c.genre === 'sujet') continue;
    if (c.mail !== 'relance' && c.mail !== 'autre') {
      if (!c.mail) lignes.push(c);
      continue;
    }
    const id = `mails:${c.mail}:${c.espace}`;
    let groupe = groupes.get(id);
    if (!groupe) {
      groupe = {
        genre: 'mails',
        mail: c.mail,
        id,
        espace: c.espace,
        taches: [],
        personnes: 0,
        minutes: 0,
      };
      groupes.set(id, groupe);
      lignes.push(groupe);
    }
    groupe.taches.push(c);
    Object.assign(groupe, compter(groupe.taches));
  }
  // Un mail seul n'a rien à regrouper : il garde son titre et ses gestes.
  const allegees = lignes.map((l) =>
    l.genre === 'mails' && l.taches.length === 1 ? (l.taches[0] ?? l) : l,
  );
  return {
    priorites: allegees.slice(0, PRIORITES_MAX),
    plusTard: allegees.slice(PRIORITES_MAX),
  };
}

export type APreparer = {
  espace: string;
  n: number;
  max: number;
  // `plein` : Claude attend que les relances prêtes soient relues.
  etat: 'en_cours' | 'demandee' | 'plein' | 'possible';
};

// Les relances que Claude doit encore écrire, espace par espace.
export function aPreparer(
  candidats: CandidatCockpit[],
  relances: SelectionCockpit['relances'],
): APreparer[] {
  return Object.entries(relances).flatMap(([espace, { max, preparation }]) => {
    const nombre = (mail: CandidatCockpit['mail']) =>
      compter(candidats.filter((c) => c.espace === espace && c.mail === mail)).personnes;
    const n = nombre('attendue');
    if (n === 0) return [];
    return [
      { espace, n, max, etat: preparation ?? (nombre('prete') >= max ? 'plein' : 'possible') },
    ];
  });
}

export const titreLigne = (l: LigneCockpit) => {
  if (l.genre !== 'mails') return l.titre;
  const n = `${l.personnes} ${l.mail === 'relance' ? 'contact' : 'mail'}${s(l.personnes)}`;
  return `${l.mail === 'relance' ? 'Relancer' : 'Traiter'} ${n}`;
};

const FINI: Record<Lot['genre'], string> = {
  relances: 'Relances relues',
  campagne: 'Campagne relue',
  mails: 'Mails à jour',
  inbox: 'Inbox à jour',
};
// Lots vus depuis l'ouverture de l'OS, pour le jour `cle` : le pilote en revient par un autre écran.
let vus: { cle: string; genres: Map<string, Lot['genre']> } = { cle: '', genres: new Map() };

// Ce que le pilote a fini de valider aujourd'hui.
export function lotsFinis(cle: string, lots: Pick<Lot, 'id' | 'genre'>[]): string[] {
  if (vus.cle !== cle) vus = { cle, genres: new Map() };
  for (const l of lots) vus.genres.set(l.id, l.genre);
  const restants = new Set(lots.map((l) => l.id));
  const finis = [...vus.genres].filter(([id]) => !restants.has(id)).map(([, genre]) => genre);
  const campagnes = finis.filter((g) => g === 'campagne').length;
  return [...new Set(finis)].map((g) =>
    g === 'campagne' && campagnes > 1 ? `${campagnes} campagnes relues` : FINI[g],
  );
}
