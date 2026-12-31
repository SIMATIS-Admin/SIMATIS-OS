import { DavError } from '../agenda/dav.js';
import { PanneAgenda } from '../agenda/panne.js';
import { GesteImpossible, ModifieAilleurs } from '../agenda/types.js';
import { GoogleError } from '../connecteurs/google/oauth.js';
import { technique } from '../db/technique.js';

export class SiteInjoignable extends Error {}

const LISIBLES = [
  SiteInjoignable,
  GesteImpossible,
  ModifieAilleurs,
  PanneAgenda,
  DavError,
  GoogleError,
];

// Ce que Marc lit. Le message d'une erreur de base cite la requête et ses valeurs, donc le visiteur.
export const raisonDe = (erreur: unknown): string =>
  erreur instanceof Error && LISIBLES.some((c) => erreur instanceof c)
    ? erreur.message
    : `Erreur technique (${technique(erreur)}).`;
