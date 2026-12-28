import type { CSSProperties } from 'react';
import type { LibelleMail } from '../../messages.js';
import { dernierSegment } from './Colonne.js';
import { teinteLibelle } from './textes.js';

export const Etiquette = ({ libelle }: { libelle: LibelleMail }) => (
  <span
    className="mails-etiquette"
    title={libelle.nom}
    style={{ '--c': teinteLibelle(libelle.fond) } as CSSProperties}
  >
    {dernierSegment(libelle.nom)}
  </span>
);
