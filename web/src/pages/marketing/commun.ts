import { urlPhotoMarketing, type PublicationMarketing } from '../../api.js';
import { mesureur } from './mesure.js';
import { composer, visuelAffiche, type Visuel } from './visuel.js';

export const ETATS = {
  publiee: 'Publiée',
  passee: 'Passée',
  validee: 'Validée',
  a_relire: 'À relire',
} as const;

export type Agir = (action: () => Promise<unknown>) => void;

export const dessin = (
  slug: string,
  marque: string,
  p: PublicationMarketing,
  visuel: Visuel = visuelAffiche(p),
) =>
  composer(
    visuel,
    { marque, photo: p.photo ? urlPhotoMarketing(slug, p.id, p.photo) : undefined },
    mesureur(),
  );
