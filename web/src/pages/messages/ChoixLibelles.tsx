import { useState } from 'react';
import { ApiError } from '../../api.js';
import { Icon } from '../../icons.js';
import type { LibelleMail, LigneMail } from '../../messages.js';
import { Case } from './Boutons.js';
import { nomEntier } from './Colonne.js';
import { couleurLibre } from './couleurs.js';
import { teinteLibelle } from './textes.js';

const simple = (nom: string) => nom.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// Pose et retire des libellés en une fois. Coché à moitié : seulement sur certaines conversations, et
// laissé tel quel tant qu'on n'y touche pas.
export function ChoixLibelles({
  lignes,
  libelles,
  creer,
  onChoix,
}: {
  lignes: LigneMail[];
  libelles: LibelleMail[];
  creer: (nom: string, fond: string | null) => Promise<string>;
  onChoix: (ajouter: string[], retirer: string[]) => void;
}) {
  const [mot, setMot] = useState('');
  const [enCours, setEnCours] = useState(false);
  const [refus, setRefus] = useState('');
  const [choix, setChoix] = useState<ReadonlyMap<string, boolean>>(new Map());
  const depart = (id: string) => {
    const n = lignes.filter((l) => l.libelles.includes(id)).length;
    return n === 0 ? false : n === lignes.length ? true : null;
  };
  const nom = mot.trim();
  const trouves = libelles.filter((l) => simple(l.nom).includes(simple(nom)));
  const manque = nom !== '' && !libelles.some((l) => l.nom.toLowerCase() === nom.toLowerCase());
  const appliquer = (neuf?: string) => {
    const voulus = new Map(choix);
    if (neuf) voulus.set(neuf, true);
    const [premier] = trouves;
    // Chercher puis Entrée suffit : c'est le premier trouvé que le pilote veut.
    if (voulus.size === 0 && nom && premier) voulus.set(premier.id, depart(premier.id) !== true);
    const changes = [...voulus].filter(([id, pose]) => pose !== depart(id));
    onChoix(
      changes.filter(([, pose]) => pose).map(([id]) => id),
      changes.filter(([, pose]) => !pose).map(([id]) => id),
    );
  };
  const ajouter = async () => {
    setEnCours(true);
    setRefus('');
    try {
      appliquer(await creer(nom, couleurLibre(libelles)));
    } catch (e) {
      setRefus(e instanceof ApiError ? e.message : 'Ce libellé n’a pas été créé. Réessayez.');
      setEnCours(false);
    }
  };
  return (
    <form
      className="mails-libelles"
      onSubmit={(e) => {
        e.preventDefault();
        if (enCours) return;
        if (trouves.length === 0 && manque && choix.size === 0) void ajouter();
        else appliquer();
      }}
    >
      <input
        type="search"
        className="input"
        aria-label="Chercher un libellé"
        placeholder="Chercher un libellé"
        value={mot}
        onChange={(e) => {
          setMot(e.target.value);
          setRefus('');
        }}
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
        {libelles.length === 0 && !nom && (
          <p className="mails-menu-t">Écrivez un nom pour créer votre premier libellé.</p>
        )}
        {manque && (
          <button
            type="button"
            className="mails-item"
            disabled={enCours}
            onClick={() => void ajouter()}
          >
            <Icon name="plus" />
            <span>Créer « {nomEntier(nom)} »</span>
          </button>
        )}
      </div>
      {refus && (
        <p role="alert" className="mails-menu-t">
          {refus}
        </p>
      )}
      <button type="submit" className="btn primary">
        Appliquer
      </button>
    </form>
  );
}
