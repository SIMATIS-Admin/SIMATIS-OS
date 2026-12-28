import { useRef, useState } from 'react';
import { precisionAction, titreTache } from './actions.js';
import type { BibliothequeAutis } from './bibliotheque.js';
import { RechercheFiche } from './ChoisirFiche.js';
import { Fenetre, type Ancre } from './Fenetre.js';
import { Icone } from './Icone.js';
import type { Brouillon } from './types.js';

const jour = (dans: number) => {
  const d = new Date();
  d.setDate(d.getDate() + dans);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-');
};
const RACCOURCIS = [
  ['Aujourd’hui', 0],
  ['Demain', 1],
  ['Dans 7 jours', 7],
] as const;

export function CreerTache({
  b,
  note,
  action,
  ancre,
  fermer,
}: {
  b: BibliothequeAutis;
  note: Brouillon;
  action: string;
  ancre?: Ancre;
  fermer: () => void;
}) {
  const [titre, setTitre] = useState(() => titreTache(action));
  const [echeance, setEcheance] = useState('');
  const [fiche, setFiche] = useState(false);
  const [attente, setAttente] = useState(false);
  const [erreur, setErreur] = useState('');
  const revenu = useRef(false);
  const precision = precisionAction(action);
  if (fiche)
    return (
      <Fenetre
        key="fiche"
        titre="Rattacher à une fiche"
        ancre={ancre}
        fermer={() => setFiche(false)}
      >
        <RechercheFiche
          b={b}
          note={note}
          fait={() => {
            revenu.current = true;
            setErreur('');
            setFiche(false);
          }}
        />
      </Fenetre>
    );
  const creer = async () => {
    if (!titre.trim() || attente) return;
    setAttente(true);
    setErreur('');
    try {
      await b.creerTache(note.id, { action, titre: titre.trim(), echeance: echeance || null });
      fermer();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'La tâche n’a pas été créée. Réessayez.');
      setAttente(false);
    }
  };
  return (
    <Fenetre
      key="tache"
      titre="Créer une tâche"
      ancre={ancre}
      fermer={() => {
        // La création en cours ira au bout : se fermer ferait croire à une annulation.
        if (!attente) fermer();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void creer();
        }}
      >
        <label className="autis-etiquette">
          Tâche
          <textarea
            required
            rows={2}
            className="autis-champ"
            maxLength={300}
            value={titre}
            onChange={(e) => setTitre(e.target.value.replace(/\n/g, ' '))}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
              e.preventDefault();
              void creer();
            }}
          />
        </label>
        <label className="autis-etiquette autis-echeance">
          Pour le
          <input
            type="date"
            className="autis-champ"
            value={echeance}
            onChange={(e) => setEcheance(e.target.value)}
          />
        </label>
        <div className="autis-raccourcis" role="group" aria-label="Date rapide">
          {RACCOURCIS.map(([nom, dans]) => (
            <button
              key={nom}
              type="button"
              aria-pressed={echeance === jour(dans)}
              onClick={() => setEcheance(echeance === jour(dans) ? '' : jour(dans))}
            >
              {nom}
            </button>
          ))}
        </div>
        {precision && <p className="autis-champ-aide">Dans la synthèse : {precision}</p>}
        <button
          type="button"
          className="autis-nu autis-entree"
          data-premier={revenu.current ? '' : undefined}
          disabled={attente}
          aria-label={
            note.fiche
              ? `Changer de fiche, actuellement ${note.fiche.nom}`
              : 'Rattacher à une fiche'
          }
          onClick={() => setFiche(true)}
        >
          <Icone nom={note.fiche?.type === 'contact' ? 'contact' : 'entreprise'} />
          <span>{note.fiche?.nom ?? 'Rattacher à une fiche'}</span>
          {note.fiche && <small>Changer</small>}
        </button>
        {erreur && (
          <p className="autis-champ-erreur" role="alert">
            {erreur}
          </p>
        )}
        <div className="autis-dialogue-actions">
          <button type="button" disabled={attente} onClick={fermer}>
            Annuler
          </button>
          <button
            type="submit"
            className="autis-principal"
            data-premier={revenu.current ? undefined : ''}
            disabled={attente || !titre.trim()}
          >
            {attente ? 'Création…' : 'Créer la tâche'}
          </button>
        </div>
      </form>
    </Fenetre>
  );
}
