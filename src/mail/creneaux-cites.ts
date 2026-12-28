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

function lire(ligne: string, reference: Date): CreneauCite | null {
  const texte = ligne
    .replace(/<[^>]*>/g, '')
    .replace(PUCE, '')
    .replace(/&nbsp;|\s/g, ' ')
    .replace(/ +/g, ' ')
    .trim();
  const m = CRENEAU.exec(texte);
  if (!m) return null;
  const [, jour = '', quantieme = '', mois = '', annee, heure = '', minute = '00'] = m;
  const jourSemaine = JOURS.indexOf(jour.toLowerCase());
  const n = MOIS.indexOf(mois.toLowerCase()) + 1;
  if (Number(heure) > 23 || Number(minute) > 59) return null;
  // Sans année écrite, le jour de la semaine la donne : il ne tombe à cette date qu'une année sur
  // les trois voisines.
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
  return debut ? { texte, debut } : null;
}

export function creneauxCites(mail: string, reference: Date): CreneauCite[] {
  return mail.split(SEPARATEURS).flatMap((ligne) => lire(ligne, reference) ?? []);
}

// Le premier créneau déjà passé, tel qu'il est écrit ; null quand le mail peut partir.
export const creneauPasse = (mail: string, maintenant: Date): string | null =>
  creneauxCites(mail, maintenant).find((c) => c.debut <= maintenant)?.texte ?? null;

export const REFUS_CRENEAU = 'Ce mail propose un créneau passé';
// Ce que l'OS répond au lieu d'envoyer un tel mail.
export const refusCreneauPasse = (mail: string, maintenant: Date): string | null => {
  const passe = creneauPasse(mail, maintenant);
  return passe && `${REFUS_CRENEAU} : ${passe}.`;
};

// Chaque créneau du mail prend le libellé suivant ; ceux qui n'en ont plus perdent leur ligne.
export function remplacerCreneaux(
  mail: string,
  libelles: string[],
  reference = new Date(),
): string {
  const morceaux = mail.split(SEPARATEURS);
  const nouveaux = [...libelles];
  for (const [i, ligne] of morceaux.entries()) {
    if (!lire(ligne, reference)) continue;
    const libelle = nouveaux.shift();
    if (libelle) {
      morceaux[i] = `${PUCE.exec(ligne)?.[0] ?? ''}${libelle}`;
      continue;
    }
    morceaux[i] = '';
    const avant = morceaux[i - 1] ?? '';
    const apres = morceaux[i + 1] ?? '';
    if (/^<(li|p|div)\b/i.test(avant) && /^<\/(li|p|div)/i.test(apres)) morceaux[i - 1] = '';
    if (apres) morceaux[i + 1] = '';
  }
  return morceaux.join('');
}
