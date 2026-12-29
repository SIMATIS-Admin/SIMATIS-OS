// Week dates in Paris time, whatever the browser's time zone.
const FUSEAU = 'Europe/Paris';

const jourFmt = new Intl.DateTimeFormat('en-CA', { timeZone: FUSEAU });
const heureFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: FUSEAU,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export const jourParis = (iso: string) => jourFmt.format(new Date(iso));
export const heureParis = (iso: string) => heureFmt.format(new Date(iso));

// Offset of Paris from UTC at a given instant, in minutes.
function decalage(instant: number): number {
  const nom = new Intl.DateTimeFormat('en-US', { timeZone: FUSEAU, timeZoneName: 'longOffset' })
    .formatToParts(new Date(instant))
    .find((x) => x.type === 'timeZoneName')?.value;
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(nom ?? '');
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
}

export const parisVersIso = (jour: string, hhmm: string) => {
  const [y, mo, d] = jour.split('-').map(Number) as [number, number, number];
  const [h, mi] = hhmm.split(':').map(Number) as [number, number];
  const naif = Date.UTC(y, mo - 1, d, h, mi);
  const premier = naif - decalage(naif) * 60_000;
  return new Date(naif - decalage(premier) * 60_000).toISOString();
};

// Same Paris time on another day (9:00 for a task without a due date).
export const memeHeure = (iso: string | null, jour: string) =>
  parisVersIso(jour, iso ? heureParis(iso) : '09:00');
