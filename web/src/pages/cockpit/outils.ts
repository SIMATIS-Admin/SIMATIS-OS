import type { CleSeanceCockpit } from '../../api.js';

export const UNITES: Record<CleSeanceCockpit, [string, string]> = {
  mails: ['mail', 'mails'],
  salesnav: ['demande', 'demandes'],
  marketing: ['envoi', 'envois'],
};
export const estCleSeance = (id: string): id is CleSeanceCockpit => Object.hasOwn(UNITES, id);

export const duree = (minutes: number) => {
  if (minutes < 60) return `${minutes} min`;
  const reste = minutes % 60;
  return `${Math.floor(minutes / 60)} h${reste ? ` ${String(reste).padStart(2, '0')}` : ''}`;
};

// « 14 h 30 », « 9 h » : l'heure de Paris, quel que soit le fuseau du navigateur.
export const heureLisible = (instant: string | number) => {
  const [h, m] = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris',
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .formatToParts(new Date(instant))
    .filter((p) => p.type === 'hour' || p.type === 'minute')
    .map((p) => p.value);
  return `${Number(h)} h${m === '00' ? '' : ` ${m}`}`;
};
