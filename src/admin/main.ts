import { spawn } from 'node:child_process';
import '../connexions/index.js';
import { createDb } from '../db.js';
import { runCommand } from './cli.js';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL manquante (connexion propriétaire).');
  process.exit(1);
}

const { db, pool } = createDb(url);
const code = await runCommand(process.argv.slice(2), {
  db,
  out: (line) => console.log(line),
  secretsDir: process.env.SECRETS_DIR ?? './secrets/instances',
  dossierSauvegarde: process.env.SECRETS_DIR
    ? `${process.env.SECRETS_DIR}/../detachements`
    : undefined,
  dossierArchives: process.env.SECRETS_DIR
    ? `${process.env.SECRETS_DIR}/../archives-hubspot`
    : undefined,
  ...(process.env.MAILS_DIR ? { dossierMails: process.env.MAILS_DIR } : {}),
  realWrites: process.env.REAL_WRITES === 'on',
  // Bascule du relais : RELAIS_URL est celui en service ; la clé du nouveau relais ne passe que
  // par l'environnement de cette commande, jamais par la ligne de commande.
  ...(process.env.RELAIS_URL
    ? {
        relais: {
          url: process.env.RELAIS_URL,
          ...(process.env.RELAIS_NOUVEAU_CLE_INSCRIPTION
            ? { nouvelleCleInscription: process.env.RELAIS_NOUVEAU_CLE_INSCRIPTION }
            : {}),
        },
      }
    : {}),
  // google:connect: opens the consent page in the browser of this computer.
  openUrl: (url) => {
    if (process.platform === 'darwin')
      spawn('open', [url], { stdio: 'ignore' }).on('error', () => undefined);
  },
});
await pool.end();
process.exit(code);
