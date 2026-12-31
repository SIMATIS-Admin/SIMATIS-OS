import { useEffect, useRef, useState, type DragEvent } from 'react';
import type { BibliothequeAutis } from './bibliotheque.js';
import { ACCUEIL, ARCHIVES, notesDu, TOUS, type Lieu } from './classement.js';
import { cheminsDossiers, dansSousArbre, TYPE_DOSSIER, TYPE_NOTE } from './dossiers.js';
import { Fenetre, type Ancre } from './Fenetre.js';
import { Icone, type IconeNom } from './Icone.js';
import type { DossierAutis } from './types.js';

/** Colonne des dossiers, sur Mac : navigation et cibles du glisser-déposer. */
export function RangementNotes({
  b,
  lieu,
  choisir,
  occupe,
  executer,
  deposer,
  nouveau,
}: {
  b: BibliothequeAutis;
  /** Null quand le Classeur n’est pas la rubrique affichée. */
  lieu: Lieu | null;
  choisir: (lieu: Lieu) => void;
  occupe: boolean;
  executer: (action: () => Promise<void>) => Promise<void>;
  deposer: (note: string, destination: Lieu) => void;
  nouveau: (ancre: Ancre) => void;
}) {
  const [survol, setSurvol] = useState<Lieu | null>(null);
  const [annonce, setAnnonce] = useState('');
  const [replies, setReplies] = useState<Set<string>>(new Set());
  const dossiers = cheminsDossiers(b.dossiers.dossiers);
  const desactive = occupe || !b.connecte;
  const accepte = (e: DragEvent, cible: Lieu) =>
    !desactive &&
    cible !== TOUS &&
    (e.dataTransfer.types.includes(TYPE_NOTE) ||
      (cible !== ARCHIVES && e.dataTransfer.types.includes(TYPE_DOSSIER)));
  const zone = (cible: Lieu) => {
    const survoler = (e: DragEvent) => {
      if (!accepte(e, cible)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setSurvol(cible);
    };
    return {
      onDragEnter: survoler,
      onDragOver: survoler,
      onDragLeave: () => setSurvol(null),
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        setSurvol(null);
        if (!accepte(e, cible)) return;
        const note = e.dataTransfer.getData(TYPE_NOTE);
        if (note) return deposer(note, cible);
        const d = b.dossiers.dossiers.find((d) => d.id === e.dataTransfer.getData(TYPE_DOSSIER));
        if (d && d.id !== cible)
          void executer(async () => {
            await b.modifierDossier(d.id, d.nom, cible || null);
            setAnnonce('Dossier déplacé.');
          });
      },
    };
  };
  const cache = (d: DossierAutis) =>
    dossiers.some(
      (p) => p.id !== d.id && replies.has(p.id) && dansSousArbre(b.dossiers.dossiers, p.id, d.id),
    );
  const entree = (
    id: Lieu,
    nom: string,
    icone: IconeNom,
    { chemin = nom, profondeur = 0, glisse = false } = {},
  ) => (
    <div
      key={id}
      className={`autis-dossier-ligne ${survol === id ? 'autis-depot' : ''}`}
      {...zone(id)}
    >
      <span
        className="autis-dossier-retrait"
        style={{ width: `${Math.min(profondeur, 6) * 12}px` }}
      />
      {dossiers.some((p) => p.parentId === id) ? (
        <button
          className="autis-nu autis-replier"
          aria-label={`Sous-dossiers de ${chemin}`}
          aria-expanded={!replies.has(id)}
          onClick={() =>
            setReplies((avant) => {
              const suivant = new Set(avant);
              if (!suivant.delete(id)) suivant.add(id);
              return suivant;
            })
          }
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
            <path d={replies.has(id) ? 'm6 3 5 5-5 5' : 'm3 6 5 5 5-5'} />
          </svg>
        </button>
      ) : (
        <span className="autis-replier-vide" />
      )}
      <button
        className="autis-nu autis-dossier-destination"
        title={chemin}
        aria-label={`Ouvrir ${chemin}`}
        aria-current={lieu === id ? 'true' : undefined}
        disabled={occupe}
        onClick={() => choisir(id)}
        draggable={glisse && !desactive}
        onDragStart={(e) => {
          e.dataTransfer.setData(TYPE_DOSSIER, id);
          e.dataTransfer.effectAllowed = 'move';
        }}
      >
        <Icone nom={icone} />
        <span>{nom}</span>
        <small>{notesDu(b.notes.values(), id).length}</small>
      </button>
    </div>
  );
  return (
    <section className="autis-rangement" aria-label="Ranger les enregistrements">
      <div className="autis-rangement-entete">
        <h2>Dossiers</h2>
        <button
          className="autis-nu autis-carre"
          aria-label="Nouveau dossier"
          title="Nouveau dossier"
          disabled={desactive}
          onClick={(e) => nouveau(e.currentTarget.getBoundingClientRect())}
        >
          <Icone nom="plus" />
        </button>
      </div>
      <nav className="autis-arbre" aria-label="Dossiers d’enregistrements">
        {entree(ACCUEIL, b.nomAccueil, 'dossier')}
        {entree(TOUS, 'Tous', 'note')}
        {dossiers
          .filter((d) => !cache(d))
          .map((d) => entree(d.id, d.nom, 'dossier', { ...d, glisse: true }))}
        <div className="autis-arbre-archives">{entree(ARCHIVES, 'Archives', 'archive')}</div>
      </nav>
      <p className="autis-rangement-statut" role="status">
        {annonce}
      </p>
    </section>
  );
}

/** Les mêmes dossiers sur une ligne défilante, pour le téléphone. */
export function PucesDossiers({
  b,
  lieu,
  choisir,
  occupe,
}: {
  b: BibliothequeAutis;
  lieu: Lieu;
  choisir: (lieu: Lieu) => void;
  occupe: boolean;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const active = ref.current?.querySelector<HTMLElement>('[aria-current]');
    if (active) ref.current!.scrollLeft = active.offsetLeft - ref.current!.offsetLeft - 60;
  }, [lieu]);
  const { dossiers } = b.dossiers;
  const puce = (id: Lieu, nom: string, chemin = nom) => (
    <button
      key={id}
      className="autis-puce"
      title={chemin}
      aria-label={`Ouvrir ${chemin}`}
      aria-current={lieu === id ? 'true' : undefined}
      disabled={occupe}
      onClick={() => choisir(id)}
    >
      <span>{nom}</span>
      <small>{notesDu(b.notes.values(), id).length}</small>
    </button>
  );
  return (
    <nav ref={ref} className="autis-puces" aria-label="Dossiers d’enregistrements">
      {puce(ACCUEIL, b.nomAccueil)}
      {puce(TOUS, 'Tous')}
      {cheminsDossiers(dossiers)
        // Les sous-dossiers apparaissent en ouvrant leur dossier : la ligne reste courte.
        .filter((d) => !d.parentId || dansSousArbre(dossiers, d.parentId, lieu))
        .map((d) => puce(d.id, d.nom, d.chemin))}
      {puce(ARCHIVES, 'Archives')}
    </nav>
  );
}

/** Créer, renommer, déplacer ou supprimer un dossier. */
export function FenetreDossier({
  b,
  edition,
  parentInitial = null,
  ancre,
  fermer,
  fait,
}: {
  b: BibliothequeAutis;
  /** Absent : création. L’identifiant `accueil` désigne le dossier d’accueil permanent. */
  edition?: DossierAutis;
  parentInitial?: string | null;
  ancre?: Ancre;
  fermer: () => void;
  fait: (lieu: Lieu) => void;
}) {
  const [id] = useState(() => edition?.id ?? crypto.randomUUID());
  const [nom, setNom] = useState(edition?.nom ?? '');
  const [parent, setParent] = useState((edition ? edition.parentId : parentInitial) ?? '');
  const [erreur, setErreur] = useState('');
  const [attente, setAttente] = useState(false);
  const accueil = edition?.id === 'accueil';
  const envoyer = async (supprimer: boolean) => {
    setAttente(true);
    setErreur('');
    try {
      if (supprimer && edition)
        await b.modifierDossier(edition.id, edition.nom, edition.parentId, true);
      else await b.modifierDossier(id, nom.trim(), parent || null);
      fait(supprimer ? TOUS : accueil ? ACCUEIL : id);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'La demande a échoué. Réessayez.');
      setAttente(false);
    }
  };
  return (
    <Fenetre
      titre={edition ? 'Modifier le dossier' : 'Nouveau dossier'}
      ancre={ancre}
      fermer={() => {
        if (!attente) fermer();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void envoyer(false);
        }}
      >
        <label className="autis-etiquette">
          Nom du dossier
          <input
            data-premier=""
            required
            className="autis-champ"
            maxLength={100}
            value={nom}
            disabled={attente}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setNom(e.target.value)}
          />
        </label>
        {accueil ? (
          <p>
            Les nouveaux enregistrements arrivent ici. Ce dossier reste toujours disponible, même
            vide.
          </p>
        ) : (
          <label className="autis-etiquette">
            Dans le dossier
            <select value={parent} onChange={(e) => setParent(e.target.value)} disabled={attente}>
              <option value="">À la racine</option>
              {cheminsDossiers(b.dossiers.dossiers)
                .filter((d) => !edition || !dansSousArbre(b.dossiers.dossiers, edition.id, d.id))
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.chemin}
                  </option>
                ))}
            </select>
          </label>
        )}
        {erreur && (
          <p className="autis-champ-erreur" role="alert">
            {erreur}
          </p>
        )}
        <div className="autis-dialogue-actions">
          {edition && !accueil && (
            <button
              type="button"
              className="autis-nu autis-supprimer"
              disabled={attente || !b.connecte}
              onClick={() => void envoyer(true)}
            >
              Supprimer le dossier vide
            </button>
          )}
          <button
            type="submit"
            className="autis-principal"
            disabled={attente || !b.connecte || !nom.trim()}
          >
            {edition ? 'Enregistrer' : 'Créer le dossier'}
          </button>
        </div>
      </form>
    </Fenetre>
  );
}
