import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { creerClient } from 'os-agents-relay';
import pg from 'pg';
import { createDb } from '../db.js';
import { createInstance, setModule } from '../instances/service.js';
import { runMigrations } from '../migrate.js';
import { creerFauxCrm } from './faux-crm-plan.js';
import { servirFauxCrm } from './faux-crm-page.js';

// Banc d'essai du plan d'action dans le CRM d'un client relié (lot 6). Il monte, sur ce poste et
// nulle part ailleurs : une base jetable (Docker), un relais local (celui du dépôt simatis-relais, en
// mode local), une copie de SIMATIS OS avec une instance fictive et un faux CRM client. Rien de réel :
// aucune donnée, aucun secret, aucun système tiers. Tout est supprimé à l'arrêt (Ctrl+C).
//   npm run essai:miroir-client
const PORT_BASE = 5451;
const PORT_RELAIS = 8790;
const PORT_OS = 4441;
const PORT_CRM = 4450;
const CLE = 'cle-inscription-fictive';
const SLUG = 'essai-client';
const NOM_BASE = 'simatis-essai-miroir';
const DOSSIER_RELAIS = process.env['SIMATIS_RELAIS_DIR'] ?? path.join(homedir(), 'simatis-relais');

const enfants: ChildProcess[] = [];
let tmp = '';
const dire = (m: string) => console.log(m);

async function attendre(nom: string, essai: () => Promise<boolean>, secondes = 90) {
  for (let i = 0; i < secondes; i++) {
    try {
      if (await essai()) return;
    } catch {
      // pas encore prêt
    }
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  throw new Error(`${nom} n'a pas démarré en ${secondes} s`);
}

async function nettoyer() {
  for (const e of enfants) e.kill('SIGTERM');
  try {
    execFileSync('docker', ['rm', '-f', NOM_BASE], { stdio: 'ignore' });
  } catch {
    // déjà supprimé
  }
  if (tmp) await rm(tmp, { recursive: true, force: true });
}

async function api<T>(methode: string, chemin: string, corps?: unknown): Promise<T> {
  const r = await fetch(`http://127.0.0.1:${PORT_OS}${chemin}`, {
    method: methode,
    headers: { 'content-type': 'application/json' },
    ...(corps === undefined ? {} : { body: JSON.stringify(corps) }),
  });
  if (!r.ok) throw new Error(`${methode} ${chemin} : ${r.status} ${await r.text()}`);
  return (await r.json()) as T;
}

async function main() {
  if (!existsSync(path.join(DOSSIER_RELAIS, 'wrangler.jsonc'))) {
    throw new Error(`Relais introuvable dans ${DOSSIER_RELAIS} (variable SIMATIS_RELAIS_DIR).`);
  }
  if (!existsSync('dist/web/index.html')) {
    dire('Construction de l’interface (une seule fois)…');
    execFileSync('npx', ['vite', 'build'], { stdio: 'ignore' });
  }
  tmp = await mkdtemp(path.join(tmpdir(), 'simatis-essai-miroir-'));
  const env = { PATH: process.env['PATH'] ?? '', HOME: process.env['HOME'] ?? '' };

  dire('1/6 Base de données jetable…');
  execFileSync('docker', ['rm', '-f', NOM_BASE], { stdio: 'ignore' });
  execFileSync(
    'docker',
    [
      'run',
      '-d',
      '--rm',
      '--name',
      NOM_BASE,
      '-p',
      `127.0.0.1:${PORT_BASE}:5432`,
      '-e',
      'POSTGRES_PASSWORD=essai',
      'postgres:18-alpine',
    ],
    { stdio: 'ignore' },
  );
  const url = `postgres://postgres:essai@127.0.0.1:${PORT_BASE}/postgres`;
  await attendre('La base', async () => {
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    await c.end();
    return true;
  });
  const owner = createDb(url);
  await runMigrations(owner.db);
  await createInstance(owner.db, {
    slug: SLUG,
    nom: 'Client fictif (essai)',
    type: 'mandat',
    config: { ecrituresReelles: true },
  });
  await setModule(owner.db, SLUG, 'plan-action', true);
  await owner.pool.end();

  dire('2/6 Relais local…');
  const persist = path.join(tmp, 'relais');
  const wrangler = (args: string[]) =>
    spawn('npx', ['wrangler', ...args], { cwd: DOSSIER_RELAIS, env, stdio: 'ignore' });
  await new Promise<void>((ok, ko) =>
    wrangler(['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', persist]).on(
      'exit',
      (code) => (code === 0 ? ok() : ko(new Error('Migrations du relais local en échec'))),
    ),
  );
  enfants.push(
    wrangler([
      'dev',
      '--local',
      '--port',
      String(PORT_RELAIS),
      '--persist-to',
      persist,
      '--var',
      `CLE_INSCRIPTION:${CLE}`,
    ]),
  );
  const urlRelais = `http://127.0.0.1:${PORT_RELAIS}`;
  await attendre('Le relais', async () => (await fetch(`${urlRelais}/sante`)).ok);

  dire('3/6 SIMATIS OS (copie d’essai)…');
  const os = spawn('npx', ['tsx', 'src/server.ts'], {
    env: {
      ...env,
      DATABASE_URL: url,
      APP_DB_ROLE: 'app_essai',
      APP_DB_PASSWORD: 'essai-fictif',
      PORT: String(PORT_OS),
      SECRETS_DIR: path.join(tmp, 'secrets'),
      DEMO: 'off',
      REAL_WRITES: 'on',
      RELAIS_URL: urlRelais,
      RELAIS_CLE_INSCRIPTION: CLE,
      LOG_LEVEL: 'warn',
    },
    stdio: 'inherit',
  });
  enfants.push(os);
  await attendre(
    'SIMATIS OS',
    async () => (await fetch(`http://127.0.0.1:${PORT_OS}/api/instances`)).ok,
  );

  dire('4/6 Connexion du faux CRM client…');
  const { invitation } = await api<{ invitation: { lien: string } }>(
    'POST',
    `/api/i/${SLUG}/partenaires/invitations`,
    { mode: 'client' },
  );
  const client = creerClient({ url: urlRelais });
  const rejoint = await client.rejoindre({ lien: invitation.lien, nom: 'CRM client fictif' });
  // L'OS ne connaît la connexion qu'à sa relève suivante (toutes les minutes) : sans elle, il refuse
  // de donner un accès par le relais.
  dire('   (l’OS reconnaît la connexion à sa prochaine relève, jusqu’à une minute)');
  await attendre(
    'La connexion du client',
    async () =>
      (
        await api<{ partenaires: { statut: string }[] }>('GET', `/api/i/${SLUG}/partenaires`)
      ).partenaires.some((p) => p.statut === 'active'),
    150,
  );
  const crm = creerFauxCrm({ client, connexion: rejoint.connexion.id });
  const releve = setInterval(() => void crm.relever().catch(() => undefined), 3000);
  const serveur = await servirFauxCrm(crm, PORT_CRM);

  dire('5/6 Plan d’exemple et accès…');
  const plan = await api<{ id: string }>('POST', `/api/i/${SLUG}/plans-action/exemple`, {});
  await api('PATCH', `/api/i/${SLUG}/plans-action/${plan.id}`, { statut: 'valide' });
  const complet = await api<{
    acteurs: { id: string; libelle: string; camp: string; profil: string | null }[];
  }>('GET', `/api/i/${SLUG}/plans-action/${plan.id}`);
  const dirigeant = complet.acteurs.find((a) => a.profil === 'dirigeant');
  const membre = complet.acteurs.find((a) => a.camp === 'client' && a.profil === 'membre');
  if (!dirigeant || !membre) throw new Error('Acteurs de l’exemple introuvables');
  await api('POST', `/api/i/${SLUG}/plans-action/${plan.id}/partage`, {
    acteurId: dirigeant.id,
    refClient: 'u-dirigeant',
  });
  await api('POST', `/api/i/${SLUG}/plans-action/${plan.id}/partage`, {
    acteurId: membre.id,
    refClient: 'u-ventes',
  });
  await api('POST', `/api/i/${SLUG}/plans-action/${plan.id}/partage/publier`, {});

  dire('6/6 Prêt.\n');
  dire(
    `SIMATIS OS (essai) : http://127.0.0.1:${PORT_OS}  → « Plan d'action » → « Plan d'action — exemple fictif » → onglet Partage`,
  );
  dire(`CRM client fictif  : http://127.0.0.1:${PORT_CRM}`);
  dire(
    'Deux personnes ont déjà leur accès (u-dirigeant, u-ventes) : leurs plans arrivent dans le CRM fictif en une minute environ.',
  );
  dire(
    'Les réponses du CRM fictif arrivent dans l’OS en une minute au plus. Ctrl+C pour tout arrêter et tout supprimer.',
  );

  await new Promise<void>((fin) => {
    process.once('SIGINT', fin);
    process.once('SIGTERM', fin);
    os.once('exit', fin);
  });
  clearInterval(releve);
  serveur.close();
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await nettoyer();
    process.exit();
  });
