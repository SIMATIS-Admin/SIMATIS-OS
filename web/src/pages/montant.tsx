import { useEffect, useRef, useState } from 'react';
import { fetchMontantPropose, type ModeFacturation } from '../api.js';
import { Modal } from './Overlay.js';

// Le montant d'une nouvelle affaire est proposé par l'OS (panier ou abonnement moyen) : le champ
// est pré-rempli, le pilote valide ou le modifie. Une proposition n'écrase jamais ce qu'il a tapé.
export function useMontantPropose(slug: string, mode: ModeFacturation) {
  const [montant, setMontantBrut] = useState('');
  const touche = useRef(false);
  useEffect(() => {
    if (touche.current) return;
    let actif = true;
    fetchMontantPropose(slug, mode).then(
      (m) => {
        if (actif && !touche.current) setMontantBrut(m === null ? '' : String(m));
      },
      () => undefined,
    );
    return () => {
      actif = false;
    };
  }, [slug, mode]);
  const setMontant = (v: string) => {
    touche.current = true;
    setMontantBrut(v);
  };
  return { montant, setMontant };
}

// Un entier ≥ 0 saisi dans le champ, ou null s'il est vide ou invalide.
export const montantSaisi = (texte: string): number | null => {
  if (texte.trim() === '') return null;
  const n = Math.round(Number(texte));
  return Number.isFinite(n) && n >= 0 ? n : null;
};

// Passage Radar → Pipeline : l'OS estime le montant, le pilote valide ou le modifie.
export function FenetreMontant({
  slug,
  titre,
  onValider,
  onClose,
}: {
  slug: string;
  titre: string;
  onValider: (saisie: { montant: number; modeFacturation: ModeFacturation }) => Promise<void>;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<ModeFacturation>('spot');
  const { montant, setMontant } = useMontantPropose(slug, mode);
  const [envoi, setEnvoi] = useState(false);
  const valeur = montantSaisi(montant);
  return (
    <Modal title={titre} onClose={onClose}>
      <label className="field">
        <span>Facturation</span>
        <select
          className="input"
          value={mode}
          onChange={(e) => setMode(e.target.value === 'recurrent' ? 'recurrent' : 'spot')}
        >
          <option value="spot">Spot (montant unique)</option>
          <option value="recurrent">Récurrent (abonnement mensuel)</option>
        </select>
      </label>
      <label className="field">
        <span>{mode === 'recurrent' ? 'Montant estimé (€ par mois)' : 'Montant estimé (€)'}</span>
        <input
          className="input"
          type="number"
          min={0}
          value={montant}
          onChange={(e) => setMontant(e.target.value)}
        />
      </label>
      <p className="small muted">Proposition d’après vos affaires : à valider ou à modifier.</p>
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <button
          className="btn primary"
          disabled={valeur === null || envoi}
          onClick={() => {
            if (valeur === null) return;
            setEnvoi(true);
            void onValider({ montant: valeur, modeFacturation: mode }).finally(() =>
              setEnvoi(false),
            );
          }}
        >
          Valider
        </button>
        <button className="btn ghost" onClick={onClose}>
          Annuler
        </button>
      </div>
    </Modal>
  );
}
