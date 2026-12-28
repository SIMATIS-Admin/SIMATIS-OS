import { z } from 'zod';
import type { Instance } from '../instances/schema.js';
import { marketingActif } from '../marketing/actif.js';
import type { CleRoutine } from './schema.js';

// The four routines of the mockup, plus the Inbox one (data.js routinesStd, v-plateforme.js PARAMS_DEF): what each one
// does, the Claude skill that runs it, and the settings the pilot changes without touching the skill.
export const HEURES = ['6h00', '6h30', '7h00', '7h30', '8h00', '8h30', '9h00'] as const;
const JOURS = ['Jours ouvrés', 'Du lundi au jeudi', 'Tous les jours'] as const;
const PLAGES = [
  '9h30-12h00 et 14h00-17h00',
  '9h00-12h00 seulement',
  '14h00-18h00 seulement',
] as const;
const DECLENCHEMENTS = [
  'Après chaque envoi de relances',
  'Chaque jour à 18h00',
  'À la demande seulement',
] as const;

const DECLENCHEMENTS_BASE = [
  'Après chaque rapprochement de boîte mail',
  'À la demande seulement',
] as const;

const DECLENCHEMENTS_LINKEDIN = [
  'Une fois par jour, si de nouveaux messages sont arrivés',
  'À la demande seulement',
] as const;

export const DECLENCHEMENTS_TRI = ['Après chaque routine Inbox', 'À la demande seulement'] as const;

// Jour de préparation des publications ; l'ordre donne le rang du jour (lundi = 1).
export const JOURS_SEMAINE = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi'] as const;

export const paramsSchemas = {
  inbox: z.object({
    heure: z.enum(HEURES),
    jours: z.enum(JOURS),
  }),
  quotidienne: z.object({
    heure: z.enum(HEURES),
    jours: z.enum(JOURS),
    canaux: z.array(z.enum(['email', 'appel'])).max(2),
    retard: z.number().int().min(0).max(90),
    // Mails préparés qui peuvent attendre la relecture du pilote. L'ancien `max` comptait par
    // exécution : enregistré partout sans avoir été choisi, il est ignoré.
    aRelire: z.number().int().min(1).max(50),
    creneaux: z.number().int().min(0).max(3),
    delai: z.number().int().min(1).max(15),
    plages: z.enum(PLAGES),
  }),
  nettoyage: z.object({
    declenchement: z.enum(DECLENCHEMENTS),
    suivi: z.number().int().min(1).max(60),
  }),
  hebdo: z.object({
    jour: z.enum(['Lundi', 'Vendredi']),
    heure: z.enum(HEURES),
  }),
  evenement: z.object({
    devis: z.number().int().min(3).max(30),
    stop: z.boolean(),
  }),
  base: z.object({
    declenchement: z.enum(DECLENCHEMENTS_BASE),
  }),
  linkedin: z.object({
    declenchement: z.enum(DECLENCHEMENTS_LINKEDIN),
  }),
  // Aucun réglage : l'envoi se déclenche au clic du pilote, les règles sont celles de la page SalesNav.
  salesnav: z.object({}),
  marketing: z.object({
    jour: z.enum(JOURS_SEMAINE),
    heure: z.enum(HEURES),
  }),
  // Aucun réglage : l'arrivée d'une question la déclenche.
  question: z.object({}),
  // Aucun réglage : lancée depuis les réglages de l'objectif d'activité, jamais à heure fixe.
  objectif: z.object({}),
  tri: z.object({
    declenchement: z.enum(DECLENCHEMENTS_TRI),
  }),
} satisfies Record<CleRoutine, z.ZodObject>;

export type ParamsQuotidienne = z.infer<typeof paramsSchemas.quotidienne>;

export const PARAMS_DEFAUT: { [K in CleRoutine]: z.infer<(typeof paramsSchemas)[K]> } = {
  // Before the daily follow-up routine (7h00), so the pilot finds the Inbox ready.
  inbox: { heure: '6h30', jours: 'Jours ouvrés' },
  quotidienne: {
    heure: '7h00',
    jours: 'Jours ouvrés',
    aRelire: 8,
    canaux: ['email', 'appel'],
    retard: 30,
    creneaux: 3,
    delai: 3,
    plages: '9h30-12h00 et 14h00-17h00',
  },
  nettoyage: { declenchement: 'Après chaque envoi de relances', suivi: 21 },
  hebdo: { jour: 'Lundi', heure: '8h00' },
  evenement: { devis: 10, stop: true },
  base: { declenchement: 'Après chaque rapprochement de boîte mail' },
  linkedin: { declenchement: 'Une fois par jour, si de nouveaux messages sont arrivés' },
  salesnav: {},
  question: {},
  objectif: {},
  tri: { declenchement: 'Après chaque routine Inbox' },
  marketing: { jour: 'Vendredi', heure: '8h00' },
};

// Steps that need a connection stop the run when the instance does not have it.
export type Etape = { texte: string; besoin?: 'messagerie' | 'agenda' };
const e = (texte: string, besoin?: Etape['besoin']): Etape =>
  besoin ? { texte, besoin } : { texte };

// `cerveau`: the workstation's runner opens the second brain folder to this routine only.
// `pause`: created paused, the pilot turns it on (it drives his browser, not only the OS).
export const ROUTINES: {
  cle: CleRoutine;
  nom: string;
  skill: string;
  etapes: Etape[];
  cerveau?: true;
  pause?: true;
}[] = [
  {
    cle: 'inbox',
    nom: 'Routine Inbox',
    // Private skill of the workstation: it reads mail, agenda and second brain with its own tools.
    skill: 'alimenter-inbox',
    cerveau: true,
    etapes: [
      e('Lire les sujets traités depuis le dernier passage'),
      e('Reporter le traitement et exporter les notes validées dans le second cerveau'),
      e('Chercher les nouveaux sujets (messagerie, agenda, second cerveau)', 'messagerie'),
      e("Déposer les nouveaux sujets dans l'Inbox"),
    ],
  },
  {
    cle: 'quotidienne',
    nom: 'Routine quotidienne de relance',
    skill: 'relance-quotidienne',
    etapes: [
      e('Lire les tâches de relance échues et du jour'),
      e("Vérifier l'historique de messagerie de chaque contact", 'messagerie'),
      e("Chercher des créneaux libres dans l'agenda", 'agenda'),
      e('Rédiger les brouillons, à valider', 'messagerie'),
      e("Préparer les fiches et le planning d'appels"),
      e('Produire le brief du jour'),
    ],
  },
  {
    cle: 'nettoyage',
    nom: 'Nettoyage des tâches après relance',
    skill: 'nettoyage-taches',
    etapes: [
      e('Constater dans la messagerie les relances réellement envoyées', 'messagerie'),
      e('Repérer les tâches à clôturer'),
      e('Proposer les tâches de suivi à recréer, à valider'),
    ],
  },
  {
    cle: 'hebdo',
    nom: 'Revue hebdomadaire',
    skill: 'revue-hebdomadaire',
    etapes: [
      e('Relire le pipeline par niveau de score'),
      e('Lister les devis à relancer et les causes de perte'),
      e('Proposer des notes pour le second cerveau'),
    ],
  },
  {
    cle: 'evenement',
    nom: 'Sur événement',
    skill: 'sur-evenement',
    etapes: [
      e('Qualifier le nouveau lead'),
      e("Arrêter la séquence dès qu'un contact répond", 'messagerie'),
      e("Préparer la relance d'un devis sans réponse", 'messagerie'),
    ],
  },
  {
    cle: 'base',
    nom: 'Base vivante',
    skill: 'base-vivante',
    etapes: [
      e('Lire les imports en attente et leurs colonnes non reconnues'),
      e('Proposer la correspondance des colonnes et corriger les lignes signalées, dans le sas'),
      e('Classer les réponses reçues, à valider par le pilote'),
    ],
  },
  {
    cle: 'linkedin',
    nom: 'Messages LinkedIn',
    skill: 'lire-messages-linkedin',
    pause: true,
    etapes: [
      e("Lister les entrées LinkedIn dont le texte n'est pas encore lu"),
      e('Ouvrir chaque conversation dans le Chrome du pilote et lire le message'),
      e("Enregistrer le texte complet dans l'entrée de l'Inbox"),
    ],
  },
  {
    cle: 'salesnav',
    nom: 'Envoi SalesNav',
    skill: 'envoyer-demande-salesnav',
    pause: true,
    etapes: [
      e('Lire la demande de connexion validée par le pilote'),
      e('Ouvrir le profil dans le Chrome du pilote et vérifier que le nom correspond'),
      e('Envoyer la demande avec la note validée, une seule à la fois'),
      e("Rendre compte à l'OS : envoyée, déjà connecté, introuvable ou avertissement"),
    ],
  },
  {
    cle: 'marketing',
    nom: 'Publications',
    skill: 'preparer-publications',
    cerveau: true,
    etapes: [
      e('Lire le plan et les jours à préparer'),
      e('Rédiger les propositions'),
      e("Les déposer dans l'OS"),
    ],
  },
  {
    cle: 'question',
    nom: 'Question d’un partenaire',
    skill: 'repondre-partenaire',
    cerveau: true,
    etapes: [
      e('Lire les questions en attente'),
      e('Chercher les faits dans le second cerveau'),
      e('Répondre aux questions informatives, préparer les autres'),
    ],
  },
  {
    cle: 'objectif',
    nom: 'Taux de l’entonnoir',
    skill: 'estimer-entonnoir',
    etapes: [
      e("Lire l'objectif d'activité et les mesures des 180 derniers jours"),
      e('Chercher des ordres de grandeur du secteur, avec leurs sources'),
      e('Proposer les taux estimés, sans toucher à ceux saisis par le pilote'),
    ],
  },
  {
    cle: 'tri',
    nom: 'Tri de l’Inbox',
    skill: 'trier-inbox',
    etapes: [
      e("Lire les entrées ouvertes que le tri n'a pas encore vues"),
      e('Proposer une décision par entrée, avec sa raison'),
      e('Rendre les propositions, à acquitter par le pilote'),
    ],
  },
];

export const CLES = ROUTINES.map((r) => r.cle);

// La routine Publications n'existe que dans les espaces où la rubrique Marketing est activée.
export const concerne = (cle: CleRoutine, instance: Instance) => {
  if (cle === 'marketing') return marketingActif(instance);
  // Les questions des partenaires arrivent toutes dans Mon activité.
  if (cle === 'question')
    return instance.type === 'propre' && (instance.config.modules ?? []).includes('cerveau');
  // L'objectif d'activité (et donc ses taux) n'existe que dans Mon activité.
  if (cle === 'objectif') return instance.type === 'propre';
  return true;
};

// Stored settings may predate a field or carry an old value: fall back on the defaults.
export function paramsOf<K extends CleRoutine>(cle: K, stored: unknown) {
  const merged = { ...PARAMS_DEFAUT[cle], ...(stored as object) };
  const parsed = paramsSchemas[cle].safeParse(merged);
  return (parsed.success ? parsed.data : PARAMS_DEFAUT[cle]) as z.infer<(typeof paramsSchemas)[K]>;
}

// "Chaque jour ouvré à 7h00, ou à la demande" (mockup rythme()).
export function rythme(cle: CleRoutine, params: Record<string, unknown>): string {
  if (cle === 'inbox' || cle === 'quotidienne') {
    const p = paramsOf(cle, params);
    const jours = p.jours === 'Jours ouvrés' ? 'Chaque jour ouvré' : p.jours;
    return `${jours} à ${p.heure}, ou à la demande`;
  }
  if (cle === 'nettoyage') return paramsOf('nettoyage', params).declenchement;
  if (cle === 'base') return paramsOf('base', params).declenchement;
  if (cle === 'linkedin') return paramsOf('linkedin', params).declenchement;
  if (cle === 'salesnav') return 'Au clic du pilote, une demande à la fois';
  if (cle === 'question') return 'Dès qu’une question arrive';
  if (cle === 'objectif') return 'À la demande, depuis les réglages de l’objectif';
  if (cle === 'tri') return paramsOf('tri', params).declenchement;
  if (cle === 'hebdo') {
    const p = paramsOf('hebdo', params);
    return `${p.jour} à ${p.heure}`;
  }
  if (cle === 'marketing') {
    const p = paramsOf('marketing', params);
    return `${p.jour} à ${p.heure}, ou à la demande`;
  }
  return 'Nouveau lead, réponse reçue, devis sans réponse';
}

const pluriel = (n: number, mot: string, pluriel = `${mot}s`) => `${n} ${n > 1 ? pluriel : mot}`;

// One sentence that says what the routine will do with its current settings.
export function resume(cle: CleRoutine, params: Record<string, unknown>): string {
  if (cle === 'inbox') {
    return `${rythme(cle, params).replace(', ou à la demande', '')} : reporte dans le second cerveau ce qui a été traité, puis dépose les nouveaux sujets dans l'Inbox.`;
  }
  if (cle === 'quotidienne') {
    const p = paramsOf('quotidienne', params);
    const quoi = [
      p.canaux.includes('email')
        ? `garde au plus ${pluriel(p.aRelire, 'relance')} par email à relire`
        : null,
      p.canaux.includes('appel') ? "prépare le planning d'appels" : null,
    ]
      .filter(Boolean)
      .join(' et ');
    const creneaux = p.creneaux
      ? `, avec ${pluriel(p.creneaux, 'créneau', 'créneaux')} proposé${p.creneaux > 1 ? 's' : ''} à partir de J+${p.delai}`
      : ', sans créneau proposé';
    return `${rythme(cle, params).replace(', ou à la demande', '')}, ${quoi || 'ne traite aucune tâche'}${p.canaux.includes('email') ? creneaux : ''}. Tâches reprises jusqu'à ${pluriel(p.retard, 'jour')} de retard.`;
  }
  if (cle === 'nettoyage') {
    const p = paramsOf('nettoyage', params);
    return `${p.declenchement} : repère les tâches dont la relance est partie, que vous clôturez, et propose un suivi à ${pluriel(p.suivi, 'jour')}.`;
  }
  if (cle === 'hebdo') {
    const p = paramsOf('hebdo', params);
    return `Chaque ${p.jour.toLowerCase()} à ${p.heure} : revue du pipeline, devis à relancer, notes pour le second cerveau.`;
  }
  if (cle === 'base') {
    return `${rythme(cle, params)} : propose la correspondance des colonnes des imports, corrige les lignes signalées dans le sas et classe les réponses reçues. Rien n'entre dans la base ni dans un CRM sans votre validation.`;
  }
  if (cle === 'linkedin') {
    return `${rythme(cle, params)} : ouvre dans votre Chrome les conversations LinkedIn dont l'OS a reçu la notification et enregistre le texte du message dans l'Inbox. Il ne répond à rien et n'envoie rien.`;
  }
  if (cle === 'salesnav') {
    return `${rythme(cle, params)} : ouvre le profil dans votre Chrome, vérifie que c'est la bonne personne et envoie la demande de connexion avec la note que vous avez validée. Une seule demande à la fois, dans le quota et les horaires de la page SalesNav ; rien d'autre n'est lu ni cliqué.`;
  }
  if (cle === 'question') {
    return `${rythme(cle, params)} : répond seule à la question purement informative d’Alpes IA et vous en prévient dans l’Inbox ; prépare la réponse, que vous validez, dès qu’elle vous engage.`;
  }
  if (cle === 'objectif') {
    return `${rythme(cle, params)} : propose des taux de passage de l’entonnoir tirés du secteur, avec leurs sources. Un taux que vous avez saisi n’est jamais remplacé.`;
  }
  if (cle === 'tri') {
    return `${rythme(cle, params)} : lit les entrées ouvertes de l'Inbox et propose pour chacune une décision (classer sans suite, tâche, réponse, doublon, à voir). Rien n'est classé ni créé sans votre acquittement.`;
  }
  if (cle === 'marketing') {
    const p = paramsOf('marketing', params);
    return `${p.jour} à ${p.heure} : prépare les publications de la semaine suivante, ou propose un plan. Rien n’est publié : vous relisez et publiez vous-même.`;
  }
  const p = paramsOf('evenement', params);
  return `Relance un devis sans réponse après ${pluriel(p.devis, 'jour')}${p.stop ? ", et arrête la séquence dès qu'un contact répond" : ''}.`;
}
