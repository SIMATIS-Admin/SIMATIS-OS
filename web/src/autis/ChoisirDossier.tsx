import { useState } from 'react';
import type { BibliothequeAutis } from './bibliotheque.js';
import { dossiersRecents, sansAccents } from './classement.js';
import { cheminsDossiers } from './dossiers.js';
import { Fenetre, petitEcran, type Ancre } from './Fenetre.js';
import { Icone } from './Icone.js';

type Choix = { id: string | null; chemin: string };

export function ChoisirDossier({
  b,
  titre,
  actuel,
  ancre,
  fermer,
  choisir,
}: {
  b: BibliothequeAutis;
  titre: string;
  /** Emplacement commun aux enregistrements ; absent s’ils viennent de plusieurs dossiers. */
  actuel?: string | null;
  ancre?: Ancre;
  fermer: () => void;
  choisir: (dossierId: string | null) => void;
}) {
  const [recherche, setRecherche] = useState('');
  const [nouveau, setNouveau] = useState<string | null>(null);
  const [erreur, setErreur] = useState('');
  const [attente, setAttente] = useState(false);
  // Sur téléphone, le clavier masquerait les dossiers récents.
  const [auDoigt] = useState(petitEcran);
  const tous: Choix[] = [
    { id: null, chemin: b.nomAccueil },
    ...cheminsDossiers(b.dossiers.dossiers),
  ];
  const recents = dossiersRecents(b.notes.values(), b.dossiers.dossiers).map((id) =>
    tous.find((d) => d.id === id)!,
  );
  const demande = recherche.trim();
  const trouves = tous.filter((d) => sansAccents(d.chemin).includes(sansAccents(demande)));
  const premier = trouves.find((d) => d.id !== actuel);
  const existe = tous.some((d) => sansAccents(d.chemin) === sansAccents(demande));
  const creer = async (nom: string) => {
    if (!nom.trim() || attente) return;
    setAttente(true);
    setErreur('');
    try {
      const id = crypto.randomUUID();
      await b.modifierDossier(id, nom.trim(), null);
      choisir(id);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Le dossier n’a pas été créé. Réessayez.');
      setAttente(false);
    }
  };
  const entree = (d: Choix, i: number, suggere = false) => (
    <button
      key={d.id ?? 'accueil'}
      type="button"
      className="autis-nu autis-entree"
      data-premier={auDoigt && i === 0 ? '' : undefined}
      disabled={attente || d.id === actuel}
      onClick={() => choisir(d.id)}
    >
      <Icone nom="dossier" />
      <span>{d.chemin}</span>
      {d.id === actuel ? (
        <small>Actuel</small>
      ) : suggere ? (
        <small aria-hidden="true">Entrée</small>
      ) : null}
    </button>
  );
  return (
    <Fenetre
      titre={titre}
      ancre={ancre}
      fermer={() => {
        // La création en cours range ensuite : se fermer ferait croire à une annulation.
        if (!attente) fermer();
      }}
    >
      {nouveau === null ? (
        <>
          <input
            type="search"
            className="autis-champ"
            data-premier={auDoigt ? undefined : ''}
            placeholder="Chercher un dossier"
            aria-label="Chercher un dossier"
            value={recherche}
            onChange={(e) => {
              setRecherche(e.target.value);
              setErreur('');
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
              e.preventDefault();
              // Au doigt, cette touche sert à replier le clavier.
              if (auDoigt) e.currentTarget.blur();
              else if (demande && premier && !attente) choisir(premier.id);
            }}
          />
          {demande ? (
            <>
              {trouves.map((d) => entree(d, -1, d === premier && !auDoigt))}
              {!trouves.length && <p>Aucun dossier de ce nom.</p>}
              {!existe && (
                <button
                  type="button"
                  className="autis-nu autis-entree"
                  disabled={attente}
                  onClick={() => void creer(demande)}
                >
                  <Icone nom="plus" />
                  <span>Créer «&nbsp;{demande}&nbsp;» et ranger</span>
                </button>
              )}
            </>
          ) : (
            <>
              {!!recents.length && <h3>Récents</h3>}
              {recents.map((d, i) => entree(d, i))}
              <h3>{recents.length ? 'Tous les autres' : 'Dossiers'}</h3>
              {tous
                .filter((d) => !recents.includes(d))
                .map((d, i) => entree(d, i + recents.length))}
              <button
                type="button"
                className="autis-nu autis-entree"
                onClick={() => setNouveau('')}
              >
                <Icone nom="plus" />
                <span>Nouveau dossier</span>
              </button>
            </>
          )}
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void creer(nouveau);
          }}
        >
          <label className="autis-etiquette">
            Nom du nouveau dossier
            <input
              autoFocus
              required
              className="autis-champ"
              maxLength={100}
              value={nouveau}
              onChange={(e) => setNouveau(e.target.value)}
            />
          </label>
          <div className="autis-dialogue-actions">
            <button type="button" disabled={attente} onClick={() => setNouveau(null)}>
              Retour
            </button>
            <button type="submit" className="autis-principal" disabled={attente || !nouveau.trim()}>
              {attente ? 'Création…' : 'Créer et ranger'}
            </button>
          </div>
        </form>
      )}
      {erreur && (
        <p className="autis-champ-erreur" role="alert">
          {erreur}
        </p>
      )}
    </Fenetre>
  );
}
