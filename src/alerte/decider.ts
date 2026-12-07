// Veille du poste sur l'OS hébergé : décide quelles notifications montrer à Marc, à partir de
// l'état de l'OS (/health) et de ce qui a déjà été signalé. Pur, pour être testé sans réseau.

export type Sante =
  | { joignable: true; backupOk: boolean; lastBackupAt: string | null; backupError: string | null }
  // internet : le poste lui-même a du réseau. Sans réseau, l'OS n'est pas en cause.
  | { joignable: false; internet: boolean };

export type Etat = {
  injoignableDepuis?: number;
  alerteInjoignable?: boolean;
  derniereAlerteSauvegarde?: number;
};

export type Notification = { titre: string; message: string };

export const DELAI_INJOIGNABLE_MS = 15 * 60 * 1000;
export const SAUVEGARDE_MAX_MS = 26 * 60 * 60 * 1000;
export const RAPPEL_SAUVEGARDE_MS = 12 * 60 * 60 * 1000;

const TITRE = 'SIMATIS OS';

function problemeSauvegarde(
  sante: Extract<Sante, { joignable: true }>,
  maintenant: number,
): string | null {
  if (!sante.backupOk) return sante.backupError ?? 'La dernière sauvegarde a échoué.';
  if (!sante.lastBackupAt) return "Aucune sauvegarde n'a encore été faite.";
  const age = maintenant - Date.parse(sante.lastBackupAt);
  if (Number.isNaN(age) || age > SAUVEGARDE_MAX_MS) {
    const heures = Number.isNaN(age) ? '?' : Math.floor(age / 3_600_000);
    return `Aucune sauvegarde depuis ${heures} h.`;
  }
  return null;
}

export function decider(
  etat: Etat,
  sante: Sante,
  maintenant: number,
): { etat: Etat; notifications: Notification[] } {
  const notifications: Notification[] = [];
  const suivant: Etat = { ...etat };

  if (!sante.joignable) {
    // Poste hors ligne : on ne compte pas, l'absence de l'OS ne dit rien.
    if (!sante.internet) {
      delete suivant.injoignableDepuis;
      return { etat: suivant, notifications };
    }
    suivant.injoignableDepuis = etat.injoignableDepuis ?? maintenant;
    if (!etat.alerteInjoignable && maintenant - suivant.injoignableDepuis >= DELAI_INJOIGNABLE_MS) {
      notifications.push({
        titre: TITRE,
        message:
          "L'OS ne répond plus depuis 15 minutes. Vérifiez que le Mac mini est allumé et que Tailscale est actif.",
      });
      suivant.alerteInjoignable = true;
    }
    return { etat: suivant, notifications };
  }

  if (etat.alerteInjoignable) {
    notifications.push({ titre: TITRE, message: "L'OS répond de nouveau." });
  }
  delete suivant.injoignableDepuis;
  delete suivant.alerteInjoignable;

  const probleme = problemeSauvegarde(sante, maintenant);
  if (probleme) {
    const dejaSignale = etat.derniereAlerteSauvegarde;
    if (dejaSignale === undefined || maintenant - dejaSignale >= RAPPEL_SAUVEGARDE_MS) {
      notifications.push({ titre: `${TITRE} — sauvegarde`, message: probleme });
      suivant.derniereAlerteSauvegarde = maintenant;
    }
  } else if (etat.derniereAlerteSauvegarde !== undefined) {
    notifications.push({
      titre: `${TITRE} — sauvegarde`,
      message: 'Les sauvegardes sont rétablies.',
    });
    delete suivant.derniereAlerteSauvegarde;
  }
  return { etat: suivant, notifications };
}
