import { execFile } from 'node:child_process';
import { userInfo } from 'node:os';
import type { Panne } from './poste.js';

// Un code de sortie 1 de Claude vient le plus souvent d'une connexion expirée : on le vérifie
// pour dire quoi faire, au lieu d'afficher un code que personne ne sait lire.
export async function claudeEstConnecte(lireStatut: () => Promise<string>): Promise<boolean> {
  try {
    const statut = JSON.parse(await lireStatut()) as { loggedIn?: unknown };
    return statut.loggedIn !== false;
  } catch {
    // Réponse illisible : dans le doute, on n'accuse pas la connexion.
    return true;
  }
}

// Sans USER, Claude ne retrouve pas sa session et se dit déconnecté à tort.
export const envClaude = () => ({
  ...process.env,
  USER: process.env.USER ?? userInfo().username,
});

export function lireStatutClaude(claude: string): () => Promise<string> {
  return () =>
    new Promise((resolve) => {
      // `claude auth status` sort en erreur quand on est déconnecté, mais écrit quand même le JSON.
      execFile(claude, ['auth', 'status'], { timeout: 10_000, env: envClaude() }, (_e, stdout) =>
        resolve(String(stdout)),
      );
    });
}

export async function messageArret(
  moteur: string,
  code: number,
  suite: string,
  connecte: () => Promise<boolean>,
): Promise<string> {
  if (moteur === 'Claude') {
    try {
      if (!(await connecte()))
        return "Claude n'est plus connecté sur le poste. Dans un terminal, lancez « claude auth login », puis réessayez.";
    } catch {
      // Test impossible : on retombe sur le message avec le code.
    }
  }
  return `${moteur} s'est arrêté avec le code ${code}.${suite}`;
}

// Fin de la sortie d'un Claude arrêté en erreur. Ces trois causes passent : la demande peut attendre.
// Une surcharge du service se lit d'abord : son message cite aussi la limite d'usage, pour l'écarter.
const PANNES: [Panne, RegExp][] = [
  ['reseau', /overloaded|temporarily limiting requests|API Error: 5\d\d/i],
  [
    'deconnecte',
    /session expired|oauth|\/login|login (expired|reached its time limit)|not logged in|invalid api key|authentication_error/i,
  ],
  ['limite', /usage limit|limit reached|hit your .{0,20}limit|out of (extra )?usage/i],
  [
    'reseau',
    /connection error|request timed out|fetch failed|unable to connect|ENOTFOUND|ECONNREFUSED|ECONNRESET/i,
  ],
];

export const causeArret = (sortie: string): Panne | null =>
  PANNES.find(([, motif]) => motif.test(sortie))?.[0] ?? null;
