// L'onglet où la visio se tient. L'OS le garde sous la main pour pouvoir le fermer : « Quitter »
// raccroche alors vraiment.
let ouvert: { lien: string; onglet: Window } | null = null;

// Au doigt, un lien suivi normalement ouvre l'application de visio du téléphone.
const auDoigt = () => window.matchMedia?.('(pointer: coarse)').matches ?? false;

// Faux : au navigateur de suivre le lien.
export function ouvrirVisio(lien: string): boolean {
  if (!/^https?:/i.test(lien) || auDoigt()) return false;
  if (ouvert?.lien === lien && !ouvert.onglet.closed) {
    ouvert.onglet.focus();
    return true;
  }
  const onglet = window.open('about:blank', '_blank');
  if (!onglet) return false;
  onglet.opener = null;
  onglet.location.href = lien;
  ouvert = { lien, onglet };
  return true;
}

// Vrai s'il est bien fermé. Google Meet, par exemple, ne laisse personne le fermer d'ici ; et une
// visio peut demander confirmation avant de se fermer.
export async function fermerVisio(): Promise<boolean> {
  const quitte = ouvert;
  ouvert = null;
  if (!quitte) return false;
  // Coupé de l'OS, un onglet se dit fermé alors qu'il ne l'est pas.
  if (quitte.onglet.closed) return new URL(quitte.lien).hostname === 'kmeet.infomaniak.com';
  quitte.onglet.close();
  for (let essai = 0; essai < 5 && !quitte.onglet.closed; essai++)
    await new Promise((r) => setTimeout(r, 100));
  return quitte.onglet.closed;
}

export const oublierVisio = () => {
  ouvert = null;
};
