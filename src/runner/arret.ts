import { execFile } from 'node:child_process';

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

export function lireStatutClaude(claude: string): () => Promise<string> {
  return () =>
    new Promise((resolve) => {
      // `claude auth status` sort en erreur quand on est déconnecté, mais écrit quand même le JSON.
      execFile(claude, ['auth', 'status'], { timeout: 10_000 }, (_e, stdout) =>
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
