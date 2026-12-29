import ICAL from 'ical.js';

// L'heure des agendas : une heure au mur, et le fuseau de l'horloge. ical.js ne connaît que les fuseaux
// décrits dans le fichier, souvent absents ; Node les connaît tous.

export const PARIS = 'Europe/Paris';
const JOUR = 86_400_000;

export type Fuseau = {
  // Pour réécrire une heure telle qu'elle était. null : heure universelle.
  tzid: string | null;
  instant(mur: ICAL.Time): Date;
  mur(instant: Date): ICAL.Time;
};

const formats = new Map<string, Intl.DateTimeFormat | null>();
function formatDe(nom: string): Intl.DateTimeFormat | null {
  const connu = formats.get(nom);
  if (connu !== undefined) return connu;
  let format: Intl.DateTimeFormat | null = null;
  try {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: nom,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      era: 'short',
    });
  } catch {
    // Un nom que Node ne connaît pas, comme ceux de Windows.
  }
  // Le nom vient d'un fichier reçu : la mémoire ne grossit pas avec lui.
  if (formats.size < 500) formats.set(nom, format);
  return format;
}

type Chiffres = ConstructorParameters<typeof ICAL.Time>[0];
// Une heure au mur, sans fuseau.
export const auMur = (t: Chiffres): ICAL.Time => new ICAL.Time(t, ICAL.Timezone.localTimezone);

const temps = (utc: number): ICAL.Time => {
  const d = new Date(utc);
  return auMur({
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    isDate: false,
  });
};
const enUtc = (t: ICAL.Time): number =>
  Date.UTC(t.year, t.month - 1, t.day, ...(t.isDate ? [] : [t.hour, t.minute, t.second]));

const UNIVERSEL: Fuseau = {
  tzid: null,
  instant: (mur) => new Date(enUtc(mur)),
  mur: (instant) => temps(instant.getTime()),
};

function deNode(tzid: string, format: Intl.DateTimeFormat): Fuseau {
  const murDe = (utc: number): number => {
    const p = Object.fromEntries(format.formatToParts(utc).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year!, p.month! - 1, p.day, p.hour, p.minute, p.second);
  };
  const decalage = (utc: number) => murDe(utc) - Math.floor(utc / 1000) * 1000;
  return {
    tzid,
    instant(mur) {
      const vu = enUtc(mur);
      const avant = vu - decalage(vu - JOUR);
      const apres = vu - decalage(vu + JOUR);
      // Une heure qui a lieu deux fois : la première. Une heure sautée : comme si elle ne l'était pas.
      return new Date(murDe(avant) === vu || murDe(apres) !== vu ? avant : apres);
    },
    mur: (instant) => temps(murDe(instant.getTime())),
  };
}

// Décrit dans le fichier, avec un nom que Node ne connaît pas.
const duFichier = (tzid: string, zone: ICAL.Timezone): Fuseau => ({
  tzid,
  instant: (mur) => new Date(enUtc(mur) - zone.utcOffset(mur) * 1000),
  mur: (instant) => ICAL.Time.fromJSDate(instant, true).convertToZone(zone),
});

const parNom = new Map<string, Fuseau>();
export function deNom(nom: string): Fuseau | null {
  const connu = parNom.get(nom);
  if (connu) return connu;
  const format = formatDe(nom);
  if (!format) return null;
  const f = deNode(nom, format);
  parNom.set(nom, f);
  return f;
}
export const paris = deNom(PARIS)!;

// Le fuseau d'une date lue. Sans fuseau, ou avec un nom inconnu, elle est à l'heure de Paris.
export function fuseauDe(propriete: ICAL.Property, valeur: ICAL.Time): Fuseau {
  if (valeur.isDate) return paris;
  if (valeur.zone === ICAL.Timezone.utcTimezone) return UNIVERSEL;
  const nom = propriete.getFirstParameter('tzid');
  if (!nom) return paris;
  // « /exemple.org/2020/Europe/Paris »
  const connu = deNom(nom) ?? deNom(nom.split('/').slice(-2).join('/'));
  if (connu) return connu;
  const zone = propriete.parent?.getTimeZoneByID(nom);
  return zone ? duFichier(nom, zone) : paris;
}
