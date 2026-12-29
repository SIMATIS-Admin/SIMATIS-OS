import { useState, type FormEvent } from 'react';
import type { NouvelAgenda } from '../../agenda.js';
import { Icon } from '../../icons.js';
import { COULEURS } from '../messages/couleurs.js';
import { Modal } from '../Overlay.js';

type Genre = 'autre' | 'simple' | 'salle' | 'feries';
const GENRES: { genre: Genre; nom: string; aide: string }[] = [
  {
    genre: 'autre',
    nom: 'L’agenda de quelqu’un',
    aide: 'Partagé avec vous, ou suivi par un lien.',
  },
  { genre: 'simple', nom: 'Un agenda de l’OS', aide: 'Pour noter à part, sans toucher au vôtre.' },
  { genre: 'salle', nom: 'Une salle', aide: 'L’OS signale une double réservation.' },
  { genre: 'feries', nom: 'Les jours fériés', aide: 'Calculés par l’OS, chaque année.' },
];
const FONDS = COULEURS.flatMap((c) => (c.fond ? [{ nom: c.nom, fond: c.fond }] : []));

export function AjoutAgenda({
  feries,
  onAjouter,
  onFermer,
}: {
  // Déjà là : ils ne s'ajoutent pas deux fois.
  feries: boolean;
  // Rend la raison d'un refus.
  onAjouter: (demande: NouvelAgenda) => Promise<string | null>;
  onFermer: () => void;
}) {
  const [genre, setGenre] = useState<Genre>('autre');
  const [ou, setOu] = useState('');
  const [nom, setNom] = useState('');
  const [couleur, setCouleur] = useState(FONDS[0]!.fond);
  const [alsaceMoselle, setAlsaceMoselle] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);

  const estLien = /^(https?|webcals?):\/\//i.test(ou.trim());
  const demande = (): NouvelAgenda | string => {
    if (genre === 'feries') return { genre, alsaceMoselle };
    if (genre !== 'autre')
      return nom.trim() ? { genre, nom: nom.trim(), couleur } : 'Donnez-lui un nom.';
    if (!ou.trim()) return 'Collez une adresse mail ou un lien.';
    return estLien
      ? { lien: ou.trim(), ...(nom.trim() ? { nom: nom.trim() } : {}) }
      : { identifiant: ou.trim() };
  };
  const envoyer = async (e: FormEvent) => {
    e.preventDefault();
    const d = demande();
    if (typeof d === 'string') return setErreur(d);
    setEnCours(true);
    setErreur(null);
    const refus = await onAjouter(d);
    if (refus === null) return;
    setErreur(refus);
    setEnCours(false);
  };

  return (
    <Modal title="Ajouter un agenda" onClose={onFermer}>
      <form className="agenda-form" onSubmit={(e) => void envoyer(e)} noValidate>
        <fieldset className="agenda-genres">
          <legend className="sr-only">Quel agenda ?</legend>
          {GENRES.filter((g) => g.genre !== 'feries' || !feries).map((g) => (
            <label key={g.genre}>
              <input
                type="radio"
                name="agenda-genre"
                checked={genre === g.genre}
                onChange={() => {
                  setGenre(g.genre);
                  setErreur(null);
                }}
              />
              <span>
                <b>{g.nom}</b>
                <small>{g.aide}</small>
              </span>
            </label>
          ))}
        </fieldset>
        {genre === 'autre' && (
          <label className="field">
            <span>Adresse mail ou lien</span>
            <input className="input" value={ou} onChange={(e) => setOu(e.target.value)} />
            <small>
              L’adresse mail d’un agenda Google partagé avec vous, ou un lien d’abonnement
              (Infomaniak, Google, Outlook). Un lien se lit seulement.
            </small>
          </label>
        )}
        {(genre === 'simple' || genre === 'salle' || estLien) && (
          <label className="field">
            <span>{estLien && genre === 'autre' ? 'Nom (facultatif)' : 'Nom'}</span>
            <input
              className="input"
              maxLength={120}
              value={nom}
              onChange={(e) => setNom(e.target.value)}
            />
          </label>
        )}
        {(genre === 'simple' || genre === 'salle') && (
          <div className="field">
            <span>Couleur</span>
            <div className="agenda-teintes" role="group" aria-label="Couleur">
              {FONDS.map((c) => (
                <button
                  key={c.fond}
                  type="button"
                  aria-label={c.nom}
                  title={c.nom}
                  aria-pressed={couleur === c.fond}
                  style={{ background: c.fond }}
                  onClick={() => setCouleur(c.fond)}
                >
                  {couleur === c.fond && <Icon name="check" />}
                </button>
              ))}
            </div>
          </div>
        )}
        {genre === 'feries' && (
          <label className="check">
            <input
              type="checkbox"
              checked={alsaceMoselle}
              onChange={(e) => setAlsaceMoselle(e.target.checked)}
            />
            <span>Avec ceux d’Alsace et de Moselle</span>
          </label>
        )}
        {genre !== 'autre' && (
          <p className="agenda-aide">
            Il n’existe que dans l’OS, ni sur votre téléphone ni chez d’autres personnes.
          </p>
        )}
        {erreur && (
          <p role="alert" className="agenda-refus">
            <Icon name="alerte" />
            {erreur}
          </p>
        )}
        <footer>
          <button type="button" className="btn" onClick={onFermer}>
            Annuler
          </button>
          <button type="submit" className="btn primary" disabled={enCours}>
            {enCours ? 'Ajout…' : 'Ajouter'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
