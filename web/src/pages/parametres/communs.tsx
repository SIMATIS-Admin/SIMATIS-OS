import type { ReactNode } from 'react';
import { Icon } from '../../icons.js';

export const Verrou = ({ children }: { children: ReactNode }) => (
  <p className="small muted verrou">
    <Icon name="lock" />
    {children}
  </p>
);

export const Echec = ({ children }: { children: ReactNode }) => (
  <p className="small" role="alert" style={{ color: 'var(--red)' }}>
    {children}
  </p>
);

export const depuis = (iso: string | null) => {
  if (!iso) return 'jamais';
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  const heures = Math.round(minutes / 60);
  return heures < 24 ? `il y a ${heures} h` : `il y a ${Math.round(heures / 24)} j`;
};

export const messageDe = (e: unknown) => (e instanceof Error ? e.message : String(e));
