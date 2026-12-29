const propre = (texte: string | null | undefined) => (texte ?? '').replace(/\s+/g, ' ').trim();

// Nomenclature des visios de Marc : « V - Entreprise x Hôte - Motif », motif facultatif.
export function titreVisio(p: { entreprise: string; hote: string; motif?: string | null }): string {
  const entreprise = propre(p.entreprise);
  if (!entreprise) throw new Error('Entreprise obligatoire pour nommer la visio');
  const motif = propre(p.motif);
  const titre = `V - ${entreprise} x ${propre(p.hote)}`;
  return motif ? `${titre} - ${motif}` : titre;
}

const TITRE = /^\s*[VP]\s*-\s*(\S.*?)\s+x\s+(.+)$/i;

// Le même titre, relu : « V » ou « P » (sur place), l'entreprise, l'hôte et le motif.
export function lireTitre(titre: string): { client: string; motif: string | null } | null {
  const [, client, suite = ''] = TITRE.exec(titre) ?? [];
  if (!client) return null;
  const motif = /\s-\s(.*)$/s.exec(suite)?.[1];
  return { client: propre(client), motif: propre(motif) || null };
}
