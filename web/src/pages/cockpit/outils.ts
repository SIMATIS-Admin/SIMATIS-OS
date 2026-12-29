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

// « 45 min prévues », « 1 h 30 prévue », « 2 h prévues ».
export const pluriel = (minutes: number) =>
  (minutes < 60 ? minutes : minutes / 60) >= 2 ? 's' : '';

// Un temps estimé ou restant n'est pas connu à la minute : au-delà de vingt, il se dit par cinq,
// vers le bas pour ne pas promettre trop.
export const arrondir = (minutes: number) => (minutes < 20 ? minutes : Math.floor(minutes / 5) * 5);

// « 10 min » ou « 1 h 10 » ne se coupe pas en fin de ligne.
export const insecable = (texte: string) =>
  texte.replace(/(\d) (?=(?:h|min|minutes?)\b)/g, '$1\u00a0').replace(/(\sh) (?=\d)/g, '$1\u00a0');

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

// Pourquoi l'OS n'a pas répondu, en mots de pilote. Le code et l'adresse restent dans la console.
export const raisonDe = (e: unknown) => {
  if (e instanceof TypeError) return "L'OS ne répond pas : vérifiez votre connexion.";
  const texte = e instanceof Error ? e.message : String(e);
  return /^Erreur \d+ sur /.test(texte) ? "L'OS a rencontré une erreur." : texte;
};

// « mardi 12 janvier », « 1er février ».
export const jourEnLettres = (jour: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${jour}T12:00:00Z`)
    .toLocaleDateString('fr-FR', { timeZone: 'UTC', ...options })
    .replace(/(^| )1 /, '$11er ');

// « Mardi 12 janvier ».
export const dateLongue = (jour: string) => {
  const texte = jourEnLettres(jour, { weekday: 'long', day: 'numeric', month: 'long' });
  return texte.charAt(0).toUpperCase() + texte.slice(1);
};
// « à jeudi », ou « au lundi 4 janvier » quand le nom du jour ne suffit plus.
export const dateDeReport = (vers: string, jour: string) => {
  const proche = Date.parse(vers) - Date.parse(jour) < 7 * 86_400_000;
  const semaine = jourEnLettres(vers, { weekday: 'long' });
  return proche
    ? { quand: `à ${semaine}`, court: `à ${semaine}` }
    : {
        quand: `au ${jourEnLettres(vers, { weekday: 'long', day: 'numeric', month: 'long' })}`,
        court: `au ${jourEnLettres(vers, { day: 'numeric', month: 'short' })}`,
      };
};

// Écriture HubSpot non autorisée. La case « fait » répond aussi `simulation: false`, d'où la valeur.
export const simulee = (r: unknown): r is { message?: string } =>
  typeof r === 'object' && r !== null && 'simulation' in r && r.simulation === true;
// Modifier ou créer une tâche en simulation n'a rien changé : cela se signale comme un refus.
export const verifier = (r: unknown) => {
  if (simulee(r)) throw new Error(r.message ?? "Simulation : rien n'a été modifié.");
};
