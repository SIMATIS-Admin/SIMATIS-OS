import type { CleSeanceCockpit, ElementProgramme } from '../../api.js';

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

export const fin = (e: ElementProgramme) =>
  e.debut ? Date.parse(e.debut) + e.minutes * 60_000 : Number.NaN;
