import type { DecisionTri, SujetVue, TypeSujet } from '../../../api.js';
import { enTete } from '../textes.js';

// Toutes les règles de l'écran Inbox, sans React : ce qu'est une entrée, ce qu'elle attend, où elle
// se range. Les jours sont ceux de Paris.

export type Nature = 'rdv' | 'mails' | 'produire' | 'linkedin' | 'partenaire' | 'valider' | 'note';
export type VueInbox =
  | 'decider'
  | 'suivis'
  | 'attente'
  | 'traitees'
  | 'claude'
  | `n:${Nature}`
  | `e:${string}`
  | `i:${string}`;
export type OrdreInbox = 'echeance' | 'arrivee';
export type Groupe = { titre: string | null; lignes: SujetVue[] };
// Ce que Claude propose et qui se valide d'un geste ; `repondre` et `a_voir` restent dans la liste.
export type DecisionRangeable = Extract<DecisionTri, 'tache' | 'classer' | 'doublon'>;

export const VUES: { vue: VueInbox; icone: string; nom: string }[] = [
  { vue: 'decider', icone: 'list', nom: 'À décider' },
  { vue: 'suivis', icone: 'star', nom: 'Suivis' },
  { vue: 'attente', icone: 'clock', nom: 'En attente' },
  { vue: 'traitees', icone: 'check', nom: 'Traitées' },
  { vue: 'claude', icone: 'wand', nom: 'Faites par Claude' },
];
export const NATURES: { nature: Nature; icone: string; nom: string }[] = [
  { nature: 'rdv', icone: 'camera', nom: 'Rendez-vous' },
  { nature: 'mails', icone: 'send', nom: 'Mails à envoyer' },
  { nature: 'produire', icone: 'file', nom: 'À produire' },
  { nature: 'linkedin', icone: 'users', nom: 'LinkedIn' },
  { nature: 'partenaire', icone: 'repondre', nom: 'Partenaires' },
  { nature: 'valider', icone: 'check', nom: 'À valider' },
  { nature: 'note', icone: 'flag', nom: 'Notes' },
];
export const RANGEMENTS: Record<DecisionRangeable, { icone: string; nom: string }> = {
  tache: { icone: 'tache', nom: 'Créer une tâche' },
  classer: { icone: 'archive', nom: 'Classer sans suite' },
  doublon: { icone: 'copier', nom: 'Retirer le doublon' },
};

const TYPES: Record<TypeSujet, [icone: string, nom: string]> = {
  mail_a_repondre: ['send', 'Mail à répondre'],
  brouillon_non_envoye: ['edit', 'Brouillon non envoyé'],
  devis: ['file', 'Devis à produire'],
  diagnostic: ['chart', 'Diagnostic à produire'],
  compte_rendu: ['edit', 'Compte rendu à écrire'],
  a_valider: ['check', 'Proposition à valider'],
  autre: ['flag', 'Note'],
};
// Icône et nom d'une entrée, plus précis que sa nature.
export function genre(s: SujetVue): { icone: string; nom: string } {
  if (s.origine === 'linkedin') return { icone: 'users', nom: 'Message LinkedIn' };
  if (s.type === 'mail_a_repondre' && s.origine === 'partenaire')
    return { icone: 'repondre', nom: 'Question d’un partenaire' };
  if (s.type === 'autre' && s.origine === 'partenaire')
    return { icone: 'repondre', nom: 'Demande d’un partenaire' };
  if (s.compteRenduPrepare?.dossier) return { icone: 'camera', nom: 'Suite de visio' };
  if (s.type === 'autre' && s.reunion) return { icone: 'mic', nom: 'Réunion enregistrée' };
  const [icone, nom] = TYPES[s.type];
  return { icone, nom };
}

export function nature(s: SujetVue): Nature {
  if (s.type === 'a_valider') return 'valider';
  if (s.type === 'compte_rendu' || s.reunion) return 'rdv';
  if (s.origine === 'linkedin') return 'linkedin';
  if (s.type === 'devis' || s.type === 'diagnostic') return 'produire';
  if (s.origine === 'partenaire') return 'partenaire';
  return s.type === 'autre' ? 'note' : 'mails';
}

const rangeable = (d: DecisionTri): d is DecisionRangeable => d in RANGEMENTS;
// Ce que Claude propose de ranger. Ce que le pilote a commencé, réponse copiée ou texte en cours, ne
// se range plus sans lui.
export const proposition = (s: SujetVue): DecisionRangeable | null =>
  s.type !== 'a_valider' && !s.reponseCopieeLe && !s.brouillon && s.tri && rangeable(s.tri.decision)
    ? s.tri.decision
    : null;

export function attendu(s: SujetVue): { texte: string; pret: boolean } {
  const pret = (texte: string) => ({ texte, pret: true });
  const afaire = (texte: string) => ({ texte, pret: false });
  if (s.type === 'a_valider') return pret('Valider ou écarter');
  if (s.reponseCopieeLe) return pret('Confirmer l’envoi');
  const p = proposition(s);
  if (p) return pret(RANGEMENTS[p].nom);
  if (s.reponsePreparee)
    return pret(nature(s) === 'mails' ? 'Relire et envoyer' : 'Relire la réponse');
  if (s.livreBlanc) return pret('Envoyer le livre blanc');
  if (s.compteRenduPrepare)
    return pret(s.compteRenduPrepare.dossier ? 'Choisir les suites' : 'Relire et ranger');
  if (s.brouillon) return afaire('Brouillon commencé');
  if (s.type === 'compte_rendu') return afaire('À écrire');
  if (s.messageALire) return afaire('À lire sur LinkedIn');
  if (s.type === 'mail_a_repondre') return afaire('À répondre');
  if (s.type === 'brouillon_non_envoye') return afaire('À envoyer');
  if (s.type === 'devis' || s.type === 'diagnostic') return afaire('À produire');
  return afaire('À traiter');
}

const PROVENANCES: Record<SujetVue['origine'], string> = {
  messagerie: 'Mail',
  agenda: 'Agenda',
  cerveau: 'Second cerveau',
  os: 'OS',
  site: 'Site web',
  'test-vma': 'Test de VMA',
  wispr: 'Wispr Flow',
  partenaire: 'Partenaire',
  linkedin: 'LinkedIn',
};
export const provenance = (s: SujetVue): string => {
  if (s.type === 'compte_rendu' && s.origine === 'os') return 'Visio enregistrée';
  if (s.type === 'compte_rendu' && s.origine === 'agenda') return 'Réunion de l’agenda';
  return PROVENANCES[s.origine];
};
// La personne ou la société, puis chez qui, ou d'où l'entrée vient.
export function qui(s: SujetVue, slug: string): [nom: string, sous: string] {
  const chez = s.instance.slug !== slug ? s.instance.nom : null;
  if (s.contact) return [s.contact.nom, s.entreprise?.nom ?? chez ?? provenance(s)];
  if (s.entreprise) return [s.entreprise.nom, chez ?? provenance(s)];
  return chez ? [chez, provenance(s)] : ['Sans client', provenance(s)];
}
// Pour les messages : « Camille Exemple : classée sans suite. »
export const nommee = (s: SujetVue): string =>
  s.contact?.nom ?? s.entreprise?.nom ?? `« ${s.titre} »`;
export const inchangee = (s: SujetVue, raison: string) =>
  `${enTete(nommee(s))} : rien n’a changé. ${raison}`;

/* ---------- Jours ---------- */

const PARIS = 'Europe/Paris';
export const jourParis = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: PARIS });
const UN_JOUR = 86_400_000;
const rangDuJour = (d: Date) => Date.parse(`${jourParis(d)}T00:00:00Z`) / UN_JOUR;
export const ecart = (iso: string, maintenant: Date) =>
  rangDuJour(new Date(iso)) - rangDuJour(maintenant);
// 0 le dimanche, 1 le lundi.
const jourSemaine = (d: Date) => new Date(`${jourParis(d)}T00:00:00Z`).getUTCDay();

// L'instant où il est `heure` à Paris, `jours` jours après aujourd'hui.
export function aParis(jour: string, heure: number): Date {
  const vise = Date.parse(`${jour}T${String(heure).padStart(2, '0')}:00:00Z`);
  const lu = Date.parse(
    `${new Date(vise).toLocaleString('sv-SE', { timeZone: PARIS }).replace(' ', 'T')}Z`,
  );
  return new Date(vise - (lu - vise));
}
// Le jour, « 2027-01-08 », qui vient `jours` jours après.
export const jourPlus = (maintenant: Date, jours: number) =>
  new Date((rangDuJour(maintenant) + jours) * UN_JOUR).toISOString().slice(0, 10);
// Une échéance se garde à midi : le même jour partout.
export const echeanceDuJour = (jour: string) => aParis(jour, 12).toISOString();

const jourCourt = (iso: string, maintenant: Date) => {
  const loin = Math.abs(ecart(iso, maintenant)) > 300;
  return new Date(iso)
    .toLocaleDateString('fr-FR', {
      timeZone: PARIS,
      day: 'numeric',
      month: 'short',
      ...(loin ? { year: 'numeric' } : {}),
    })
    .replace(/^1 /, '1er ');
};
const nomDuJour = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { timeZone: PARIS, weekday: 'long' });

export type Echeance = { texte: string; ton: '' | 'proche' | 'retard' };
export function echeance(s: SujetVue, groupe: string | null, maintenant: Date): Echeance {
  if (!s.echeance) return { texte: '', ton: '' };
  const n = ecart(s.echeance, maintenant);
  if (n < 0) return { texte: `${-n} jour${n < -1 ? 's' : ''} de retard`, ton: 'retard' };
  if (n === 0) return { texte: groupe === 'Aujourd’hui' ? '' : 'Aujourd’hui', ton: 'proche' };
  if (n === 1) return { texte: 'Demain', ton: '' };
  return {
    texte: n < 7 ? enTete(nomDuJour(s.echeance)) : jourCourt(s.echeance, maintenant),
    ton: '',
  };
}
// « demain », « jeudi », « le 12 janv. »
export function jourDit(iso: string, maintenant: Date): string {
  const n = ecart(iso, maintenant);
  if (n === 0) return 'aujourd’hui';
  if (n === 1) return 'demain';
  return n > 1 && n < 7 ? nomDuJour(iso) : `le ${jourCourt(iso, maintenant)}`;
}
export const pourQuand = (iso: string, maintenant: Date) => `pour ${jourDit(iso, maintenant)}`;
// « demain à 8 h »
export function quandRevient(iso: string, maintenant: Date): string {
  const heure = new Date(iso)
    .toLocaleTimeString('fr-FR', { timeZone: PARIS, hour: 'numeric', minute: '2-digit' })
    .replace(/^0?(\d+):00$/, '$1\u00a0h')
    .replace(/^0?(\d+):(\d+)$/, '$1\u00a0h\u00a0$2');
  return `${jourDit(iso, maintenant)} à ${heure}`;
}
// Mise en attente au-delà de ce qui est promis.
export const apresPromesse = (retour: string | Date, echeanceIso: string | null) =>
  echeanceIso !== null && jourParis(new Date(retour)) > jourParis(new Date(echeanceIso));

export function retours(maintenant: Date): { nom: string; aide: string; date: Date }[] {
  const heure = Number(
    maintenant.toLocaleString('fr-FR', { timeZone: PARIS, hour: '2-digit' }).replace(/\D/g, ''),
  );
  const lundi = (8 - jourSemaine(maintenant)) % 7 || 7;
  const a8h = (nom: string, jours: number) => {
    const date = aParis(jourPlus(maintenant, jours), 8);
    const jour =
      nom === 'Demain' ? nomDuJour(date.toISOString()) : jourCourt(date.toISOString(), maintenant);
    return { nom, aide: `${enTete(jour)}, 8\u00a0h`, date };
  };
  return [
    ...(heure < 13
      ? [{ nom: 'Cet après-midi', aide: '14\u00a0h', date: aParis(jourPlus(maintenant, 0), 14) }]
      : []),
    a8h('Demain', 1),
    ...(lundi > 1 ? [a8h('Lundi', lundi)] : []),
  ];
}

/* ---------- Vues ---------- */

export const enAttente = (s: SujetVue, maintenant = new Date()) =>
  s.revientLe !== null && Date.parse(s.revientLe) > maintenant.getTime();
export const aRanger = (l: SujetVue[], maintenant = new Date()) =>
  l.filter((s) => proposition(s) && !enAttente(s, maintenant));

const TRANCHES = ['En retard', 'Aujourd’hui', 'Cette semaine', 'Plus tard', 'Sans date'];
function tranche(s: SujetVue, maintenant: Date): number {
  if (!s.echeance) return 4;
  const n = ecart(s.echeance, maintenant);
  if (n <= 0) return n < 0 ? 0 : 1;
  // Jusqu'au dimanche compris.
  return n <= (7 - jourSemaine(maintenant)) % 7 ? 2 : 3;
}
const parArrivee = (a: SujetVue, b: SujetVue) => b.recuLe.localeCompare(a.recuLe);
const parRetour = (a: SujetVue, b: SujetVue) =>
  Date.parse(a.revientLe ?? '') - Date.parse(b.revientLe ?? '');
const parUrgence = (maintenant: Date) => (a: SujetVue, b: SujetVue) =>
  (a.echeance && b.echeance ? ecart(a.echeance, maintenant) - ecart(b.echeance, maintenant) : 0) ||
  Number(attendu(b).pret) - Number(attendu(a).pret) ||
  parArrivee(a, b);

const estDans = (s: SujetVue, vue: VueInbox): boolean => {
  if (vue === 'suivis') return s.suivi;
  const cle = vue.slice(2);
  if (vue.startsWith('n:')) return nature(s) === cle;
  if (vue.startsWith('i:')) return s.instance.slug === cle;
  return vue.startsWith('e:') && s.entreprise?.id === cle;
};

export function groupes(
  l: SujetVue[],
  vue: VueInbox,
  ordre: OrdreInbox,
  maintenant: Date,
): Groupe[] {
  if (vue === 'traitees' || vue === 'claude') return [];
  const attente = l.filter((s) => enAttente(s, maintenant)).sort(parRetour);
  const bandeau = aRanger(l, maintenant);
  const pris = new Set([...attente, ...bandeau].map((s) => s.id));
  const liste = l.filter((s) => !pris.has(s.id));
  const parTranche = (x: SujetVue[]): Groupe[] =>
    ordre === 'arrivee'
      ? [{ titre: 'Les plus récentes d’abord', lignes: [...x].sort(parArrivee) }]
      : TRANCHES.map((titre, i) => ({
          titre,
          lignes: x.filter((s) => tranche(s, maintenant) === i).sort(parUrgence(maintenant)),
        }));
  const dedans = (x: SujetVue[]) => x.filter((s) => estDans(s, vue));
  const g =
    vue === 'decider'
      ? parTranche(liste)
      : vue === 'attente'
        ? [{ titre: null, lignes: attente }]
        : [
            ...parTranche(dedans(liste)),
            { titre: 'Claude propose de ranger', lignes: dedans(bandeau) },
            { titre: 'En attente', lignes: dedans(attente) },
          ];
  return g.filter((x) => x.lignes.length > 0);
}

// Un client : un mandat vu depuis Mon activité, ou une entreprise de l'espace ouvert.
export const cleClient = (s: SujetVue, slug: string): VueInbox | null =>
  s.instance.slug !== slug ? `i:${s.instance.slug}` : s.entreprise ? `e:${s.entreprise.id}` : null;
export type Client = { cle: VueInbox; nom: string; couleur: string | null; n: number };
export function clients(l: SujetVue[], slug: string, maintenant = new Date()): Client[] {
  const vus = new Map<VueInbox, Client>();
  for (const s of l) {
    const cle = cleClient(s, slug);
    if (!cle) continue;
    const c = vus.get(cle) ?? {
      cle,
      nom: cle.startsWith('i:') ? s.instance.nom : s.entreprise!.nom,
      couleur: cle.startsWith('i:') ? s.instance.couleur : null,
      n: 0,
    };
    if (!enAttente(s, maintenant)) c.n += 1;
    vus.set(cle, c);
  }
  return [...vus.values()].sort((a, b) => b.n - a.n || a.nom.localeCompare(b.nom, 'fr'));
}

export function comptes(
  l: SujetVue[],
  maintenant = new Date(),
): Record<'decider' | 'suivis' | 'attente' | Nature, number> {
  const aDecider = l.filter((s) => !enAttente(s, maintenant));
  const parNature = Object.fromEntries(
    NATURES.map((n) => [n.nature, aDecider.filter((s) => nature(s) === n.nature).length]),
  ) as Record<Nature, number>;
  return {
    ...parNature,
    decider: aDecider.length,
    suivis: l.filter((s) => s.suivi).length,
    attente: l.length - aDecider.length,
  };
}

// Une adresse abîmée ouvre « À décider » plutôt qu'une erreur.
export const lireVueInbox = (v: string | null | undefined): VueInbox =>
  v &&
  (VUES.some((x) => x.vue === v) ||
    NATURES.some((n) => `n:${n.nature}` === v) ||
    /^[ei]:[\w-]+$/.test(v))
    ? (v as VueInbox)
    : 'decider';
