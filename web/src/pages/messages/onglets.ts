export type OngletMessages = 'mails' | 'inbox';

const CLE = 'simatis.messages.onglet';
export const estOnglet = (v: string | null | undefined): v is OngletMessages =>
  v === 'mails' || v === 'inbox';

export const adresseOnglet = (slug: string, onglet: OngletMessages) =>
  `#/${slug}/messages/onglet/${onglet}`;

// Dernier onglet ouvert sur ce poste.
export function dernierOnglet(): OngletMessages {
  try {
    const garde = localStorage.getItem(CLE);
    return estOnglet(garde) ? garde : 'inbox';
  } catch {
    return 'inbox';
  }
}

export function retenirOnglet(onglet: OngletMessages): void {
  try {
    localStorage.setItem(CLE, onglet);
  } catch {
    // Fenêtre privée : le choix vaut pour cette visite seulement.
  }
}
