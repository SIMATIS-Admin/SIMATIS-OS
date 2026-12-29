import { GoogleError } from '../connecteurs/google/oauth.js';
import { technique } from '../messages/passage.js';
import { DavError } from './dav.js';

// Une panne dont le message est écrit pour Marc.
export class PanneAgenda extends Error {}

// Le message d'une erreur de base cite les valeurs écrites, donc des rendez-vous.
export const raisonDe = (erreur: unknown): string =>
  erreur instanceof GoogleError || erreur instanceof DavError || erreur instanceof PanneAgenda
    ? erreur.message
    : `L’agenda n’a pas pu être copié (${technique(erreur)}).`;
