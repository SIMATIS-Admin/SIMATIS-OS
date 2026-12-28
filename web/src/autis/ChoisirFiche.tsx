import { useEffect, useState } from 'react';
import type { BibliothequeAutis } from './bibliotheque.js';
import { Fenetre, type Ancre } from './Fenetre.js';
import { Icone } from './Icone.js';
import type { Brouillon, FicheAutis } from './types.js';

/** Champ de recherche et résultats, posés dans une fenêtre déjà ouverte. */
export function RechercheFiche({
  b,
  note,
  fait,
}: {
  b: BibliothequeAutis;
  note: Brouillon;
  fait: () => void;
}) {
  const [recherche, setRecherche] = useState('');
  const [trouvees, setTrouvees] = useState<(FicheAutis & { detail: string })[] | null>(null);
  const [erreur, setErreur] = useState('');
  const [attente, setAttente] = useState(false);
  const demande = recherche.trim();
  useEffect(() => {
    setTrouvees(null);
    if (demande.length < 2) return;
    let actuelle = true;
    const minuteur = setTimeout(() => {
      b.chercherFiches(demande).then(
        (r) => actuelle && setTrouvees(r),
        (e: unknown) =>
          actuelle &&
          setErreur(e instanceof Error ? e.message : 'La recherche n’a pas abouti. Réessayez.'),
      );
    }, 250);
    return () => {
      actuelle = false;
      clearTimeout(minuteur);
    };
  }, [b, demande]);
  const rattacher = async (fiche: FicheAutis | null) => {
    setAttente(true);
    setErreur('');
    try {
      await b.rattacher(note.id, fiche);
      fait();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'La note n’a pas été rattachée. Réessayez.');
      setAttente(false);
    }
  };
  return (
    <>
      <input
        type="search"
        data-premier=""
        className="autis-champ"
        placeholder="Entreprise ou contact"
        aria-label="Chercher une entreprise ou un contact"
        value={recherche}
        onChange={(e) => {
          setRecherche(e.target.value);
          setErreur('');
        }}
      />
      {demande.length < 2 ? (
        <p className="autis-champ-aide">
          {note.fiche ? (
            <>Rattachée à «&nbsp;{note.fiche.nom}&nbsp;».</>
          ) : (
            'Tapez au moins deux lettres du nom.'
          )}
        </p>
      ) : trouvees ? (
        !trouvees.length && <p role="status">Aucune fiche de ce nom dans l’OS.</p>
      ) : (
        !erreur && (
          <p className="autis-champ-aide" role="status">
            Recherche dans l’OS…
          </p>
        )
      )}
      {trouvees?.map((f) => (
        <button
          key={f.id}
          type="button"
          className="autis-nu autis-entree"
          disabled={attente || f.id === note.fiche?.id}
          onClick={() => void rattacher({ type: f.type, id: f.id, nom: f.nom })}
        >
          <Icone nom={f.type === 'contact' ? 'contact' : 'entreprise'} />
          <span>
            {f.nom}
            {f.detail && <small className="autis-entree-detail">{f.detail}</small>}
          </span>
          {f.id === note.fiche?.id && <small>Actuelle</small>}
        </button>
      ))}
      {note.fiche && demande.length < 2 && (
        <button
          type="button"
          className="autis-nu autis-entree"
          disabled={attente}
          onClick={() => void rattacher(null)}
        >
          <Icone nom="fermer" />
          <span>Détacher la note de cette fiche</span>
        </button>
      )}
      {erreur && (
        <p className="autis-champ-erreur" role="alert">
          {erreur}
        </p>
      )}
    </>
  );
}

export function ChoisirFiche({
  b,
  note,
  ancre,
  fermer,
}: {
  b: BibliothequeAutis;
  note: Brouillon;
  ancre?: Ancre;
  fermer: () => void;
}) {
  return (
    <Fenetre titre="Rattacher à une fiche" ancre={ancre} fermer={fermer}>
      <RechercheFiche b={b} note={note} fait={fermer} />
    </Fenetre>
  );
}
