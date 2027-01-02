import { Icone, type IconeNom } from './Icone.js';

export type Rubrique = 'enregistrements' | 'scribe' | 'classeur';
const RUBRIQUES: { id: Rubrique; nom: string; icone: IconeNom }[] = [
  { id: 'enregistrements', nom: 'Enregistrements', icone: 'micro' },
  { id: 'scribe', nom: 'Le scribe', icone: 'scribe' },
  { id: 'classeur', nom: 'Classeur', icone: 'dossier' },
];
export const estRubrique = (valeur: unknown): valeur is Rubrique =>
  RUBRIQUES.some((r) => r.id === valeur);
export const rubriqueDemandee = (demande: string | null): Rubrique =>
  estRubrique(demande) ? demande : 'enregistrements';

export function Rubriques({
  active,
  fige,
  choisir,
}: {
  /** Absente quand l’écran n’appartient à aucune rubrique, comme les réglages. */
  active: Rubrique | null;
  fige: boolean;
  choisir: (rubrique: Rubrique) => void;
}) {
  return (
    <nav className="autis-rubriques" aria-label="Rubriques">
      {RUBRIQUES.map((r) => (
        <button
          key={r.id}
          className="autis-nu"
          aria-current={active === r.id ? 'page' : undefined}
          disabled={fige}
          onClick={() => choisir(r.id)}
        >
          <Icone nom={r.icone} />
          <span>{r.nom}</span>
        </button>
      ))}
    </nav>
  );
}
