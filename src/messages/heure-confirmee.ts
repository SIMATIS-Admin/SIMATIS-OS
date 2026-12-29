import { PARIS } from '../agenda/fuseau.js';
import { zoned } from '../connecteurs/google/creneaux.js';

// L'heure qu'un client accepte dans son mail : « jeudi à 10 h me convient ». Une erreur ferait créer un
// rendez-vous que personne n'a voulu : au moindre doute, rien n'est rendu.

const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MOIS = [
  ...['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin'],
  ...['juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'],
];
const JOUR_MS = 86_400_000;

// Tout se lit sans accents ni majuscules.
const aplatir = (texte: string) =>
  texte
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[^\S\n]+/g, ' ');

const PAS_UNE_HEURE = '(?!\\d| ?(?:h|:))';
const DATE = new RegExp(
  `\\b(?:(${JOURS.join('|')})\\b(?: (?:le )?(\\d{1,2})(?:er)?${PAS_UNE_HEURE})?` +
    `|le (\\d{1,2})(?:er)?${PAS_UNE_HEURE}|(demain|aujourd'hui))` +
    `(?: (${MOIS.join('|')})\\b|/(\\d{1,2}))?(?:[ /](\\d{4})\\b)?`,
  'g',
);
const HEURE = /\b(\d{1,2}) ?(?:h(?:eures?)?\b ?(\d{2})?|h(\d{2})|: ?(\d{2}))(?!\d)/g;
const ENTRE = /^(?: |,|-|–|\b(?:a|vers|de|prochain|matin|apres-midi)\b)*$/;
const JUSQU_A = /\d ?(?:h(?:eures?)?(?: ?\d{2})?|: ?\d{2}) ?(?:a|-|–|jusqu'a) ?$/;

const COUPES =
  /(?<=[.!?;])\s+|\n\s*\n|,? (?=(?:mais|en revanche|par contre|cependant|toutefois)\b)/;
const POLITESSES: [RegExp, string][] = [
  [/\b(?:pas de|sans|aucun) (?:souci|probleme)s?\b/g, 'ok'],
  [/\bn'(?:hesitez|oubliez) pas\b/g, ''],
];
const REFUS =
  /\b(?:ne|pas|non|impossible|indisponible|peut-etre|sous reserve|a confirmer|annul\w*|report\w*|decal\w*|sauf|malheureusement|desolee?|helas|empech\w*|derni(?:er|ere)|hier|occupee?|conges?|deplacement|(?:suis|serai|sommes) (?:deja )?prise?s?)\b|\bn'/;
const DEMANDE =
  /\bsi\b|\b(?!rendez-)\w+-vous\b|\best-ce\b|\bvous (?:convien|va\b|irait|etes|seriez|arrange)|\bmerci de\b/;
const ACCORD = new RegExp(
  "\\b(?:convien\\w*|(?:me|nous) (?:va|vont)|ca va|c'est bon|bon pour|ok|okay|d'accord|parfait\\w*|entendu|note|notons|confirm(?:e|ee|ons)|valid(?:e|ee|ons)|retien\\w*|retenons|garde|bloque|disponibles?|dispo|libres?|avec plaisir|volontiers|va pour|partons|on (?:dit|part|se voit|se retrouve)|prefer\\w*|super|nickel|impeccable|je serai|nous serons)\\b" +
    `|(?:^|, ?)a (?:${JOURS.join('|')})\\b`,
);
const VAGUE = /\bprochaine?\b|\bsuivante?\b|\ben (?:huit|quinze)\b/;

type Horloge = { jour: string; semaine: number; minutes: number };
const horloge = (d: Date): Horloge => {
  const [jour = '', heure = ''] = d.toLocaleString('sv-SE', { timeZone: PARIS }).split(' ');
  const [h = 0, m = 0] = heure.split(':').map(Number);
  return { jour, semaine: new Date(`${jour}T12:00:00Z`).getUTCDay(), minutes: h * 60 + m };
};

type DateDite = {
  semaine: number | null;
  quantieme: number | null;
  mois: number | null;
  annee: number | null;
  // « demain » : dans un jour.
  dans: number | null;
  debut: number;
  fin: number;
};
const datesDites = (phrase: string): DateDite[] =>
  [...phrase.matchAll(DATE)].map((m) => {
    const [, semaine, q1, q2, relatif, mois, moisChiffre, annee] = m;
    return {
      semaine: semaine ? JOURS.indexOf(semaine) : null,
      quantieme: Number(q1 ?? q2) || null,
      mois: mois ? MOIS.indexOf(mois) + 1 : Number(moisChiffre) || null,
      annee: Number(annee) || null,
      // « après-demain » se lit comme demain : il n'est pas reconnu.
      dans:
        !relatif || phrase.slice(0, m.index).endsWith('apres-')
          ? null
          : Number(relatif === 'demain'),
      debut: m.index,
      fin: m.index + m[0].length,
    };
  });
type HeureDite = { minutes: number; debut: number };
const heuresDites = (phrase: string): HeureDite[] =>
  [...phrase.matchAll(HEURE)].flatMap((m) => {
    const minute = Number(m[2] ?? m[3] ?? m[4] ?? 0);
    // La fin de « de 10 h à 11 h » n'est pas une autre heure.
    if (JUSQU_A.test(phrase.slice(0, m.index))) return [];
    return [
      {
        minutes: Number(m[1]) > 23 || minute > 59 ? NaN : Number(m[1]) * 60 + minute,
        debut: m.index,
      },
    ];
  });

const colle = (d: DateDite, { jour, semaine }: Horloge) =>
  (d.semaine === null || d.semaine === semaine) &&
  (d.quantieme === null || d.quantieme === Number(jour.slice(8))) &&
  (d.mois === null || d.mois === Number(jour.slice(5, 7))) &&
  (d.annee === null || d.annee === Number(jour.slice(0, 4)));

// Le jour que cette date désigne pour qui écrit ce jour-là.
function jourDit(d: DateDite, ecrit: Horloge): string | null {
  const apres = (n: number) =>
    new Date(Date.parse(`${ecrit.jour}T12:00:00Z`) + n * JOUR_MS).toISOString().slice(0, 10);
  if (d.dans !== null) return apres(d.dans);
  // Écrit un lundi, « lundi » peut être aujourd'hui ou dans une semaine.
  if (d.quantieme === null && (d.semaine === null || d.semaine === ecrit.semaine)) return null;
  const loin = d.mois === null ? 31 : 200;
  for (let n = 0; n <= loin; n += 1) {
    const jour = apres(n);
    if (colle(d, { jour, semaine: new Date(`${jour}T12:00:00Z`).getUTCDay(), minutes: 0 }))
      return jour;
  }
  return null;
}

type Phrase = { texte: string; accord: boolean; demande: boolean };
const phrasesDe = (texte: string): Phrase[] =>
  aplatir(texte)
    .split(COUPES)
    .map((brute) => {
      const p = POLITESSES.reduce(
        (t, [de, vers]) => t.replace(de, vers),
        brute.replace(/\s+/g, ' '),
      );
      const morceaux = p.split(',');
      const gardes = /\?\s*$/.test(p)
        ? morceaux.slice(0, -1)
        : morceaux.filter((m) => !DEMANDE.test(m));
      const garde = gardes.join(',').trim();
      return {
        texte: REFUS.test(garde) ? '' : garde,
        accord: ACCORD.test(garde) && !REFUS.test(garde),
        demande: gardes.length < morceaux.length,
      };
    });

// `proposes` : les créneaux que Marc avait proposés dans la conversation. Ils se reconnaissent à moins.
export function heureConfirmee(
  texte: string,
  { ecritLe, proposes }: { ecritLe: Date; proposes: Date[] },
): Date | null {
  const ecrit = horloge(ecritLe);
  const offerts = proposes.filter((p) => p > ecritLe).map((p) => ({ p, h: horloge(p) }));
  const phrases = phrasesDe(texte);
  const trouves = new Set<number>();
  for (const [i, { texte: phrase, accord, demande }] of phrases.entries()) {
    const [dates, heures] = [datesDites(phrase), heuresDites(phrase)];
    if (dates.length + heures.length === 0) continue;
    const voisines = demande ? [] : [phrases[i - 1], phrases[i + 1]];
    const dAccord = accord || voisines.some((v) => v?.accord && !v.demande);
    const offert = (d: DateDite | null, minutes: number | null): Date | null => {
      const l = offerts.filter(
        ({ h }) => (!d || colle(d, h)) && (minutes === null || h.minutes === minutes),
      );
      return l.length === 1 ? l[0]!.p : null;
    };
    if (dates.length === 0 || heures.length === 0) {
      // Un jour ou une heure seule ne désigne qu'un créneau déjà proposé.
      if (dates.length + heures.length > 1 || !dAccord) continue;
      const seul = offert(dates[0] ?? null, heures[0]?.minutes ?? null);
      if (seul) trouves.add(seul.getTime());
      continue;
    }
    for (const h of heures) {
      const d = dates.findLast(({ fin }) => fin <= h.debut);
      // « ou 14 h », « à partir de 10 h » : l'heure n'est pas arrêtée.
      if (!d || Number.isNaN(h.minutes) || !ENTRE.test(phrase.slice(d.fin, h.debut))) return null;
      const propose = offert(d, h.minutes);
      if (propose && (dAccord || !demande)) {
        trouves.add(propose.getTime());
        continue;
      }
      if (!dAccord || (d.quantieme === null && VAGUE.test(phrase))) continue;
      const jour = jourDit(d, ecrit);
      const heure = `${Math.floor(h.minutes / 60)}:${h.minutes % 60}`;
      const quand = jour && zoned(jour, heure, PARIS);
      if (quand && quand > ecritLe) trouves.add(quand.getTime());
    }
  }
  const [seule, autre] = trouves;
  return seule !== undefined && autre === undefined ? new Date(seule) : null;
}

// « Finalement je ne pourrai pas » : l'heure donnée dans un mail précédent ne tient plus.
export const seRetracte = (texte: string): boolean =>
  /\b(?:finalement|annul\w*|report\w*|decal\w*|empech\w*|contretemps|malheureusement|impossible)\b|\bne (?:peu[xt]|pourrai?|pourrons|serai|serons|suis) (?:pas|plus|finalement)\b/.test(
    aplatir(texte),
  );
