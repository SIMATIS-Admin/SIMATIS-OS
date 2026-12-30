const propre = (texte: string | null | undefined) => (texte ?? '').replace(/\s+/g, ' ').trim();

// En visio, sur place, ou par téléphone.
export type Lettre = 'V' | 'P' | 'T';
// Nomenclature des rendez-vous de Marc : « V - Entreprise x Hôte - Motif », motif facultatif.
export function nommerRdv(p: {
  lettre: Lettre;
  entreprise: string;
  hote: string;
  motif?: string | null;
}): string {
  const entreprise = propre(p.entreprise);
  if (!entreprise) throw new Error('Entreprise obligatoire pour nommer le rendez-vous');
  const motif = propre(p.motif);
  const titre = `${p.lettre} - ${entreprise} x ${propre(p.hote)}`;
  return motif ? `${titre} - ${motif}` : titre;
}

// « B » : au bureau.
const TITRE = /^\s*[VPTB]\s*-\s*(\S.*?)\s+x\s+(.+)$/i;

// Le même titre, relu : l'entreprise et le motif.
export function lireTitre(titre: string): { client: string; motif: string | null } | null {
  const [, client, suite = ''] = TITRE.exec(titre) ?? [];
  if (!client) return null;
  const motif = /\s-\s(.*)$/s.exec(suite)?.[1];
  return { client: propre(client), motif: propre(motif) || null };
}
