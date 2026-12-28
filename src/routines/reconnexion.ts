const VALIDITE_MS = 2 * 60_000;

// Le clic « Reconnecter Claude », gardé en mémoire jusqu'au prochain signe de vie du Mac. Il expire
// vite : une page de connexion ne doit pas s'ouvrir longtemps après, sans personne devant.
export function demandeReconnexion(horloge: () => number = Date.now) {
  let demandeeLe: number | null = null;
  return {
    demander() {
      demandeeLe = horloge();
    },
    prendre() {
      const valable = demandeeLe !== null && horloge() - demandeeLe < VALIDITE_MS;
      demandeeLe = null;
      return valable;
    },
  };
}
export type DemandeReconnexion = ReturnType<typeof demandeReconnexion>;
