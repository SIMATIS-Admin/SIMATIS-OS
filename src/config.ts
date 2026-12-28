import { z } from 'zod';

// An empty value in .env means unset.
const vide = (value: unknown) => (value === '' ? undefined : value);

const schema = z.object({
  DATABASE_URL: z
    .string({ error: 'obligatoire' })
    .refine(
      (value) => URL.canParse(value),
      'URL invalide (caractère spécial dans le mot de passe ?)',
    )
    .refine(
      (value) => /^postgres(ql)?:\/\//.test(value),
      'doit commencer par postgres:// ou postgresql://',
    ),
  APP_DB_PASSWORD: z.string({ error: 'obligatoire' }).min(1, 'obligatoire'),
  APP_DB_ROLE: z
    .string()
    .regex(/^[a-z_][a-z0-9_]{0,62}$/, 'lettres minuscules, chiffres et _ uniquement')
    .default('simatis_app'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  SECRETS_DIR: z.string().min(1).default('./secrets/instances'),
  REAL_WRITES: z.enum(['off', 'on']).default('off'),
  // Nom de l'hôte dans le titre des visios (« V - Client x Hôte »), propre au déploiement.
  VISIO_NOM_HOTE: z.preprocess(vide, z.string().trim().min(1).default('Simatis')),
  // Prénom du pilote dans les titres de son agenda (« B - Marc » = créneau réservé), lu par le cockpit.
  COCKPIT_PRENOM: z.preprocess(vide, z.string().trim().min(1).default('Marc')),
  // Originaux des mails, pièces comprises. Vide : l'OS ne garde que le texte.
  MAILS_DIR: z.preprocess(vide, z.string().min(1).optional()),
  BACKUP_STATUS_FILE: z.string().min(1).default('./backup-status/last.json'),
  SITE_CONTACT_URL: z.preprocess(
    vide,
    z
      .string()
      .refine((value) => /^https?:\/\//.test(value), 'doit commencer par http:// ou https://')
      .optional(),
  ),
  SITE_CONTACT_TOKEN: z.preprocess(vide, z.string().min(32, '32 caractères au moins').optional()),
  // Plan d'action, mode dégradé : pages privées des plans déposées sur le site. Distinct des autres jetons.
  SITE_PLAN_TOKEN: z.preprocess(vide, z.string().min(32, '32 caractères au moins').optional()),
  // Test de VMA : création et révocation des invitations sur le site. Distinct du jeton de relève.
  VMA_OS_TOKEN: z.preprocess(vide, z.string().min(32, '32 caractères au moins').optional()),
  // Test de VMA : relance automatique des invitations restées sans réponse après 7 jours.
  VMA_RELANCE_AUTO: z.preprocess(vide, z.enum(['off', 'on']).default('on')),
  // Démos fictives chargées dans une base vide ; off pour un poste qui démarre sans elles.
  DEMO: z.preprocess(vide, z.enum(['off', 'on']).default('on')),
  // Relais d'agents (os-agents-relay) : absent, le module Partenaires est éteint.
  RELAIS_URL: z.preprocess(
    vide,
    z
      .string()
      .refine((value) => /^https?:\/\//.test(value), 'doit commencer par http:// ou https://')
      .optional(),
  ),
  RELAIS_CLE_INSCRIPTION: z.preprocess(vide, z.string().min(1).optional()),
  // Lien du dossier de l'espace partagé AlpesIA sur le kDrive, pour ouvrir les fichiers non texte.
  PARTAGE_KDRIVE_URL: z.preprocess(
    vide,
    z
      .string()
      .refine((value) => /^https?:\/\//.test(value), 'doit commencer par http:// ou https://')
      .optional(),
  ),
  // Enrichissement de listes par IA : sans clé OpenAI, la fonction est éteinte.
  OPENAI_API_KEY: z.preprocess(vide, z.string().min(1).optional()),
  ENRICHISSEMENT_MODELE: z.preprocess(vide, z.string().min(1).default('gpt-5-mini')),
  ENRICHISSEMENT_LOT_MAX: z.preprocess(vide, z.coerce.number().int().min(1).max(50).default(10)),
  ENRICHISSEMENT_BUDGET_JETONS: z.preprocess(
    vide,
    z.coerce.number().int().min(1000).default(400000),
  ),
  // Noms privés de l'OS sur le réseau Tailscale (ex. serveur.xxx.ts.net), séparés par des virgules.
  HOTES_AUTORISES: z.preprocess(
    vide,
    z
      .string()
      .transform((value) =>
        value
          .split(',')
          .map((h) => h.trim().toLowerCase())
          .filter(Boolean),
      )
      .refine(
        (hotes) =>
          hotes.every((h) =>
            /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(h),
          ),
        'noms d’hôte seuls, sans http:// ni port',
      )
      .default([]),
  ),
});

export type Config = {
  databaseUrl: string;
  appDbRole: string;
  appDbPassword: string;
  host: string;
  port: number;
  logLevel: z.infer<typeof schema>['LOG_LEVEL'];
  secretsDir: string;
  mailsDir: string | null;
  realWrites: boolean;
  visioNomHote: string;
  cockpitPrenom: string;
  backupStatusFile: string;
  // Public website whose contact form feeds the Inbox; null when not configured.
  site: { url: string; token: string } | null;
  // Jeton des pages de plan d'action déposées sur le site ; null tant qu'il n'est pas configuré.
  sitePlanToken: string | null;
  // Jeton des invitations du Test de VMA ; null tant qu'il n'est pas configuré.
  vmaOsToken: string | null;
  // Relance automatique des invitations du Test de VMA (active par défaut).
  vmaRelanceAuto: boolean;
  // Relais d'agents des OS partenaires ; null tant qu'il n'est pas configuré.
  relaisUrl: string | null;
  relaisCleInscription: string | null;
  // Lien du dossier de l'espace partagé sur le kDrive ; null tant qu'il n'est pas configuré.
  partageKdriveUrl: string | null;
  // Enrichissement de listes par IA ; null sans clé OpenAI.
  enrichissement: { cle: string; modele: string; lotMax: number; budgetJetons: number } | null;
  // Noms privés (Tailscale) acceptés en plus de localhost par le garde-fou d'origine.
  hotesAutorises: string[];
  // Chargement des démos dans une base vide.
  demo: boolean;
};

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.')} : ${issue.message}`)
      .join(' ; ');
    throw new Error(`Configuration invalide — ${details}`);
  }
  const e = result.data;
  const siteUrl = e.SITE_CONTACT_URL;
  const siteToken = e.SITE_CONTACT_TOKEN;
  if (Boolean(siteUrl) !== Boolean(siteToken)) {
    throw new Error(
      'Configuration invalide — SITE_CONTACT_URL et SITE_CONTACT_TOKEN vont ensemble',
    );
  }
  return {
    databaseUrl: e.DATABASE_URL,
    appDbRole: e.APP_DB_ROLE,
    appDbPassword: e.APP_DB_PASSWORD,
    host: e.HOST,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    secretsDir: e.SECRETS_DIR,
    mailsDir: e.MAILS_DIR ?? null,
    realWrites: e.REAL_WRITES === 'on',
    visioNomHote: e.VISIO_NOM_HOTE,
    cockpitPrenom: e.COCKPIT_PRENOM,
    backupStatusFile: e.BACKUP_STATUS_FILE,
    site: siteUrl && siteToken ? { url: siteUrl, token: siteToken } : null,
    sitePlanToken: e.SITE_PLAN_TOKEN ?? null,
    vmaOsToken: e.VMA_OS_TOKEN ?? null,
    vmaRelanceAuto: e.VMA_RELANCE_AUTO === 'on',
    demo: e.DEMO === 'on',
    relaisUrl: e.RELAIS_URL ?? null,
    relaisCleInscription: e.RELAIS_CLE_INSCRIPTION ?? null,
    partageKdriveUrl: e.PARTAGE_KDRIVE_URL ?? null,
    enrichissement: e.OPENAI_API_KEY
      ? {
          cle: e.OPENAI_API_KEY,
          modele: e.ENRICHISSEMENT_MODELE,
          lotMax: e.ENRICHISSEMENT_LOT_MAX,
          budgetJetons: e.ENRICHISSEMENT_BUDGET_JETONS,
        }
      : null,
    hotesAutorises: e.HOTES_AUTORISES,
  };
}
