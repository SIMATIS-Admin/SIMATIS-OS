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
  // Null : l'OS juge d'après `confirme`.
  convenu: boolean | null;
  accord: boolean;
};

export const ACCORD =
  'Avec votre accord, j’enregistrerai notre échange pour en écrire le compte rendu.';
const RYTHMES: Record<Rythme, string> = {
  semaine: 'puis chaque semaine',
  quinzaine: 'puis tous les quinze jours',
  mois: 'puis chaque mois',
};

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
    quand: quandDit(i.quand) + (i.rythme ? `, ${RYTHMES[i.rythme]}` : ''),
    lieu: i.nature === 'rdv' && i.lieu.trim() ? `, ${i.lieu.trim()}` : '',
    theme: theme ? ` : ${theme}` : '',
    fin: estConvenu(i) ? bientot : 'Bien à vous,',
  };
}

function annonce(i: Invitation): string {
  const { quand, lieu, theme } = morceaux(i);
  const visio = i.nature === 'visio';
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
  return [salut, annonce(i), ...(demande(i) ? [ACCORD] : []), fin].join('\n\n');
}

export const objet = (i: Invitation): string => {
  const nom = i.nature === 'visio' ? 'Notre visio' : 'Notre rendez-vous';
  const theme = themeDit(i.theme);
  return theme ? `${nom} : ${theme}` : `${nom} du ${jourDit(i.quand.jour)}`;
};

export const demandeAccord = (texte: string) => /enregistr/i.test(texte);

const remplacer = (texte: string, avant: string, apres: string) =>
  avant === '' || avant === apres ? texte : texte.replace(avant, () => apres);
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

const JOURS = 'lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche';
const MOIS = 'janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre';
const DATE = new RegExp(
  `(?<!\\p{L})(${JOURS})(?:\\s+(\\d{1,2})(?:er)?(?!\\d|\\s*h))?(?:\\s+(${MOIS}))?(?:\\s*(?:à|,)?\\s+(\\d{1,2})\\s*h(?:\\s*(\\d{2}))?)?`,
  'giu',
);
const FIN = new RegExp(`(?<!\\p{L})À (${JOURS}),`, 'u');

// Ce que le mail dit et ce qu'il devrait dire, quand une date écrite à la main contredit le créneau.
export function dateFausse(texte: string, i: Invitation): { lu: string; juste: string } | null {
  const colle = (lu: RegExpMatchArray, q: Quand) => {
    const [, jour, quantieme, mois, heure, minute] = lu;
    return (
      jour!.toLowerCase() === semaine(q.jour) &&
      (!quantieme || Number(quantieme) === Number(q.jour.slice(8))) &&
      (!mois || mois.toLowerCase() === dire(q.jour, { month: 'long' })) &&
      (!heure || q.journee || Number(heure) * 60 + Number(minute ?? 0) === q.de)
    );
  };
  for (const lu of texte.matchAll(DATE)) {
    // « mardi dernier » ne parle pas du rendez-vous.
    if (!lu[2] && !lu[4]) continue;
    if (colle(lu, i.quand) || (i.confirme && colle(lu, i.confirme))) continue;
    return { lu: lu[0], juste: lu[4] ? quandDit(i.quand) : jourDit(i.quand.jour) };
  }
  const fin = FIN.exec(texte);
  if (fin && fin[1] !== semaine(i.quand.jour))
    return { lu: fin[0], juste: `À ${semaine(i.quand.jour)},` };
  return null;
}

export const convenuATort = (texte: string, i: Invitation) =>
  !estConvenu(i) && /comme (convenu|prévu)/i.test(texte);
