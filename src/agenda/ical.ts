import ICAL from 'ical.js';
import { auMur, deNom, fuseauDe, paris, PARIS, type Fuseau } from './fuseau.js';
import {
  GesteImpossible,
  IcsIllisible,
  type Envoi,
  type EvenementLu,
  type Invite,
  type MaReponse,
  type Methode,
  type Personne,
  type Portee,
  type Repetition,
  type Reponse,
  type SaisieEvenement,
} from './types.js';

// Le format des agendas (iCalendar) : celui d'Infomaniak, des liens d'abonnement et des agendas de l'OS.
// Les répétitions se calculent à l'heure du mur, puis chaque date devient un instant : 9 h reste 9 h
// d'un bout à l'autre de l'année.

// Au-delà, un agenda reçu d'ailleurs ferait travailler l'OS pour rien.
const MAX_OCCURRENCES = 2000;
const MAX_PAS = 50_000;

const REPONSES: Record<string, Reponse> = {
  ACCEPTED: 'oui',
  DECLINED: 'non',
  TENTATIVE: 'peut_etre',
};

const jourDe = (t: ICAL.Time) =>
  [
    String(t.year).padStart(4, '0'),
    String(t.month).padStart(2, '0'),
    String(t.day).padStart(2, '0'),
  ].join('-');
const jour = (texte: string): ICAL.Time => {
  const t = ICAL.Time.fromDateString(texte.slice(0, 10));
  if (!/^\d{4}-\d{2}-\d{2}/.test(texte) || Number.isNaN(t.year + t.month + t.day))
    throw new GesteImpossible('Cette date n’existe pas.');
  return t;
};
const avecHeure = (t: ICAL.Time, { hour, minute, second }: ICAL.Time): ICAL.Time =>
  auMur({ year: t.year, month: t.month, day: t.day, hour, minute, second, isDate: false });
const enJour = (t: ICAL.Time): ICAL.Time =>
  auMur({ year: t.year, month: t.month, day: t.day, isDate: true });
const plusJours = (t: ICAL.Time, jours: number, secondes = 0): ICAL.Time => {
  const r = t.clone();
  r.adjust(jours, 0, 0, secondes);
  return r;
};
const joursEntre = (a: ICAL.Time, b: ICAL.Time) =>
  Math.round(
    (Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000,
  );
const secondesDuJour = (t: ICAL.Time) => (t.isDate ? 0 : t.hour * 3600 + t.minute * 60 + t.second);

// Une date et son fuseau. Une journée entière commence à minuit, heure de Paris.
type Moment = { mur: ICAL.Time; fuseau: Fuseau };
const instant = ({ mur, fuseau }: Moment): Date => fuseau.instant(mur);
const identifiant = (m: Moment) => (m.mur.isDate ? jourDe(m.mur) : instant(m).toISOString());

const flottant = (t: ICAL.Time): ICAL.Time => (t.isDate ? enJour(t) : avecHeure(t, t));
const momentsDeLa = (p: ICAL.Property): Moment[] =>
  p.getValues().flatMap((v: unknown): Moment[] => {
    const t = v instanceof ICAL.Period ? v.start : v;
    if (!(t instanceof ICAL.Time) || Number.isNaN(enNombre(t))) return [];
    return [{ mur: flottant(t), fuseau: fuseauDe(p, t) }];
  });
const momentsDe = (composant: ICAL.Component, nom: string): Moment[] =>
  composant.getAllProperties(nom).flatMap(momentsDeLa);
const enNombre = (t: ICAL.Time) => t.year + t.month + t.day;
const momentDe = (composant: ICAL.Component, nom: string): Moment | null =>
  momentsDe(composant, nom)[0] ?? null;

const texteDe = (composant: ICAL.Component, nom: string): string | null => {
  const v = composant.getFirstPropertyValue(nom);
  return typeof v === 'string' && v.trim() ? v.trim() : null;
};

// Un fichier peut contenir plusieurs agendas ; chacun, plusieurs événements.
function lireFichier(ics: string): ICAL.Component[] {
  let lu: unknown;
  try {
    lu = ICAL.parse(ics);
  } catch {
    // Le message de la bibliothèque cite la ligne fautive, donc le contenu.
    throw new IcsIllisible();
  }
  const liste = (Array.isArray(lu) && typeof lu[0] === 'string' ? [lu] : lu) as unknown[][];
  if (!Array.isArray(liste) || liste.length === 0) throw new IcsIllisible();
  const agendas = liste.map((c) => new ICAL.Component(c));
  if (agendas.some((c) => c.name !== 'vcalendar')) throw new IcsIllisible();
  return agendas;
}

// Le nom que l'agenda se donne. Lève si le fichier est illisible.
export const nomDuFichier = (ics: string): string | null =>
  lireFichier(ics)
    .map((c) => texteDe(c, 'x-wr-calname') ?? texteDe(c, 'name'))
    .find((n) => n?.trim())
    ?.trim()
    .slice(0, 100) ?? null;

type Duree = { jours: number } | { ms: number };
function dureeDe(e: ICAL.Component, debut: Moment): Duree {
  const fin = momentDe(e, 'dtend');
  if (fin) {
    if (debut.mur.isDate && fin.mur.isDate)
      return { jours: Math.max(1, joursEntre(debut.mur, fin.mur)) };
    return { ms: Math.max(0, instant(fin).getTime() - instant(debut).getTime()) };
  }
  const duree = e.getFirstPropertyValue('duration');
  const secondes = duree instanceof ICAL.Duration ? Math.max(0, duree.toSeconds()) : null;
  if (debut.mur.isDate) return { jours: Math.max(1, Math.round((secondes ?? 0) / 86_400)) };
  return { ms: (secondes ?? 0) * 1000 };
}
const finDe = (debut: Moment, duree: Duree): Date =>
  'jours' in duree
    ? instant({ ...debut, mur: plusJours(debut.mur, duree.jours) })
    : new Date(instant(debut).getTime() + duree.ms);

const regleDe = (e: ICAL.Component): ICAL.Recur | null => {
  const r = e.getFirstPropertyValue('rrule');
  return r instanceof ICAL.Recur ? r : null;
};

// Le dernier jour d'une règle, à l'heure du mur de la série.
function limite(regle: ICAL.Recur, debut: Moment): ICAL.Time | null {
  const u = regle.until;
  if (!u) return null;
  if (u.isDate) return debut.mur.isDate ? enJour(u) : plusJours(enMinuit(u), 1, -1);
  const mur =
    u.zone === ICAL.Timezone.utcTimezone ? debut.fuseau.mur(new Date(u.toUnixTime() * 1000)) : u;
  return debut.mur.isDate ? enJour(mur) : flottant(mur);
}
const enMinuit = (t: ICAL.Time) =>
  auMur({
    year: t.year,
    month: t.month,
    day: t.day,
    hour: 0,
    minute: 0,
    second: 0,
    isDate: false,
  });

// ical.js cherche sans fin une date qui n'existe pas (« chaque jour, si c'est un 30 février »). Un agenda
// reçu d'ailleurs bloquerait tout l'OS.
class RegleSansFin extends Error {}
class Iterateur extends ICAL.RecurIterator {
  declare pas: number | undefined;
  override check_contracting_rules(): boolean {
    this.pas = (this.pas ?? 0) + 1;
    if (this.pas > MAX_PAS) throw new RegleSansFin();
    return super.check_contracting_rules();
  }
}

// Ce que donne une règle, à l'heure du mur, dans l'ordre.
function* mursDe(regle: ICAL.Recur, debut: Moment): Generator<ICAL.Time> {
  const fin = limite(regle, debut);
  // ical.js ne sait pas calculer « le dernier de ces jours du mois ».
  if (regle.freq === 'MONTHLY' && estMotifDeFinDeMois(regle)) {
    const voulu = regle.parts.BYMONTHDAY!.at(-1)!;
    const premier = debut.mur.clone();
    premier.day = 1;
    for (let n = 0; !regle.count || n < regle.count; n += 1) {
      const mois = premier.clone();
      const total = premier.year * 12 + premier.month - 1 + n * regle.interval;
      mois.year = Math.floor(total / 12);
      mois.month = (total % 12) + 1;
      mois.day = Math.min(voulu, ICAL.Time.daysInMonth(mois.month, mois.year));
      if (fin && mois.compare(fin) > 0) return;
      yield mois;
    }
    return;
  }
  const r = regle.clone();
  r.until = fin;
  const suite = new Iterateur({ rule: r, dtstart: debut.mur });
  try {
    for (let mur = suite.next(); mur; mur = suite.next()) yield mur;
  } catch (erreur) {
    if (!(erreur instanceof RegleSansFin)) throw erreur;
  }
}

// Les dates d'une série jusqu'à `au`, retirées comprises. La première est toujours celle du début.
function* dates(maitre: ICAL.Component, debut: Moment, au: Date): Generator<Moment> {
  yield debut;
  let pas = 0;
  for (const p of maitre.getAllProperties('rrule')) {
    const regle = p.getFirstValue();
    if (!(regle instanceof ICAL.Recur)) continue;
    for (const mur of mursDe(regle, debut)) {
      pas += 1;
      const m = { ...debut, mur: flottant(mur) };
      if (pas > MAX_PAS || instant(m) > au) break;
      if (mur.compare(debut.mur) !== 0) yield m;
    }
  }
  for (const m of momentsDe(maitre, 'rdate')) if (instant(m) <= au) yield m;
}
const estSerie = (e: ICAL.Component) => e.hasProperty('rrule') || e.hasProperty('rdate');

const HOTES_VISIO =
  /https:\/\/(?:meet\.google\.com|kmeet\.infomaniak\.com|teams\.(?:microsoft|live)\.com|(?:[\w-]+\.)*zoom\.us|meet\.jit\.si|(?:[\w-]+\.)*webex\.com|whereby\.com)\/[^\s<>"'\\]+/i;
// L'adresse d'une réunion en visio citée dans un texte.
export const visioDans = (texte: string | null): string | null =>
  HOTES_VISIO.exec(texte ?? '')?.[0].replace(/[.,;:!?)\]]+$/, '') ?? null;

function lienVisioDe(e: ICAL.Component): string | null {
  const annonce = e
    .getAllProperties('conference')
    .map((p) => p.getFirstValue())
    .find((v) => typeof v === 'string' && /^https:\/\//i.test(v));
  if (typeof annonce === 'string') return annonce;
  for (const nom of ['x-google-conference', 'url', 'location', 'description']) {
    const trouve = visioDans(texteDe(e, nom));
    if (trouve) return trouve;
  }
  return null;
}

function adresseDe(p: ICAL.Property): string | null {
  const valeur = p.getFirstValue();
  const brut = [valeur, p.getFirstParameter('email')]
    .filter((v) => typeof v === 'string')
    .map((v) =>
      v
        .replace(/^mailto:/i, '')
        .trim()
        .toLowerCase(),
    );
  return brut.find((v) => /^[^\s@]+@[^\s@]+$/.test(v)) ?? null;
}
const nomDe = (p: ICAL.Property, adresse: string): string | null => {
  const nom = p.getFirstParameter('cn')?.trim();
  return nom && nom.toLowerCase() !== adresse ? nom : null;
};
const estLieu = (p: ICAL.Property) =>
  ['ROOM', 'RESOURCE'].includes((p.getFirstParameter('cutype') ?? '').toUpperCase());

function personnes(e: ICAL.Component, moi: string[]) {
  const participants = e.getAllProperties('attendee').flatMap((p) => {
    const adresse = estLieu(p) ? null : adresseDe(p);
    if (!adresse) return [];
    const reponse = REPONSES[(p.getFirstParameter('partstat') ?? '').toUpperCase()] ?? 'attente';
    return [{ adresse, nom: nomDe(p, adresse), reponse }];
  });
  const o = e.getFirstProperty('organizer');
  const organisateur = o ? adresseDe(o) : null;
  // Bien des agendas ne comptent pas l'organisateur parmi les invités, ou l'y mettent sans son nom.
  if (o && organisateur && participants.length > 0) {
    const nom = nomDe(o, organisateur);
    const lui = participants.find((p) => p.adresse === organisateur);
    if (lui) lui.nom ??= nom;
    else participants.unshift({ adresse: organisateur, nom, reponse: 'oui' });
  }
  const estMoi = (p: Invite) => moi.includes(p.adresse);
  return {
    organisateur,
    invites: participants.filter((p) => !estMoi(p)),
    maReponse: participants.find(estMoi)?.reponse ?? null,
  };
}

function rappelDe(e: ICAL.Component): number | null {
  for (const a of e.getAllSubcomponents('valarm')) {
    const d = a.getFirstPropertyValue('trigger');
    if (d instanceof ICAL.Duration && d.toSeconds() <= 0) return Math.round(-d.toSeconds() / 60);
  }
  return null;
}

const COULEUR = /^(#[0-9a-f]{6}|[a-z]+)$/i;

type Contexte = { moi: string[]; cle: string; version: string };
function lireEvenement(
  e: ICAL.Component,
  debut: Moment,
  duree: Duree,
  suite: { uid: string; occurrence: string; regle: string | null },
  { moi, cle, version }: Contexte,
): EvenementLu {
  const lien = texteDe(e, 'url');
  const couleur = texteDe(e, 'color');
  return {
    cle,
    ...suite,
    titre: texteDe(e, 'summary') ?? '',
    description: texteDe(e, 'description'),
    lieu: texteDe(e, 'location'),
    debut: instant(debut),
    fin: finDe(debut, duree),
    journee: debut.mur.isDate,
    occupe: texteDe(e, 'transp')?.toUpperCase() !== 'TRANSPARENT',
    ...personnes(e, moi),
    lienVisio: lienVisioDe(e),
    lien: lien && /^https?:\/\//i.test(lien) ? lien : null,
    couleur: couleur && COULEUR.test(couleur) ? couleur : null,
    rappelMin: rappelDe(e),
    idOs: texteDe(e, 'x-simatis-os'),
    version,
  };
}
const annule = (e: ICAL.Component) => texteDe(e, 'status')?.toUpperCase() === 'CANCELLED';

// Tout ce qui a lieu entre `du` et `au`, une ligne par date.
export function lireIcs(
  ics: string,
  { du, au, moi, cle, version }: { du: Date; au: Date } & Contexte,
): EvenementLu[] {
  const contexte = { moi: moi.map((a) => a.toLowerCase()), cle, version };
  const vevents = lireFichier(ics).flatMap((c) => c.getAllSubcomponents('vevent'));
  const lus: EvenementLu[] = [];
  for (const [uid, groupe] of Map.groupBy(vevents, (e) => texteDe(e, 'uid') ?? '')) {
    if (!uid) continue;
    // Un événement abîmé ne cache pas les autres.
    try {
      lus.push(...lireGroupe(uid, groupe, { du, au }, contexte));
    } catch {
      continue;
    }
  }
  return lus;
}

function lireGroupe(
  uid: string,
  groupe: ICAL.Component[],
  { du, au }: { du: Date; au: Date },
  contexte: Contexte,
): EvenementLu[] {
  const lus: EvenementLu[] = [];
  const garder = (e: EvenementLu) => {
    // Un événement de zéro minute, au début de la période, y est aussi.
    if (e.debut <= au && (e.fin > du || (e.fin >= du && e.debut >= du))) lus.push(e);
  };
  const exceptions = new Map(
    groupe.flatMap((e) => {
      const prevue = momentDe(e, 'recurrence-id');
      return prevue ? [[identifiant(prevue), e] as const] : [];
    }),
  );
  const maitre = groupe.findLast((e) => !e.hasProperty('recurrence-id'));
  const regle = (maitre && regleDe(maitre)?.toString()) ?? null;
  for (const [occurrence, e] of exceptions) {
    const debut = momentDe(e, 'dtstart');
    if (debut && !annule(e))
      garder(lireEvenement(e, debut, dureeDe(e, debut), { uid, occurrence, regle }, contexte));
  }
  const debut = maitre && momentDe(maitre, 'dtstart');
  if (maitre && debut && !annule(maitre)) {
    const duree = dureeDe(maitre, debut);
    if (!estSerie(maitre))
      garder(lireEvenement(maitre, debut, duree, { uid, occurrence: '', regle: null }, contexte));
    else {
      const retires = new Set(momentsDe(maitre, 'exdate').map(identifiant));
      const vues = new Set<string>();
      for (const m of dates(maitre, debut, au)) {
        if (lus.length >= MAX_OCCURRENCES) break;
        const occurrence = identifiant(m);
        if (retires.has(occurrence) || exceptions.has(occurrence) || vues.has(occurrence)) continue;
        vues.add(occurrence);
        if (finDe(m, duree) >= du)
          garder(lireEvenement(maitre, m, duree, { uid, occurrence, regle }, contexte));
      }
    }
  }
  return lus.sort((a, b) => a.debut.getTime() - b.debut.getTime());
}

const METHODES = ['REQUEST', 'REPLY', 'CANCEL'] as const;
export type InvitationRecue = {
  methode: (typeof METHODES)[number];
  uid: string;
  // '' pour tout l'événement, sinon la date de la série dont il est question.
  occurrence: string;
  debut: Date | null;
  organisateur: string | null;
  // Null pour une réponse : elle ne redit pas toujours de quoi il s'agit.
  evenement: EvenementLu | null;
  reponse: { adresse: string; reponse: Reponse; le: Date | null } | null;
};

// Ce qu'un mail reçu demande ou répond à propos d'un rendez-vous ; null si son fichier ne dit rien
// d'utile. Il vient d'ailleurs : rien n'y est tenu pour vrai avant d'être rapproché de l'agenda.
export function lireInvitation(ics: string, moi: string[]): InvitationRecue | null {
  try {
    const [agenda] = lireFichier(ics);
    const methode = METHODES.find((m) => m === texteDe(agenda!, 'method')?.toUpperCase());
    const vevents = agenda!.getAllSubcomponents('vevent');
    const e = vevents.find((v) => !v.hasProperty('recurrence-id')) ?? vevents[0];
    const uid = e && texteDe(e, 'uid');
    if (!methode || !uid) return null;
    const [debut, prevue] = [momentDe(e, 'dtstart'), momentDe(e, 'recurrence-id')];
    const occurrence = prevue ? identifiant(prevue) : '';
    const o = e.getFirstProperty('organizer');
    const commun = {
      methode,
      uid,
      occurrence,
      debut: debut && instant(debut),
      organisateur: o ? adresseDe(o) : null,
    };
    if (methode === 'REPLY') {
      const p = e.getFirstProperty('attendee');
      const adresse = p && adresseDe(p);
      const reponse = REPONSES[(p?.getFirstParameter('partstat') ?? '').toUpperCase()];
      if (!adresse || !reponse) return null;
      const le = momentDe(e, 'dtstamp');
      return { ...commun, evenement: null, reponse: { adresse, reponse, le: le && instant(le) } };
    }
    if (!debut) return null;
    const suite = { uid, occurrence, regle: regleDe(e)?.toString() ?? null };
    const contexte = { moi: moi.map((a) => a.toLowerCase()), cle: '', version: '' };
    return {
      ...commun,
      evenement: lireEvenement(e, debut, dureeDe(e, debut), suite, contexte),
      reponse: null,
    };
  } catch {
    return null;
  }
}

const HEURE_DE_PARIS = [
  'BEGIN:VTIMEZONE',
  `TZID:${PARIS}`,
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:+0100',
  'TZOFFSETTO:+0200',
  'TZNAME:CEST',
  'DTSTART:19700329T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
  'END:DAYLIGHT',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:+0200',
  'TZOFFSETTO:+0100',
  'TZNAME:CET',
  'DTSTART:19701025T030000',
  'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
  'END:STANDARD',
  'END:VTIMEZONE',
].join('\r\n');

const poser = (e: ICAL.Component, nom: string, valeur: string | null) => {
  e.removeAllProperties(nom);
  if (valeur) e.addPropertyWithValue(nom, valeur);
};
function ajouterDate(e: ICAL.Component, nom: string, { mur, fuseau }: Moment) {
  const p = new ICAL.Property(nom, e);
  p.resetType(mur.isDate ? 'date' : 'date-time');
  const t = mur.clone();
  if (!mur.isDate) {
    if (fuseau.tzid) p.setParameter('tzid', fuseau.tzid);
    else t.zone = ICAL.Timezone.utcTimezone;
  }
  p.setValue(t);
  e.addProperty(p);
}
const poserDate = (e: ICAL.Component, nom: string, m: Moment) => {
  e.removeAllProperties(nom);
  ajouterDate(e, nom, m);
};
const poserDates = (e: ICAL.Component, debut: Moment, fin: Moment) => {
  poserDate(e, 'dtstart', debut);
  e.removeAllProperties('duration');
  poserDate(e, 'dtend', fin);
};
const maintenantUtc = (d: Date) => ICAL.Time.fromJSDate(d, true);

// Ce que Marc a saisi : des dates pour une journée entière, sinon des instants, écrits à Paris.
function lireSaisie(
  s: Pick<SaisieEvenement, 'debut' | 'fin' | 'journee'>,
  fuseau: Fuseau = paris,
): { debut: Moment; fin: Moment } {
  const lire = (texte: string): Moment => {
    if (s.journee) return { mur: jour(texte), fuseau: paris };
    const d = new Date(texte);
    if (Number.isNaN(d.getTime())) throw new GesteImpossible('Cette date n’existe pas.');
    return { mur: fuseau.mur(d), fuseau };
  };
  const [debut, fin] = [lire(s.debut), lire(s.fin)];
  const ecart = instant(fin).getTime() - instant(debut).getTime();
  if (ecart < 0 || (s.journee && ecart === 0))
    throw new GesteImpossible('La fin est avant le début.');
  return { debut, fin };
}

// Le 31 de chaque mois : le dernier jour quand le mois est plus court, au lieu de sauter le mois.
const joursDuMois = (j: number) => Array.from({ length: j - 27 }, (_, n) => 28 + n);
function ecrireRegle(r: Repetition, debut: Moment): ICAL.Recur {
  const regle = new ICAL.Recur({
    freq: r.rythme === 'mois' ? 'MONTHLY' : 'WEEKLY',
    interval: r.rythme === 'quinzaine' ? 2 : 1,
  });
  if (r.rythme === 'mois' && debut.mur.day > 28)
    regle.parts = { BYMONTHDAY: joursDuMois(debut.mur.day), BYSETPOS: [-1] };
  if (r.jusquau) regle.until = finDuJour(jour(r.jusquau), debut);
  return regle;
}
// La fin d'une règle : une date pour des journées entières, sinon la dernière seconde du jour.
function finDuJour(t: ICAL.Time, debut: Moment): ICAL.Time {
  if (debut.mur.isDate) return enJour(t);
  const fin = debut.fuseau.instant(plusJours(enMinuit(t), 1, -1));
  return maintenantUtc(fin);
}
const estMotifDeFinDeMois = ({ parts }: ICAL.Recur) => {
  const jours = parts.BYMONTHDAY ?? [];
  return (
    Object.keys(parts).length === 2 &&
    parts.BYSETPOS?.join() === '-1' &&
    jours.length > 0 &&
    jours.join() === joursDuMois(jours.at(-1)!).join()
  );
};

// La répétition telle que l'écran la propose ; null si elle est plus compliquée que cela.
export function repetitionDe(regle: string | null): Repetition | null {
  if (!regle) return null;
  const r = ICAL.Recur.fromString(regle);
  if (r.count) return null;
  const parts = Object.keys(r.parts);
  const unJour = parts.length === 0 || (parts.length === 1 && r.parts.BYDAY?.length === 1);
  const rythme =
    r.freq === 'WEEKLY' && unJour && r.interval <= 2
      ? r.interval === 2
        ? 'quinzaine'
        : 'semaine'
      : r.freq === 'MONTHLY' && r.interval === 1 && (parts.length === 0 || estMotifDeFinDeMois(r))
        ? 'mois'
        : null;
  if (!rythme) return null;
  const u = r.until;
  const jusquau = !u
    ? null
    : jourDe(
        u.isDate || u.zone !== ICAL.Timezone.utcTimezone
          ? u
          : paris.mur(new Date(u.toUnixTime() * 1000)),
      );
  return { rythme, jusquau };
}

function poserRegle(e: ICAL.Component, regle: ICAL.Recur | null) {
  e.removeAllProperties('rrule');
  if (regle) e.addPropertyWithValue('rrule', regle);
}

function poserInvites(
  e: ICAL.Component,
  invites: SaisieEvenement['invites'],
  organisateur: { adresse: string; nom: string | null } | null,
) {
  const voulus = new Map(invites.map((i) => [i.adresse.trim().toLowerCase(), i.nom]));
  const o = e.getFirstProperty('organizer');
  const lui = organisateur?.adresse.toLowerCase() ?? (o && adresseDe(o));
  for (const p of e.getAllProperties('attendee')) {
    const adresse = adresseDe(p);
    if (!adresse || estLieu(p) || adresse === lui) continue;
    // Déjà invité : sa réponse reste.
    if (voulus.has(adresse)) voulus.delete(adresse);
    else e.removeProperty(p);
  }
  if (organisateur && voulus.size > 0) poserOrganisateur(e, organisateur);
  for (const [adresse, nom] of voulus) {
    const p = new ICAL.Property('attendee', e);
    if (nom) p.setParameter('cn', nom);
    p.setParameter('role', 'REQ-PARTICIPANT');
    p.setParameter('partstat', 'NEEDS-ACTION');
    p.setParameter('rsvp', 'TRUE');
    // Seul l'OS écrit aux invités, quand Marc le demande : pas le serveur de l'agenda.
    p.setParameter('schedule-agent', 'CLIENT');
    p.setValue(`mailto:${adresse}`);
    e.addProperty(p);
  }
}

function poserOrganisateur(e: ICAL.Component, { adresse, nom }: Personne) {
  if (e.hasProperty('organizer')) return;
  const p = new ICAL.Property('organizer', e);
  if (nom) p.setParameter('cn', nom);
  p.setValue(`mailto:${adresse}`);
  e.addProperty(p);
}

const correspondants = (e: ICAL.Component) => [
  ...e.getAllProperties('organizer'),
  ...e.getAllProperties('attendee'),
];
// Un serveur d'agenda écrit lui-même aux invités, sauf à ceux dont on lui dit que l'OS s'occupe.
export function sansCourrier(ics: string): string {
  const [agenda] = lireFichier(ics);
  let change = false;
  for (const e of agenda!.getAllSubcomponents('vevent'))
    for (const p of correspondants(e))
      if (p.getFirstParameter('schedule-agent') !== 'CLIENT') {
        p.setParameter('schedule-agent', 'CLIENT');
        change = true;
      }
  return change ? `${agenda!.toString()}\r\n` : ics;
}

function poserRappel(e: ICAL.Component, minutes: number | null) {
  e.removeAllSubcomponents('valarm');
  if (minutes === null) return;
  const a = new ICAL.Component('valarm');
  a.addPropertyWithValue('action', 'DISPLAY');
  a.addPropertyWithValue('description', texteDe(e, 'summary') ?? 'Rappel');
  a.addPropertyWithValue('trigger', ICAL.Duration.fromSeconds(-minutes * 60));
  e.addSubcomponent(a);
}

function poserVisio(e: ICAL.Component, lien: string | null) {
  e.removeAllProperties('conference');
  e.removeAllProperties('x-google-conference');
  if (lien) e.addProperty(new ICAL.Property(['conference', { feature: 'VIDEO' }, 'uri', lien], e));
}

const CHAMPS = {
  titre: 'summary',
  description: 'description',
  lieu: 'location',
} as const;
function poserChamps(e: ICAL.Component, s: Partial<SaisieEvenement>) {
  for (const [champ, nom] of Object.entries(CHAMPS) as [keyof typeof CHAMPS, string][])
    if (s[champ] !== undefined) poser(e, nom, s[champ]);
  if (s.occupe !== undefined) poser(e, 'transp', s.occupe ? 'OPAQUE' : 'TRANSPARENT');
  if (s.lienVisio !== undefined && s.lienVisio !== lienVisioDe(e)) poserVisio(e, s.lienVisio);
  if (s.invites) poserInvites(e, s.invites, null);
  if (s.rappelMin !== undefined && s.rappelMin !== rappelDe(e)) poserRappel(e, s.rappelMin);
}

// Le fuseau de Paris doit être décrit dans le fichier dès qu'une de ses dates s'en sert.
function finir(agenda: ICAL.Component): string {
  if (
    !agenda.getAllSubcomponents('vtimezone').some((z) => texteDe(z, 'tzid') === PARIS) &&
    agenda
      .getAllSubcomponents('vevent')
      .some((e) => e.getAllProperties().some((p) => p.getFirstParameter('tzid') === PARIS))
  )
    agenda.addSubcomponent(ICAL.Component.fromString(HEURE_DE_PARIS));
  return `${agenda.toString()}\r\n`;
}
function marquer(e: ICAL.Component, maintenant: Date) {
  const n = Number(e.getFirstPropertyValue('sequence') ?? 0);
  e.updatePropertyWithValue('sequence', (Number.isInteger(n) ? n : 0) + 1);
  for (const nom of ['dtstamp', 'last-modified'])
    e.updatePropertyWithValue(nom, maintenantUtc(maintenant));
}

const prevueLe = (occurrence: string) => ({
  debut: occurrence,
  fin: occurrence.length > 10 ? occurrence : jourDe(plusJours(jour(occurrence), 1)),
  journee: occurrence.length === 10,
});

export function ecrireIcs(
  uid: string,
  s: SaisieEvenement,
  {
    organisateur,
    idOs,
    maintenant,
    depuis,
  }: {
    organisateur: Personne | null;
    idOs: string | null;
    maintenant: Date;
    // Un événement qui existe déjà chez Google, à récrire dans ce format.
    depuis?: { fuseau: string | null; regles: string[]; occurrence: string; numero: number };
  },
): string {
  const agenda = new ICAL.Component('vcalendar');
  agenda.addPropertyWithValue('version', '2.0');
  agenda.addPropertyWithValue('prodid', '-//SIMATIS//OS//FR');
  const e = new ICAL.Component('vevent');
  agenda.addSubcomponent(e);
  e.addPropertyWithValue('uid', uid);
  e.addPropertyWithValue('dtstamp', maintenantUtc(maintenant));
  e.addPropertyWithValue('created', maintenantUtc(maintenant));
  const { debut, fin } = lireSaisie(s, deNom(depuis?.fuseau ?? PARIS) ?? paris);
  poserDates(e, debut, fin);
  if (s.repetition) poserRegle(e, ecrireRegle(s.repetition, debut));
  if (depuis) {
    for (const regle of depuis.regles) e.addProperty(ICAL.Property.fromString(regle));
    if (depuis.occurrence)
      poserDate(e, 'recurrence-id', lireSaisie({ ...s, ...prevueLe(depuis.occurrence) }).debut);
    e.addPropertyWithValue('sequence', depuis.numero);
  }
  const { invites, ...champs } = s;
  poserInvites(e, invites, organisateur);
  poserChamps(e, champs);
  if (idOs) e.addPropertyWithValue('x-simatis-os', idOs);
  return finir(agenda);
}

// Plus que les versions qu'un même rendez-vous a pu avoir avant sa reprise.
const AVANCE = 100;
// L'identité que les invités lui connaissent, dans une version plus récente que la leur : leur
// agenda le met à jour au lieu d'en ajouter un second.
function reprendreIdentite(e: ICAL.Component, uid: string) {
  if (texteDe(e, 'uid') === uid) return;
  e.updatePropertyWithValue('uid', uid);
  e.updatePropertyWithValue('sequence', numeroDe(e) + AVANCE);
}

// Un événement importé sans ses invités, tel qu'il était avant l'import.
export function adopterIcs(
  ics: string,
  {
    uid,
    organisateur,
    invites,
    maintenant,
  }: { uid: string; organisateur: Personne | null; invites: Invite[]; maintenant: Date },
): string {
  const { agenda, maitre, exceptions } = ouvrir(ics);
  const reponses = new Map(invites.map((i) => [i.adresse.toLowerCase(), i.reponse]));
  for (const e of [maitre, ...exceptions]) {
    reprendreIdentite(e, uid);
    poserInvites(e, invites, organisateur);
    for (const p of e.getAllProperties('attendee')) {
      const reponse = reponses.get(adresseDe(p) ?? '');
      if (reponse) p.setParameter('partstat', PARTSTATS[reponse]);
    }
    marquer(e, maintenant);
  }
  return finir(agenda);
}

function ouvrir(ics: string) {
  const [agenda] = lireFichier(ics);
  const vevents = agenda!.getAllSubcomponents('vevent');
  const maitre = vevents.find((e) => !e.hasProperty('recurrence-id')) ?? vevents[0];
  const debut = maitre && momentDe(maitre, 'dtstart');
  if (!debut) throw new IcsIllisible();
  const exceptions = vevents.filter((e) => e !== maitre);
  const exceptionDe = (occurrence: string) =>
    exceptions.find((e) => {
      const prevue = momentDe(e, 'recurrence-id');
      return prevue && identifiant(prevue) === occurrence;
    });
  return { agenda: agenda!, maitre, debut, exceptions, exceptionDe };
}

// La date prévue d'une occurrence, si la série passe bien par là.
function prevueDans(maitre: ICAL.Component, debut: Moment, occurrence: string): Moment {
  const au = new Date(/T/.test(occurrence) ? occurrence : `${occurrence}T23:59:59Z`);
  const retires = new Set(momentsDe(maitre, 'exdate').map(identifiant));
  if (!Number.isNaN(au.getTime()) && !retires.has(occurrence))
    for (const m of dates(maitre, debut, au)) if (identifiant(m) === occurrence) return m;
  throw new GesteImpossible('Ce rendez-vous n’existe plus dans la série.');
}

const memeMoment = (a: Date, b: Date) => a.getTime() === b.getTime();
// La réponse des invités valait pour l'ancien horaire.
function redemander(e: ICAL.Component) {
  const o = e.getFirstProperty('organizer');
  const lui = o && adresseDe(o);
  for (const p of e.getAllProperties('attendee'))
    if (!estLieu(p) && adresseDe(p) !== lui) {
      p.setParameter('partstat', 'NEEDS-ACTION');
      p.setParameter('rsvp', 'TRUE');
    }
}

function changerDates(e: ICAL.Component, s: Partial<SaisieEvenement>) {
  const avant = momentDe(e, 'dtstart')!;
  if (s.debut === undefined || s.fin === undefined) return;
  const journee = s.journee ?? avant.mur.isDate;
  const { debut, fin } = lireSaisie({ debut: s.debut, fin: s.fin, journee });
  if (
    journee === avant.mur.isDate &&
    memeMoment(instant(debut), instant(avant)) &&
    memeMoment(instant(fin), finDe(avant, dureeDe(e, avant)))
  )
    return;
  poserDates(e, debut, fin);
  redemander(e);
}

const JOURS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
// La même règle, quand toute la série change de jour.
function decalerRegle(regle: ICAL.Recur, avant: Moment, debut: Moment, jours: number): ICAL.Recur {
  const r = regle.clone();
  const fin = limite(regle, avant);
  if (fin) {
    const seconde = fin.isDate ? 0 : secondesDuJour(fin);
    const dernier = seconde < secondesDuJour(avant.mur) && !fin.isDate ? -1 : 0;
    r.until = finDuJour(plusJours(enJour(fin), dernier + jours), debut);
  }
  const parts = Object.keys(r.parts);
  if (jours === 0) return r;
  const fixe = parts.length === 0;
  if (r.freq === 'WEEKLY' && parts.join() === 'BYDAY' && r.parts.BYDAY!.length === 1)
    r.parts = { BYDAY: [JOURS[debut.mur.dayOfWeek() - 1]!] };
  else if (r.freq === 'MONTHLY' && (fixe || estMotifDeFinDeMois(r)))
    r.parts = debut.mur.day > 28 ? { BYMONTHDAY: joursDuMois(debut.mur.day), BYSETPOS: [-1] } : {};
  else if (!fixe)
    throw new GesteImpossible(
      'Cette répétition ne peut pas changer de jour ici. Déplacez seulement ce rendez-vous, ou changez-la dans votre agenda.',
    );
  return r;
}

// Toute la série bouge comme l'occurrence que Marc avait sous les yeux.
function decalerSerie(
  maitre: ICAL.Component,
  exceptions: ICAL.Component[],
  avant: Moment,
  s: Partial<SaisieEvenement>,
  depuis: string | undefined,
) {
  if (s.debut === undefined || s.fin === undefined) return;
  const journee = s.journee ?? avant.mur.isDate;
  const voulu = lireSaisie({ debut: s.debut, fin: s.fin, journee });
  const repere = depuis === undefined ? avant : prevueDans(maitre, avant, depuis);
  // Comparés à la même horloge que la série.
  const voulus = journee ? voulu.debut.mur : avant.fuseau.mur(instant(voulu.debut));
  const jours = joursEntre(repere.mur, voulus);
  const secondes = secondesDuJour(voulus) - secondesDuJour(repere.mur);
  const duree: Duree = journee
    ? { jours: joursEntre(voulu.debut.mur, voulu.fin.mur) }
    : { ms: instant(voulu.fin).getTime() - instant(voulu.debut).getTime() };
  const ancienne = dureeDe(maitre, avant);
  const memeDuree = JSON.stringify(ancienne) === JSON.stringify(duree);
  if (journee === avant.mur.isDate && jours === 0 && secondes === 0 && memeDuree) return;
  const decaler = (m: Moment): Moment => {
    const jourVoulu = plusJours(enJour(m.mur), jours);
    if (journee) return { mur: jourVoulu, fuseau: paris };
    const debutDuJour = enMinuit(jourVoulu);
    return {
      mur: plusJours(debutDuJour, 0, secondesDuJour(m.mur) + secondes),
      fuseau: avant.fuseau,
    };
  };
  const debut = decaler(avant);
  const regle = regleDe(maitre);
  const [retires, ajoutes] = [momentsDe(maitre, 'exdate'), momentsDe(maitre, 'rdate')];
  if (regle) poserRegle(maitre, decalerRegle(regle, avant, debut, jours));
  poserDates(maitre, debut, { ...debut, mur: finAuMur(debut, duree) });
  for (const [nom, moments] of [
    ['exdate', retires],
    ['rdate', ajoutes],
  ] as const) {
    maitre.removeAllProperties(nom);
    for (const m of moments) ajouterDate(maitre, nom, decaler(m));
  }
  for (const e of exceptions) {
    const prevue = momentDe(e, 'recurrence-id');
    if (prevue) poserDate(e, 'recurrence-id', decaler(prevue));
  }
  redemander(maitre);
}
const finAuMur = (debut: Moment, duree: Duree): ICAL.Time =>
  'jours' in duree ? plusJours(debut.mur, duree.jours) : debut.fuseau.mur(finDe(debut, duree));

// Une date de la série, écrite à part.
function detacher(maitre: ICAL.Component, debut: Moment, occurrence: string): ICAL.Component {
  const prevue = prevueDans(maitre, debut, occurrence);
  const duree = dureeDe(maitre, debut);
  const e = new ICAL.Component(structuredClone(maitre.toJSON()) as unknown[]);
  for (const nom of ['rrule', 'rdate', 'exdate', 'exrule']) e.removeAllProperties(nom);
  poserDate(e, 'recurrence-id', prevue);
  poserDates(e, prevue, { ...prevue, mur: finAuMur(prevue, duree) });
  return e;
}

// Change un événement sans toucher à ce que l'OS n'en connaît pas. `depuis` : pour toute une série,
// l'occurrence à laquelle se rapportent les dates données.
export function modifierIcs(
  ics: string,
  portee: Portee,
  s: Partial<SaisieEvenement>,
  maintenant: Date,
  depuis?: string,
): string {
  const { agenda, maitre, debut, exceptions, exceptionDe } = ouvrir(ics);
  if (portee !== 'tout') {
    let e = exceptionDe(portee.occurrence);
    if (!e) {
      e = detacher(maitre, debut, portee.occurrence);
      agenda.addSubcomponent(e);
    }
    changerDates(e, s);
    poserChamps(e, s);
    marquer(e, maintenant);
    return finir(agenda);
  }

  // Une occurrence changée à part suit la série pour tout ce qu'elle n'avait pas de différent.
  for (const e of exceptions) {
    const suivis = Object.fromEntries(
      Object.entries(s).filter(
        ([champ]) =>
          champ in CHAMPS &&
          texteDe(e, CHAMPS[champ as keyof typeof CHAMPS]) ===
            texteDe(maitre, CHAMPS[champ as keyof typeof CHAMPS]),
      ),
    );
    poserChamps(e, { ...suivis, ...(s.invites ? { invites: s.invites } : {}) });
  }
  if (estSerie(maitre)) decalerSerie(maitre, exceptions, debut, s, depuis);
  else changerDates(maitre, s);
  if (s.repetition === null) {
    for (const nom of ['rrule', 'rdate', 'exdate', 'exrule']) maitre.removeAllProperties(nom);
    for (const e of exceptions) agenda.removeSubcomponent(e);
  } else if (s.repetition) {
    const actuelle = repetitionDe(regleDe(maitre)?.toString() ?? null);
    if (JSON.stringify(actuelle) !== JSON.stringify(s.repetition))
      poserRegle(maitre, ecrireRegle(s.repetition, momentDe(maitre, 'dtstart')!));
  }
  poserChamps(maitre, s);
  marquer(maitre, maintenant);
  return finir(agenda);
}

export function retirerOccurrence(ics: string, occurrence: string, maintenant: Date): string {
  const { agenda, maitre, debut, exceptionDe } = ouvrir(ics);
  const prevue = prevueDans(maitre, debut, occurrence);
  const e = exceptionDe(occurrence);
  if (e) agenda.removeSubcomponent(e);
  ajouterDate(maitre, 'exdate', prevue);
  marquer(maitre, maintenant);
  return finir(agenda);
}

// Google et Outlook ignorent CONFERENCE : sans le lieu ni les notes, l'invité n'a le lien que dans
// le mail, pas dans son agenda.
function montrerVisio(e: ICAL.Component) {
  const lien = lienVisioDe(e);
  if (!lien) return;
  if (!texteDe(e, 'location')) poser(e, 'location', lien);
  const notes = texteDe(e, 'description');
  if (!notes?.includes(lien))
    poser(e, 'description', [`Rejoindre la visio : ${lien}`, notes].filter(Boolean).join('\n\n'));
}

// Ce que reçoit un invité : l'événement (ou une seule de ses dates), sans ce qui ne regarde que Marc.
export function invitation(
  ics: string,
  {
    methode,
    occurrence,
    organisateur,
    invites,
    maintenant,
    uid,
    aRepondre = false,
  }: {
    methode: Methode;
    occurrence?: string | undefined;
    organisateur: Personne;
    invites: Personne[];
    maintenant: Date;
  } & Envoi,
): string {
  const { agenda, maitre, debut, exceptionDe } = ouvrir(ics);
  if (occurrence) {
    const seule = exceptionDe(occurrence) ?? detacher(maitre, debut, occurrence);
    agenda.removeAllSubcomponents('vevent');
    agenda.addSubcomponent(seule);
  }
  for (const e of agenda.getAllSubcomponents('vevent')) {
    e.removeAllSubcomponents('valarm');
    e.removeAllProperties('x-simatis-os');
    poserInvites(e, invites, organisateur);
    // Google n'en écrit pas ; sans lui, la messagerie de l'invité ne lit pas l'invitation.
    poserOrganisateur(e, organisateur);
    for (const p of correspondants(e)) p.removeParameter('schedule-agent');
    if (uid) reprendreIdentite(e, uid);
    if (methode === 'CANCEL') {
      e.updatePropertyWithValue('status', 'CANCELLED');
      marquer(e, maintenant);
      continue;
    }
    // À version égale, une messagerie garde la dernière envoyée.
    e.updatePropertyWithValue('dtstamp', maintenantUtc(maintenant));
    montrerVisio(e);
    if (aRepondre) redemander(e);
  }
  agenda.updatePropertyWithValue('method', methode);
  return finir(agenda);
}

const PARTSTATS: Record<Reponse, string> = {
  oui: 'ACCEPTED',
  peut_etre: 'TENTATIVE',
  non: 'DECLINED',
  attente: 'NEEDS-ACTION',
};
function poserMaReponse(e: ICAL.Component, moi: string[], reponse: MaReponse): ICAL.Property {
  let p = e.getAllProperties('attendee').find((a) => moi.includes(adresseDe(a) ?? ''));
  if (!p) {
    p = new ICAL.Property('attendee', e);
    p.setValue(`mailto:${moi[0]}`);
    e.addProperty(p);
  }
  p.setParameter('partstat', PARTSTATS[reponse]);
  p.removeParameter('rsvp');
  return p;
}
const dateDe = (e: ICAL.Component) => {
  const prevue = momentDe(e, 'recurrence-id');
  return prevue ? identifiant(prevue) : '';
};
const numeroDe = (e: ICAL.Component) => Number(e.getFirstPropertyValue('sequence') ?? 0) || 0;

// Ce que l'agenda de Marc garde d'une invitation à laquelle il répond : l'événement de
// l'organisateur, sa réponse en plus. `actuel` : ce que son agenda en a déjà.
export function repondreIcs(
  recu: string,
  actuel: string | null,
  moi: string[],
  reponse: MaReponse,
): string {
  const [recue] = lireFichier(recu);
  recue!.removeAllProperties('method');
  const uid = lireInvitation(recu, moi)?.uid;
  // Marc répond à un rendez-vous : un autre, glissé dans le même fichier, n'entre pas dans son agenda.
  for (const e of recue!.getAllSubcomponents('vevent'))
    if (texteDe(e, 'uid') !== uid) recue!.removeSubcomponent(e);
  const recus = recue!.getAllSubcomponents('vevent');
  for (const e of recus) {
    // Le rappel de l'organisateur n'est pas celui de Marc, ni le lien vers une fiche de l'OS.
    e.removeAllSubcomponents('valarm');
    e.removeAllProperties('x-simatis-os');
  }
  const agenda = actuel ? lireFichier(actuel)[0]! : recue!;
  let miens = recus;
  if (actuel) {
    const deja = agenda.getAllSubcomponents('vevent');
    miens = recus.map((e) => {
      const avant = deja.find((d) => dateDe(d) === dateDe(e));
      // Un mail plus ancien que ce que l'agenda sait déjà : seule la réponse compte.
      if (avant && numeroDe(avant) > numeroDe(e)) return avant;
      for (const rappel of avant?.getAllSubcomponents('valarm') ?? []) e.addSubcomponent(rappel);
      const idOs = avant?.getFirstPropertyValue('x-simatis-os');
      if (idOs) e.updatePropertyWithValue('x-simatis-os', idOs);
      return e;
    });
    // Toute la série redonnée : ce qu'une date avait de différent n'y est plus, sauf s'il le redit.
    const tout = miens.some((e) => !deja.includes(e) && dateDe(e) === '');
    for (const d of deja)
      if (!miens.includes(d) && (tout || miens.some((e) => dateDe(e) === dateDe(d))))
        agenda.removeSubcomponent(d);
    for (const e of miens) if (!deja.includes(e)) agenda.addSubcomponent(e);
    const fuseaux = new Set(agenda.getAllSubcomponents('vtimezone').map((z) => texteDe(z, 'tzid')));
    for (const z of recue!.getAllSubcomponents('vtimezone'))
      if (!fuseaux.has(texteDe(z, 'tzid'))) agenda.addSubcomponent(z);
  }
  for (const e of miens) poserMaReponse(e, moi, reponse);
  return finir(agenda);
}

const DANS_UNE_REPONSE = [
  'uid',
  'sequence',
  'recurrence-id',
  'dtstart',
  'dtend',
  'duration',
  'rrule',
  'organizer',
  'summary',
];
// Le fichier joint au mail de réponse : la messagerie de l'organisateur y lit qui vient.
export function reponseIcs(
  recu: string,
  moi: string[],
  reponse: MaReponse,
  maintenant: Date,
): string {
  const { agenda, maitre, exceptions } = ouvrir(recu);
  for (const e of exceptions) agenda.removeSubcomponent(e);
  const qui = poserMaReponse(maitre, moi, reponse);
  for (const p of maitre.getAllProperties())
    if (p !== qui && !DANS_UNE_REPONSE.includes(p.name)) maitre.removeProperty(p);
  maitre.removeAllSubcomponents('valarm');
  maitre.updatePropertyWithValue('dtstamp', maintenantUtc(maintenant));
  agenda.updatePropertyWithValue('method', 'REPLY');
  return finir(agenda);
}

type MomentGoogle = { dateTime: string; timeZone: string } | { date: string };
// Les dates et la répétition, telles que Google les demande.
export function pourGoogle(ics: string): {
  start: MomentGoogle;
  end: MomentGoogle;
  recurrence: string[];
} {
  const { maitre, debut } = ouvrir(ics);
  // Google refuse les fuseaux qu'un fichier nomme à sa façon.
  const inconnu = ({ tzid }: Fuseau) => tzid !== null && !deNom(tzid);
  const ecrire = (m: Moment): MomentGoogle => {
    if (m.mur.isDate) return { date: jourDe(m.mur) };
    const { mur, fuseau } = inconnu(m.fuseau) ? { mur: paris.mur(instant(m)), fuseau: paris } : m;
    return { dateTime: flottant(mur).toString(), timeZone: fuseau.tzid ?? 'UTC' };
  };
  const enUtc = (d: Date) => d.toISOString().replace(/[-:]|\.\d+/g, '');
  return {
    start: ecrire(debut),
    end: ecrire({ ...debut, mur: finAuMur(debut, dureeDe(maitre, debut)) }),
    recurrence: ['rrule', 'rdate', 'exdate'].flatMap((nom) =>
      maitre.getAllProperties(nom).map((p) => {
        const moments = nom === 'rrule' ? [] : momentsDeLa(p);
        return moments.some((m) => inconnu(m.fuseau))
          ? `${nom.toUpperCase()}:${moments.map((m) => enUtc(instant(m))).join(',')}`
          : p.toICALString();
      }),
    ),
  };
}
