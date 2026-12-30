// Le message d'une invitation, écrit d'après les réglages du formulaire puis laissé à Marc : ce qu'il
// a retouché lui appartient, seuls la date, le thème, le prénom et la fin suivent encore.

// À l'horloge de Paris ; `de` en minutes depuis minuit.
export type Quand = { jour: string; de: number; journee: boolean };
export type Rythme = 'semaine' | 'quinzaine' | 'mois';
export type Invitation = {
  nature: 'visio' | 'rdv';
  // Null quand il n'y a pas une seule personne au prénom connu.
  prenom: string | null;
  quand: Quand;
  leJourMeme: boolean;
  // L'horaire que le client avait donné dans son dernier mail.
  confirme: Quand | null;
  theme: string;
  lieu: string;
  rythme: Rythme | null;
  // Le dernier jour d'une répétition ; null sans fin.
  jusquau: string | null;
  // Le client en a déjà une : celle-ci prend sa place, ou la même repart.
  deja: 'remplacee' | 'renvoyee' | null;
  // Null : l'OS juge d'après `confirme`.
  convenu: boolean | null;
  accord: boolean;
};

export const ACCORD =
  'Avec votre accord, j’enregistrerai notre échange pour en écrire le compte rendu.';
const REMPLACE =
  'Je change d’outil d’agenda : cette invitation remplace la précédente. Pouvez-vous l’accepter à nouveau, pour la garder dans votre agenda ?';
const RYTHMES: Record<Rythme, string> = {
  semaine: 'puis chaque semaine',
  quinzaine: 'puis tous les quinze jours',
  mois: 'puis chaque mois',
};

// « 24 juin 2027 » : la fin d'une série tombe souvent une autre année.
export const rythmeDit = (rythme: Rythme, jusquau: string | null): string =>
  RYTHMES[rythme] +
  (jusquau
    ? ` jusqu’au ${dire(jusquau, { day: 'numeric', month: 'long', year: 'numeric' }).replace(/^1 /, '1er ')}`
    : '');

const dire = (jour: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${jour}T12:00:00Z`).toLocaleDateString('fr-FR', { ...options, timeZone: 'UTC' });
const jourDit = (jour: string) =>
  dire(jour, { weekday: 'long', day: 'numeric', month: 'long' }).replace(/ 1 /, ' 1er ');
const semaine = (jour: string) => dire(jour, { weekday: 'long' });
const heureDite = (minutes: number) => {
  const m = minutes % 60;
  return `${Math.floor(minutes / 60)} h${m ? ` ${String(m).padStart(2, '0')}` : ''}`;
};
export const quandDit = (q: Quand) =>
  q.journee ? jourDit(q.jour) : `${jourDit(q.jour)} à ${heureDite(q.de)}`;

const memeQuand = (a: Quand, b: Quand) =>
  a.jour === b.jour && a.journee === b.journee && a.de === b.de;
const change = (i: Invitation) => i.confirme !== null && !memeQuand(i.quand, i.confirme);
export const estConvenu = (i: Invitation) => i.convenu ?? !change(i);

// Une majuscule de début de phrase tombe ; un sigle garde les siennes.
const themeDit = (theme: string) =>
  theme.trim().replace(/^\p{Lu}(?=\p{Ll})/u, (lettre) => lettre.toLowerCase());

function morceaux(i: Invitation) {
  const theme = themeDit(i.theme);
  const bientot = i.leJourMeme ? 'À tout à l’heure,' : `À ${semaine(i.quand.jour)},`;
  return {
    salut: i.prenom ? `Bonjour ${i.prenom},` : 'Bonjour,',
    quand: quandDit(i.quand) + (i.rythme ? `, ${rythmeDit(i.rythme, i.jusquau)}` : ''),
    lieu: i.nature === 'rdv' && i.lieu.trim() ? `, ${i.lieu.trim()}` : '',
    theme: theme ? ` : ${theme}` : '',
    fin: estConvenu(i) ? bientot : 'Bien à vous,',
  };
}

function annonce(i: Invitation): string {
  const { quand, lieu, theme } = morceaux(i);
  const visio = i.nature === 'visio';
  if (i.deja === 'renvoyee')
    return `Je vous renvoie l’invitation à ${visio ? 'notre visio' : 'notre rendez-vous'} du ${quand}${lieu}${theme}.\n\nPouvez-vous l’accepter, pour la garder dans votre agenda ?`;
  if (estConvenu(i))
    return visio
      ? `Comme convenu ensemble, voici ci-dessous le lien pour notre visio du ${quand}${theme}.`
      : `Comme convenu ensemble, je vous confirme notre rendez-vous du ${quand}${lieu}${theme}.`;
  const debut = `Je vous propose${change(i) ? ' plutôt' : ''} le ${quand}${lieu}${lieu && ','} pour`;
  return visio
    ? `${debut} notre visio${theme}. Est-ce possible pour vous ?\n\nVoici ci-dessous le lien pour nous connecter.`
    : `${debut} notre rendez-vous${theme}. Est-ce possible pour vous ?`;
}

const demande = (i: Invitation) => i.nature === 'visio' && i.accord;
export function rediger(i: Invitation): string {
  const { salut, fin } = morceaux(i);
  return [
    salut,
    annonce(i),
    ...(i.deja === 'remplacee' ? [REMPLACE] : []),
    ...(demande(i) ? [ACCORD] : []),
    fin,
  ].join('\n\n');
}

export const objet = (i: Invitation): string => {
  const nom = i.nature === 'visio' ? 'Notre visio' : 'Notre rendez-vous';
  const theme = themeDit(i.theme);
  return theme ? `${nom} : ${theme}` : `${nom} du ${jourDit(i.quand.jour)}`;
};

// « J’ai bien enregistré votre demande » n'en est pas une.
export const demandeAccord = (texte: string) => /enregistr(?!é)/i.test(texte);

// « à 10 h » n'est que le début de « à 10 h 30 » et de « à 10 heures » : c'est une autre heure, à Marc.
const SUITE = /^(?:eures?(?!\p{L})|\s*\d)/u;
function remplacer(texte: string, avant: string, apres: string): string {
  if (avant === '' || avant === apres) return texte;
  const ou = texte.indexOf(avant);
  if (ou === -1) return texte;
  const reste = texte.slice(ou + avant.length);
  return SUITE.test(reste) ? texte : texte.slice(0, ou) + apres + reste;
}
const remplacerDernier = (texte: string, avant: string, apres: string) => {
  const ou = texte.lastIndexOf(avant);
  return ou === -1 ? texte : texte.slice(0, ou) + apres + texte.slice(ou + avant.length);
};

export function suivre(texte: string, avant: Invitation, apres: Invitation): string {
  if (texte === rediger(avant)) return rediger(apres);
  const [a, b] = [morceaux(avant), morceaux(apres)];
  const phrase = annonce(avant);
  let suivi = texte;
  if (suivi.includes(phrase)) suivi = remplacer(suivi, phrase, annonce(apres));
  else {
    // D'un bloc quand Marc les a laissés ensemble, sinon chacun là où il est.
    const [x, y] = [a.quand + a.lieu + a.theme, b.quand + b.lieu + b.theme];
    if (suivi.includes(x)) suivi = remplacer(suivi, x, y);
    else
      for (const cle of ['lieu', 'theme', 'quand'] as const)
        suivi = remplacer(suivi, a[cle], b[cle]);
  }
  suivi = remplacerDernier(remplacer(suivi, a.salut, b.salut), a.fin, b.fin);
  if (demande(avant) && !demande(apres)) suivi = remplacer(suivi, `\n\n${ACCORD}`, '');
  if (!demande(avant) && demande(apres) && !demandeAccord(suivi)) {
    const fin = `\n\n${b.fin}`;
    suivi = suivi.includes(fin)
      ? remplacerDernier(suivi, fin, `\n\n${ACCORD}${fin}`)
      : `${suivi}\n\n${ACCORD}`;
  }
  return suivi;
}

// Un objet retouché garde ses mots : le jour et le thème suivent.
export function suivreObjet(sien: string, avant: Invitation, apres: Invitation): string {
  if (sien === objet(avant)) return objet(apres);
  const jour = remplacer(sien, jourDit(avant.quand.jour), jourDit(apres.quand.jour));
  return remplacer(jour, themeDit(avant.theme), themeDit(apres.theme));
}

const JOURS = 'lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche';
const MOIS = 'janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre';
// « 9 h », « 9h30 », « 9 heures 30 », « 9:30 ».
const HEURE = '(\\d{1,2})\\s*(?:h(?:eures?)?(?:\\s*(\\d{2}))?|:(\\d{2}))(?![\\p{L}\\d])';
const DATE = new RegExp(
  `(?<![\\p{L}\\d])(?:(?<jour>${JOURS})(?:\\s+(?<quantieme>\\d{1,2})(?:er)?(?!\\d|\\s*[h:]))?|(?<seul>\\d{1,2})(?:er)?(?=\\s+(?:${MOIS})))` +
    `(?:\\s+(?<mois>${MOIS})(?:\\s+(?<annee>20\\d{2})(?!\\d))?)?` +
    `(?<a>,?\\s+(?:(?:à|de|dès|vers)\\s+)?${HEURE}(?:\\s*(?:à|-|–)\\s*${HEURE})?)?`,
  'giu',
);
const FIN = new RegExp(`(?<!\\p{L})À (${JOURS}),`, 'u');

type Lu = Partial<Record<'jour' | 'quantieme' | 'seul' | 'mois' | 'annee' | 'a', string>>;
// Où commence l'heure parmi ce que DATE retient, après les six morceaux nommés.
const DEBUT_HEURE = 7;

// Ce que le mail dit et ce qu'il devrait dire, quand une date écrite à la main contredit le créneau.
export function dateFausse(texte: string, i: Invitation): { lu: string; juste: string } | null {
  const colle = ({ jour, quantieme, seul, mois, annee }: Lu, minutes: number | null, q: Quand) =>
    (!jour || jour.toLowerCase() === semaine(q.jour)) &&
    (!(quantieme ?? seul) || Number(quantieme ?? seul) === Number(q.jour.slice(8))) &&
    (!mois || mois.toLowerCase() === dire(q.jour, { month: 'long' })) &&
    (!annee || annee === q.jour.slice(0, 4)) &&
    (minutes === null || q.journee || minutes === q.de);
  for (const trouve of texte.matchAll(DATE)) {
    const lu = trouve.groups as Lu;
    const [heure, h, deuxPoints] = trouve.slice(DEBUT_HEURE);
    const minutes = heure ? Number(heure) * 60 + Number(h ?? deuxPoints ?? 0) : null;
    // « mardi dernier », « notre échange du 3 janvier » ne parlent pas du rendez-vous.
    if (minutes === null && !lu.quantieme) continue;
    if (colle(lu, minutes, i.quand) || (i.confirme && colle(lu, minutes, i.confirme))) continue;
    return {
      lu: trouve[0],
      juste: minutes === null ? jourDit(i.quand.jour) : quandDit(i.quand),
    };
  }
  const fin = FIN.exec(texte);
  if (fin && fin[1] !== semaine(i.quand.jour))
    return { lu: fin[0], juste: `À ${semaine(i.quand.jour)},` };
  return null;
}

export const convenuATort = (texte: string, i: Invitation) =>
  !estConvenu(i) && /comme (convenu|prévu)/i.test(texte);

export const visioATort = (texte: string, i: Invitation) =>
  i.nature === 'rdv' && /(?<!\p{L})(?:visio|lien)(?!\p{L})/iu.test(texte);
