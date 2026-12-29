import { useRef, useState } from 'react';
import { Icon } from '../../icons.js';
import { Modal } from '../Overlay.js';

// Une salle tout de suite : le lien à envoyer, et la porte. Rien n'entre dans l'agenda.
export function VisioImmediate({ lien, onFermer }: { lien: string; onFermer: () => void }) {
  const [dit, setDit] = useState('');
  const champ = useRef<HTMLInputElement>(null);
  const copier = async () => {
    try {
      await navigator.clipboard.writeText(lien);
      setDit('Lien copié.');
    } catch {
      // Servi sans https, le presse-papiers est fermé : le lien se copie au clavier.
      champ.current?.focus();
      champ.current?.select();
      setDit('Le lien est sélectionné : copiez-le avec ⌘C, ou Ctrl+C sous Windows.');
    }
  };
  return (
    <Modal title="Visio immédiate" onClose={onFermer}>
      <div className="agenda-form">
        <label className="field">
          <span>Lien à envoyer</span>
          <input
            ref={champ}
            className="input"
            readOnly
            value={lien}
            onFocus={(e) => e.target.select()}
          />
        </label>
        <p role="status" className="agenda-aide">
          {dit || 'Rien n’est ajouté à votre agenda, et personne n’est prévenu.'}
        </p>
        <footer>
          <a className="btn primary" href={lien} target="_blank" rel="noreferrer">
            <Icon name="camera" />
            Ouvrir la visio
            <span className="sr-only"> (nouvel onglet)</span>
          </a>
          <button type="button" className="btn" onClick={() => void copier()}>
            Copier le lien
          </button>
        </footer>
      </div>
    </Modal>
  );
}
