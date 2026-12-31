const { spawn } = require('node:child_process');
const { readFile, rename, writeFile } = require('node:fs/promises');
const path = require('node:path');

const CODEX =
  process.env.CODEX_BIN ??
  '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex';
const CLAUDE = process.env.CLAUDE_BIN ?? 'claude';
const SORTIE = path.resolve(process.env.IA_LIMITS_FILE ?? 'secrets/ia-limites.json');
const SURVEILLER = process.argv.includes('--watch');
const CINQ_MINUTES = 5 * 60_000;
// Au-delà, une mesure ne dit plus rien du quota (même durée que la recherche de prospects).
const GARDER_MS = 2 * 60 * 60_000;

const iso = (secondes) => new Date(secondes * 1000).toISOString();
const restant = (utilise) => Math.max(0, Math.min(100, 100 - utilise));

// Une minute : sur un Mac très chargé, Claude met plus de vingt secondes à répondre.
function executer(executable, arguments_, duree = 60_000) {
  return new Promise((resolve, reject) => {
    const enfant = spawn(executable, arguments_, { stdio: ['ignore', 'pipe', 'pipe'] });
    let sortie = '';
    let erreur = '';
    const delai = setTimeout(() => {
      enfant.kill();
      reject(new Error(`${executable} ne répond pas`));
    }, duree);
    enfant.stdout.setEncoding('utf8');
    enfant.stderr.setEncoding('utf8');
    enfant.stdout.on('data', (morceau) => (sortie += morceau));
    enfant.stderr.on('data', (morceau) => (erreur += morceau));
    enfant.once('error', reject);
    enfant.once('close', (code) => {
      clearTimeout(delai);
      if (code === 0) resolve(sortie);
      else
        reject(
          Object.assign(
            new Error(erreur.trim() || `${executable} s'est arrêté avec le code ${code}`),
            { sortie },
          ),
        );
    });
  });
}

const MOIS = new Map(
  ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].map(
    (mois, index) => [mois, index],
  ),
);

function dateClaude(texte, maintenant) {
  const resultat = texte.match(
    /([A-Z][a-z]{2}) (\d{1,2})(?:, \d{4})? at (\d{1,2})(?::(\d{2}))?(am|pm)/,
  );
  if (!resultat) throw new Error('Date de réinitialisation Claude illisible');
  const mois = MOIS.get(resultat[1]);
  if (mois === undefined) throw new Error('Mois de réinitialisation Claude illisible');
  let heure = Number(resultat[3]) % 12;
  if (resultat[5] === 'pm') heure += 12;
  let date = new Date(
    maintenant.getFullYear(),
    mois,
    Number(resultat[2]),
    heure,
    Number(resultat[4] ?? 0),
  );
  if (date.getTime() < maintenant.getTime() - 24 * 60 * 60_000) {
    date = new Date(
      maintenant.getFullYear() + 1,
      mois,
      Number(resultat[2]),
      heure,
      Number(resultat[4] ?? 0),
    );
  }
  return date.toISOString();
}

// Sans fenêtre ouverte, Claude ne donne pas de date : le quota est entier jusqu'au prochain usage.
function lireFenetre(ligne, maintenant) {
  const date = ligne[2].match(/\bresets (.+)/);
  return {
    restant: restant(Number(ligne[1])),
    reinitialiseLe: date ? dateClaude(date[1], maintenant) : null,
  };
}

// Claude Code ajoute parfois d'autres mesures entre le pourcentage et la date (« 24m of 5h ») : elles
// sont sautées, sans quitter la ligne.
function analyserUsageClaude(sortie, maintenant = new Date()) {
  const session = sortie.match(/Current session:\s*([\d.]+)% used\b(.*)/);
  const semaine = sortie.match(/Current week \(all models\):\s*([\d.]+)% used\b(.*)/);
  if (!session || !semaine) {
    const lignes = sortie.match(/^Current .*/gm)?.join(' | ');
    throw new Error(`Fenêtres Claude absentes (reçu : ${lignes ?? 'aucune ligne « Current »'})`);
  }
  return {
    fenetre5h: lireFenetre(session, maintenant),
    hebdomadaire: lireFenetre(semaine, maintenant),
  };
}

async function limitesChatGPT() {
  const enfant = spawn(CODEX, ['app-server', '--stdio'], {
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  let tampon = '';

  return new Promise((resolve, reject) => {
    const finir = (resultat, erreur) => {
      clearTimeout(delai);
      enfant.kill();
      if (erreur) reject(erreur);
      else resolve(resultat);
    };
    const delai = setTimeout(
      () => finir(null, new Error('Lecture des limites ChatGPT trop longue')),
      20_000,
    );
    const envoyer = (message) => enfant.stdin.write(`${JSON.stringify(message)}\n`);

    enfant.once('error', (error) => finir(null, error));
    enfant.stdout.setEncoding('utf8');
    enfant.stdout.on('data', (morceau) => {
      tampon += morceau;
      for (;;) {
        const fin = tampon.indexOf('\n');
        if (fin < 0) break;
        const ligne = tampon.slice(0, fin);
        tampon = tampon.slice(fin + 1);
        if (!ligne.trim()) continue;
        const message = JSON.parse(ligne);
        if (message.id === 1) {
          envoyer({
            id: 2,
            method: 'account/rateLimits/read',
            params: { excludeResetCreditDetails: true },
          });
        }
        if (message.id === 2) {
          if (message.error) return finir(null, new Error('Limites ChatGPT indisponibles'));
          const source = message.result?.rateLimits;
          if (!source?.primary?.resetsAt || !source?.secondary?.resetsAt)
            return finir(null, new Error('Fenêtres ChatGPT absentes'));
          return finir({
            plan: source.planType ?? null,
            fenetre5h: {
              restant: restant(source.primary.usedPercent),
              reinitialiseLe: iso(source.primary.resetsAt),
            },
            hebdomadaire: {
              restant: restant(source.secondary.usedPercent),
              reinitialiseLe: iso(source.secondary.resetsAt),
            },
          });
        }
      }
    });
    envoyer({
      id: 1,
      method: 'initialize',
      params: { clientInfo: { name: 'simatis-os', version: '0.1.0' } },
    });
  });
}

async function limitesClaude() {
  const [usage, statut] = await Promise.allSettled([
    executer(CLAUDE, [
      '-p',
      '/usage',
      '--output-format',
      'text',
      '--no-session-persistence',
      '--permission-mode',
      'dontAsk',
    ]),
    executer(CLAUDE, ['auth', 'status', '--json']),
  ]);
  // Déconnecté, « auth status » répond puis s'arrête avec le code 1.
  const reponse = statut.status === 'fulfilled' ? statut.value : statut.reason.sortie;
  if (!reponse) throw statut.reason;
  const { loggedIn, subscriptionType: abonnement } = JSON.parse(reponse);
  if (loggedIn === false) return null;
  if (usage.status === 'rejected') throw usage.reason;
  const source = analyserUsageClaude(usage.value);
  return {
    plan: abonnement ? abonnement[0].toUpperCase() + abonnement.slice(1) : null,
    ...source,
  };
}

async function lirePrecedent() {
  try {
    return JSON.parse(await readFile(SORTIE, 'utf8'));
  } catch {
    return null;
  }
}

// Un relevé raté ne dit rien du quota : la dernière mesure reste, avec son heure. Une fenêtre finie
// entre-temps est rendue entière.
function garderMesure(precedent, maintenant) {
  const mesure = precedent?.claude;
  const mesureLe = mesure?.mesureLe ?? precedent?.actualiseLe;
  if (!mesure || !(maintenant - Date.parse(mesureLe) < GARDER_MS)) return null;
  const fenetre = (f) =>
    f.reinitialiseLe && Date.parse(f.reinitialiseLe) <= maintenant
      ? { restant: 100, reinitialiseLe: null }
      : f;
  return {
    ...mesure,
    mesureLe,
    fenetre5h: fenetre(mesure.fenetre5h),
    hebdomadaire: fenetre(mesure.hebdomadaire),
  };
}

async function collecter() {
  const [chatgpt, releve] = await Promise.allSettled([limitesChatGPT(), limitesClaude()]);
  const maintenant = new Date();
  const actualiseLe = maintenant.toISOString();
  const deconnecte = releve.status === 'fulfilled' && !releve.value;
  const claude =
    releve.status === 'rejected'
      ? garderMesure(await lirePrecedent(), maintenant.getTime())
      : releve.value && { mesureLe: actualiseLe, ...releve.value };
  const resultat = {
    actualiseLe,
    ...(claude ? { claude } : {}),
    ...(deconnecte ? { claudeDeconnecte: true } : {}),
    ...(chatgpt.status === 'fulfilled' ? { chatgpt: chatgpt.value } : {}),
  };
  const temporaire = `${SORTIE}.tmp`;
  await writeFile(temporaire, `${JSON.stringify(resultat, null, 2)}\n`, { mode: 0o600 });
  await rename(temporaire, SORTIE);
  const etatClaude = deconnecte
    ? 'non connecté'
    : releve.status === 'fulfilled'
      ? 'ok'
      : `${claude ? `mesure de ${claude.mesureLe} gardée` : 'indisponible'} (${releve.reason.message})`;
  console.log(
    `${actualiseLe} Limites IA actualisées : Claude ${etatClaude}, ChatGPT ${resultat.chatgpt ? 'ok' : 'indisponible'}`,
  );
}

async function main() {
  await collecter();
  if (SURVEILLER) setInterval(() => void collecter().catch(console.error), CINQ_MINUTES);
}

if (require.main === module) {
  void main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { analyserUsageClaude };
