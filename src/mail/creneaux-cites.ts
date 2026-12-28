import { zoned } from '../connecteurs/google/creneaux.js';

// Les créneaux qu'un mail propose. Un mail relu tard propose des dates passées : l'OS doit les
// reconnaître pour refuser l'envoi et les renouveler, sans toucher au reste du texte.

const FUSEAU = 'Europe/Paris';
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MOIS = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
];

// Le mail est coupé en lignes ; les séparateurs sont gardés pour pouvoir le recomposer.
const SEPARATEURS = /(<\/?(?:p|div|li|ul|ol|br|tr|td|h[1-6])\b[^>]*>|\n)/i;
const PUCE = /^(?:\s|&nbsp;)*(?:[•*–-](?:\s|&nbsp;)*)?/;
// La ligne ne contient que le créneau : une date au milieu d'une phrase raconte, elle ne propose pas.
const CRENEAU = new RegExp(
  `^(${JOURS.join('|')}) (\\d{1,2})(?:er)? (${MOIS.join('|')})(?: (\\d{4}))?(?:,| à|,? –|,? -)? ?(\\d{1,2}) ?[h:] ?(\\d{2})? ?[.,;]?$`,
  'i',
);

const HEURE = '\\d{1,2} ?(?:h|:|heures?) ?(?:\\d{2})?';
// Pour refuser un envoi, il faut aussi reconnaître les façons courantes d'habiller un créneau : « Le
// mardi 22 décembre à 15h ou 16h (visio) ? ». La suite reste une liste fermée, sinon une phrase qui
// commence par une date passerait pour une proposition.
const CRENEAU_LARGE = new RegExp(
  `^(?:\\d{1,2} ?[.)] ?)?(?:(?:soit|ou|et|puis|le) )*(${JOURS.join('|')}) (\\d{1,2})(?:er)? (${MOIS.join('|')})(?: (\\d{4}))?` +
    `(?:[ ,–-]|à|de|dès|vers|entre)* ?(\\d{1,2}) ?(?:h|:|heures?) ?(\\d{2})?` +
    `(?: ?(?:[.,;:?!–-]|ou|et|à|${HEURE}|\\([^)]{1,60}\\)|en visio|par téléphone|au téléphone|sur place))*$`,
  'i',
);

export type CreneauCite = { texte: string; debut: Date };

export function libelleCreneau(debut: Date): string {
  const t = debut.toLocaleString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: FUSEAU,
  });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const pad = (n: number) => String(n).padStart(2, '0');
const DEMI_ANNEE_MS = 183 * 86_400_000;

const ENTITES: Record<string, string> = {
  nbsp: ' ',
  eacute: 'é',
  ucirc: 'û',
  agrave: 'à',
  egrave: 'è',
  ndash: '–',
  Eacute: 'É',
};

const texteDe = (ligne: string) =>
  ligne
    .replace(/<[^>]*>/g, '')
    .replace(/&(\w+);/g, (entite, nom: string) => ENTITES[nom] ?? entite)
    .replace(PUCE, '')
    .replace(/\s+/g, ' ')
    .trim();

// `debut` est null quand le jour de la semaine ne tombe pas à cette date.
type Lecture = { texte: string; debut: Date | null };

function lire(ligne: string, reference: Date, motif: RegExp): Lecture | null {
  const texte = texteDe(ligne);
  const m = motif.exec(texte);
  if (!m) return null;
  const [, jour = '', quantieme = '', mois = '', annee, heure = '', minute = '00'] = m;
  const jourSemaine = JOURS.indexOf(jour.toLowerCase());
  const n = MOIS.indexOf(mois.toLowerCase()) + 1;
  if (Number(heure) > 23 || Number(minute) > 59) return null;
  // Sans année écrite, le jour de la semaine la donne : il ne tombe à cette date qu'une année sur
  // les trois voisines. Plus loin qu'une demi-année, c'est le jour écrit qui est faux.
  const annees = annee
    ? [Number(annee)]
    : [-1, 0, 1].map((ecart) => reference.getUTCFullYear() + ecart);
  const debuts = annees.flatMap((a) => {
    const midi = new Date(Date.UTC(a, n - 1, Number(quantieme), 12));
    return midi.getUTCMonth() === n - 1 && midi.getUTCDay() === jourSemaine
      ? [
          zoned(
            `${a}-${pad(n)}-${pad(Number(quantieme))}`,
            `${pad(Number(heure))}:${minute}`,
            FUSEAU,
          ),
        ]
      : [];
  });
  const ecart = (d: Date) => Math.abs(d.getTime() - reference.getTime());
  const [debut] = debuts.sort((a, b) => ecart(a) - ecart(b));
  return { texte, debut: debut && (annee || ecart(debut) < DEMI_ANNEE_MS) ? debut : null };
}

// Un créneau que l'OS saurait remplacer.
const creneauDe = (ligne: string, reference: Date): CreneauCite | null => {
  const lu = lire(ligne, reference, CRENEAU);
  return lu?.debut ? { texte: lu.texte, debut: lu.debut } : null;
};

export function creneauxCites(mail: string, reference: Date): CreneauCite[] {
  return mail.split(SEPARATEURS).flatMap((ligne) => creneauDe(ligne, reference) ?? []);
}

// Le premier créneau remplaçable déjà passé, tel qu'il est écrit.
export const creneauPasse = (mail: string, maintenant: Date): string | null =>
  creneauxCites(mail, maintenant).find((c) => c.debut <= maintenant)?.texte ?? null;

export const REFUS_CRENEAU = 'Ce mail propose un créneau passé';
// Ce que l'OS répond au lieu d'envoyer un tel mail ; null quand il peut partir.
export function refusCreneauPasse(mail: string, maintenant: Date): string | null {
  for (const ligne of mail.split(SEPARATEURS)) {
    const lu = lire(ligne, maintenant, CRENEAU_LARGE);
    if (lu && !lu.debut) return `Ce mail propose un jour qui n’existe pas : ${lu.texte}`;
    if (lu?.debut && lu.debut <= maintenant) return `${REFUS_CRENEAU} : ${lu.texte}.`;
  }
  return null;
}

// Chaque créneau passé du mail prend le premier libellé que le mail ne propose pas déjà ; ceux qui
// n'en ont plus perdent leur ligne. Un créneau encore à venir a pu être choisi par Marc : il reste.
export function remplacerCreneaux(mail: string, libelles: string[], maintenant: Date): string {
  const morceaux = mail.split(SEPARATEURS);
  const gardes = new Set(
    creneauxCites(mail, maintenant)
      .filter((c) => c.debut > maintenant)
      .map((c) => c.debut.getTime()),
  );
  const nouveaux = libelles.filter((l) => {
    const debut = creneauDe(l, maintenant)?.debut;
    return !debut || !gardes.has(debut.getTime());
  });
  for (const [i, ligne] of morceaux.entries()) {
    const lu = creneauDe(ligne, maintenant);
    if (!lu || lu.debut > maintenant) continue;
    const libelle = nouveaux.shift();
    if (libelle) {
      morceaux[i] = `${PUCE.exec(ligne)?.[0] ?? ''}${libelle}`;
      continue;
    }
    morceaux[i] = '';
    const avant = morceaux[i - 1] ?? '';
    const apres = morceaux[i + 1] ?? '';
    const saut = /^(?:<br\b.*|\n)$/i;
    if (/^<(li|p|div)\b/i.test(avant) && /^<\/(li|p|div)/i.test(apres)) {
      morceaux[i - 1] = '';
      morceaux[i + 1] = '';
    } else if (saut.test(avant)) morceaux[i - 1] = '';
    else if (saut.test(apres)) morceaux[i + 1] = '';
  }
  return morceaux.join('');
}
