import { useState } from 'react';
import type { LibelleMail, LigneMail } from '../../messages.js';
import { Case } from './Boutons.js';
import { nomEntier } from './Colonne.js';
import { teinteLibelle } from './textes.js';

const simple = (nom: string) => nom.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// Pose et retire des libellés en une fois. Coché à moitié : seulement sur certaines conversations, et
// laissé tel quel tant qu'on n'y touche pas.
export function ChoixLibelles({
  lignes,
  libelles,
  onChoix,
}: {
  lignes: LigneMail[];
  libelles: LibelleMail[];
  onChoix: (ajouter: string[], retirer: string[]) => void;
}) {
  const [mot, setMot] = useState('');
  const [choix, setChoix] = useState<ReadonlyMap<string, boolean>>(new Map());
  const depart = (id: string) => {
    const n = lignes.filter((l) => l.libelles.includes(id)).length;
    return n === 0 ? false : n === lignes.length ? true : null;
  };
  const trouves = libelles.filter((l) => simple(l.nom).includes(simple(mot.trim())));
  const appliquer = () => {
    const voulus = new Map(choix);
    const [premier] = trouves;
    // Chercher puis Entrée suffit : c'est le premier trouvé que le pilote veut.
    if (voulus.size === 0 && mot.trim() && premier)
      voulus.set(premier.id, depart(premier.id) !== true);
    const changes = [...voulus].filter(([id, pose]) => pose !== depart(id));
    onChoix(
      changes.filter(([, pose]) => pose).map(([id]) => id),
      changes.filter(([, pose]) => !pose).map(([id]) => id),
    );
  };
  if (libelles.length === 0)
    return <p className="mails-menu-t">Cette boîte n’a pas encore de libellé.</p>;
  return (
    <form
      className="mails-libelles"
      onSubmit={(e) => {
        e.preventDefault();
        appliquer();
      }}
    >
      <input
        type="search"
        className="input"
        aria-label="Chercher un libellé"
        placeholder="Chercher un libellé"
        value={mot}
        onChange={(e) => setMot(e.target.value)}
      />
      <div className="mails-libelles-l">
        {trouves.map((l) => {
          const pose = choix.get(l.id) ?? depart(l.id);
          return (
            <label key={l.id} className="mails-item">
              <Case
                nom={nomEntier(l.nom)}
                coche={pose === true}
                partiel={pose === null}
                onChange={() => setChoix(new Map(choix).set(l.id, pose !== true))}
              />
              <span className="mails-pastille" style={{ background: teinteLibelle(l.fond) }} />
              <span>{nomEntier(l.nom)}</span>
            </label>
          );
        })}
        {trouves.length === 0 && <p className="mails-menu-t">Aucun libellé à ce nom.</p>}
      </div>
      <button type="submit" className="btn primary">
        Appliquer
      </button>
    </form>
  );
}
