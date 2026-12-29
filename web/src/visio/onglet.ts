// Les onglets où les visios se tiennent. L'OS les garde sous la main pour pouvoir les fermer :
// « Quitter » raccroche alors vraiment.
const ouverts = new Map<string, Window>();

// Au doigt, un lien suivi normalement ouvre l'application de visio du téléphone.
const auDoigt = () => window.matchMedia?.('(pointer: coarse)').matches ?? false;
const deKmeet = (lien: string) => new URL(lien).hostname === 'kmeet.infomaniak.com';

// Faux : au navigateur de suivre le lien.
export function ouvrirVisio(lien: string): boolean {
  if (!/^https?:/i.test(lien) || auDoigt()) return false;
  const deja = ouverts.get(lien);
  if (deja && !deja.closed) {
    deja.focus();
    return true;
  }
  const onglet = window.open('about:blank', '_blank');
  if (!onglet) return false;
  // Chrome ne laisse fermer l'onglet d'un autre site que s'il garde ce lien avec l'OS, qui lui
  // permettrait aussi de changer la page de l'OS : seul kMeet, l'outil de Marc, le garde.
  if (!deKmeet(lien)) onglet.opener = null;
  onglet.location.href = lien;
  ouverts.set(lien, onglet);
  return true;
}

// Vrai s'il est bien fermé. Google Meet, par exemple, ne laisse personne le fermer d'ici ; et une
// visio peut demander confirmation avant de se fermer.
export async function fermerVisio(lien: string): Promise<boolean> {
  const onglet = ouverts.get(lien);
  ouverts.delete(lien);
  if (!onglet) return false;
  // Coupé de l'OS, un onglet se dit fermé alors qu'il ne l'est pas.
  if (onglet.closed) return deKmeet(lien);
  onglet.close();
  for (let essai = 0; essai < 5 && !onglet.closed; essai++)
    await new Promise((r) => setTimeout(r, 100));
  return onglet.closed;
}

export const oublierVisio = () => ouverts.clear();
