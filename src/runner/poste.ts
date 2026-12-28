import { execFile, spawn, type ChildProcess } from 'node:child_process';
import type { EtatPoste } from '../routines/schema.js';
import { envClaude } from './arret.js';

// La nuit, macOS se réveille quelques secondes tous les quarts d'heure, sans affichage : une routine
// prise à ce moment-là se fige aussitôt. Sans réponse lisible (autre système), on suppose l'éveil.
export async function macEveille(lire: () => Promise<string> = lireEtatMac): Promise<boolean> {
  const etat = await lire().catch(() => '');
  return !etat.includes('Capabilities') || etat.includes('Graphics');
}

const lireEtatMac = () =>
  new Promise<string>((resolve) => {
    execFile('pmset', ['-g', 'systemstate'], { timeout: 5_000 }, (_e, stdout) =>
      resolve(String(stdout)),
    );
  });

export type Session = { connecte: boolean; expireLe?: string };

// Réponse de `claude auth status`. Illisible : dans le doute, on n'accuse pas la connexion.
export async function lireConnexion(lire: () => Promise<string>): Promise<Session> {
  try {
    const { loggedIn, loginExpiresAt } = JSON.parse(await lire()) as Record<string, unknown>;
    const fin = typeof loginExpiresAt === 'string' ? Date.parse(loginExpiresAt) : NaN;
    return {
      connecte: loggedIn !== false,
      ...(Number.isNaN(fin) ? {} : { expireLe: new Date(fin).toISOString() }),
    };
  } catch {
    return { connecte: true };
  }
}

// Le temps de confirmer dans le navigateur.
const CONNEXION_MS = 5 * 60_000;
let connexionOuverte: ChildProcess | null = null;

// Claude ouvre sa page de connexion dans le navigateur du Mac et attend la confirmation. Sa sortie
// contient l'adresse de connexion : elle ne va pas dans le journal.
export function ouvrirConnexion(claude: string): void {
  connexionOuverte?.kill();
  const enfant = spawn(claude, ['auth', 'login', '--claudeai'], {
    stdio: 'ignore',
    timeout: CONNEXION_MS,
    env: envClaude(),
  });
  connexionOuverte = enfant;
  enfant.on('error', () => console.error('runner : la connexion de Claude ne s’ouvre pas.'));
}

export type Panne = Exclude<EtatPoste['claude'], 'ok'>;
const PAUSE_MS = 10 * 60_000;
const RELIRE_MS = 10 * 60_000;

// `enCours` : partie vers l'OS, qui n'a pas encore répondu.
type FinARendre = { chemin: string; corps: object; depuis: number; enCours?: boolean };

// Mémoire de l'exécuteur entre deux passages : l'état de Claude et les exécutions en main.
export function suivrePoste() {
  let etat: EtatPoste | undefined;
  let repriseLe = 0;
  let luLe = 0;
  // Session en cours quand Claude a refusé de travailler tout en se disant connecté.
  let refusee: { expireLe: string | undefined } | null = null;

  const passer = (claude: EtatPoste['claude'], le: Date, expireLe: string | undefined) => {
    etat = {
      claude,
      depuis: etat?.claude === claude ? etat.depuis : le.toISOString(),
      ...(expireLe ? { expireLe } : {}),
    };
  };

  return {
    enMain: new Set<string>(),
    // Fins que l'OS n'a pas reçues : toujours en main, renvoyées au signe de vie suivant.
    aRendre: new Map<string, FinARendre>(),
    etat: () => etat,
    enPause: (le: Date) => le.getTime() < repriseLe,
    // La session ne se relit que de loin en loin, sauf quand on attend son retour.
    aRelire: (le: Date) => etat?.claude !== 'ok' || le.getTime() - luLe > RELIRE_MS,
    // Ce que dit Claude de sa propre connexion.
    session({ connecte, expireLe }: Session, le: Date) {
      luLe = le.getTime();
      if (!connecte) {
        refusee = null;
        // Rien ne part tant que la session est fermée : la pause n'a plus lieu d'être ensuite.
        repriseLe = 0;
        passer('deconnecte', le, undefined);
        return;
      }
      if (refusee && expireLe && refusee.expireLe !== expireLe) {
        refusee = null;
        repriseLe = 0;
        passer('ok', le, expireLe);
        return;
      }
      const enPanne = !!refusee || etat?.claude === 'limite' || etat?.claude === 'reseau';
      passer(enPanne && etat ? etat.claude : 'ok', le, expireLe ?? etat?.expireLe);
    },
    // Ce qu'un lancement a montré : Claude ne peut pas travailler, on réessaiera plus tard.
    panne(claude: Panne, le: Date) {
      if (claude === 'deconnecte') refusee = { expireLe: etat?.expireLe };
      repriseLe = le.getTime() + PAUSE_MS;
      passer(claude, le, etat?.expireLe);
    },
    // Plus rien à lancer après la pause : aucune routine ne viendra dire que la panne est passée.
    fileVide(le: Date) {
      // Une connexion refusée, elle, ne revient qu'avec une nouvelle session ou une routine réussie.
      if (le.getTime() < repriseLe || etat?.claude === 'deconnecte') return;
      passer('ok', le, etat?.expireLe);
    },
    reussite(le: Date) {
      refusee = null;
      repriseLe = 0;
      passer('ok', le, etat?.expireLe);
    },
  };
}
export type SuiviPoste = ReturnType<typeof suivrePoste>;
