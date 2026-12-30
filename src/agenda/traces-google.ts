// Ce que l'export de Google a laissé dans la description d'un événement importé.

// L'import perd les invités ; leurs adresses y ont été recopiées à la main.
const INVITES = /^Invités \(copie Google\) :.*$/gm;
// « -::~:~::~:~: … ::- », avec l'ancien lien et ses numéros de téléphone.
const BLOC_MEET = /-::~:~::[~:]*::-[\s\S]*?-::~:~::[~:]*::-/g;

const sans = (motif: RegExp) => (description: string | null) =>
  description
    ?.replace(motif, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim() || null;
export const sansInvitesGoogle = sans(INVITES);
export const sansBlocMeet = sans(BLOC_MEET);
export const estMeet = (lien: string | null) => /^https:\/\/meet\.google\.com\//i.test(lien ?? '');
