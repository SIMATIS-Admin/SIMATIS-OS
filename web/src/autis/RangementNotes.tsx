import { useState, type DragEvent } from 'react';
import type { BibliothequeAutis } from './bibliotheque.js';
import type { Brouillon, DossierAutis } from './types.js';
import { cheminsDossiers, dansSousArbre, TYPE_DOSSIER, TYPE_NOTE } from './dossiers.js';

function DossierIcone() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 6h7l2 3h9v11H3Z" />
    </svg>
  );
}
export function DeplacerNote({
  b,
  note,
  occupe,
  executer,
}: {
  b: BibliothequeAutis;
  note: Brouillon;
  occupe: boolean;
  executer: (action: () => Promise<void>) => Promise<void>;
}) {
  return (
    <label className="autis-deplacer">
      <DossierIcone />
      <span>Déplacer vers</span>
      <select
        aria-label="Déplacer l’enregistrement vers"
        value={note.dossierId ?? ''}
        disabled={occupe || !b.connecte || !!note.capture}
        onChange={(e) => {
          const destination = e.target.value || null;
          void executer(() => b.deplacer(note.id, destination));
        }}
      >
        <option value="">{b.nomAccueil}</option>
        {cheminsDossiers(b.dossiers.dossiers).map((d) => (
          <option key={d.id} value={d.id}>
            {d.chemin}
          </option>
        ))}
      </select>
    </label>
  );
}
export function RangementNotes({
  b,
  selection,
  choisir,
  archives,
  occupe,
  executer,
}: {
  b: BibliothequeAutis;
  selection: string | null;
  choisir: (id: string | null) => void;
  archives: boolean;
  occupe: boolean;
  executer: (action: () => Promise<void>) => Promise<void>;
}) {
  const [edition, setEdition] = useState<DossierAutis | null>(null);
  const [nouveau, setNouveau] = useState(false);
  const [nom, setNom] = useState('');
  const [parent, setParent] = useState('');
  const [survol, setSurvol] = useState<string | null>(null);
  const [annonce, setAnnonce] = useState('');
  const [replies, setReplies] = useState<Set<string>>(new Set());
  const dossiers = cheminsDossiers(b.dossiers.dossiers);
  const desactive = occupe || !b.connecte;
  const ouvrir = (d?: DossierAutis) => {
    setEdition(d ?? null);
    setNouveau(!d);
    setNom(d?.nom ?? '');
    setParent(d ? (d.parentId ?? '') : selection || '');
    setAnnonce('');
  };
  const deposer = (e: DragEvent, cible: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    setSurvol(null);
    if (desactive) return;
    const note = e.dataTransfer.getData(TYPE_NOTE);
    const dossier = e.dataTransfer.getData(TYPE_DOSSIER);
    if (note)
      void executer(async () => {
        await b.deplacer(note, cible);
        setAnnonce('Enregistrement déplacé.');
      });
    else if (dossier && dossier !== cible) {
      const d = b.dossiers.dossiers.find((d) => d.id === dossier);
      if (d)
        void executer(async () => {
          await b.modifierDossier(d.id, d.nom, cible);
          setAnnonce('Dossier déplacé.');
        });
    }
  };
  const zone = (cible: string | null) => ({
    onDragEnter: (e: DragEvent) => {
      if (
        desactive ||
        ![TYPE_NOTE, TYPE_DOSSIER].some((type) => e.dataTransfer.types.includes(type))
      )
        return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setSurvol(cible ?? 'racine');
    },
    onDragOver: (e: DragEvent) => {
      if (
        desactive ||
        ![TYPE_NOTE, TYPE_DOSSIER].some((type) => e.dataTransfer.types.includes(type))
      )
        return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setSurvol(cible ?? 'racine');
    },
    onDragLeave: () => setSurvol(null),
    onDrop: (e: DragEvent) => deposer(e, cible),
  });
  const cache = (d: DossierAutis) =>
    dossiers.some(
      (p) => p.id !== d.id && replies.has(p.id) && dansSousArbre(b.dossiers.dossiers, p.id, d.id),
    );
  return (
    <section className="autis-rangement" aria-label="Ranger les enregistrements">
      <div className="autis-rangement-entete">
        <h2>Dossiers</h2>
        <button disabled={desactive} onClick={() => ouvrir()}>
          Nouveau dossier
        </button>
      </div>
      <p className="autis-rangement-aide">Glissez ici pour ranger.</p>
      <div className="autis-arbre" aria-label="Dossiers d’enregistrements">
        <div
          className={`autis-dossier-ligne ${survol === 'racine' ? 'autis-depot' : ''}`}
          {...zone(null)}
        >
          <span className="autis-replier-vide" />
          <button
            className="autis-dossier-destination"
            aria-label={`Ouvrir ${b.nomAccueil}`}
            title="Dossier d’accueil permanent"
            aria-pressed={selection === ''}
            onClick={() => choisir('')}
            disabled={occupe}
          >
            <DossierIcone />
            <span>{b.nomAccueil}</span>
            <small>
              {[...b.notes.values()].filter((n) => !n.dossierId && n.archive === archives).length}
            </small>
          </button>
          <button
            className="autis-dossier-menu"
            aria-label={`Renommer le dossier ${b.nomAccueil}`}
            title="Renommer le dossier d’accueil"
            disabled={desactive}
            onClick={() => ouvrir({ id: 'accueil', nom: b.nomAccueil, parentId: null })}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              aria-hidden="true"
            >
              <path d="m4 16 12-12 4 4L8 20H4Z" />
            </svg>
          </button>
        </div>
        {dossiers
          .filter((d) => !cache(d))
          .map((d) => (
            <div
              key={d.id}
              className={`autis-dossier-ligne ${survol === d.id ? 'autis-depot' : ''}`}
              {...zone(d.id)}
            >
              <span
                className="autis-dossier-retrait"
                style={{ width: `${Math.min(d.profondeur, 6) * 12}px` }}
              />
              {dossiers.some((p) => p.parentId === d.id) ? (
                <button
                  className="autis-replier"
                  aria-label={`${replies.has(d.id) ? 'Déplier' : 'Replier'} ${d.nom}`}
                  aria-expanded={!replies.has(d.id)}
                  onClick={() =>
                    setReplies((avant) => {
                      const suivant = new Set(avant);
                      if (suivant.has(d.id)) suivant.delete(d.id);
                      else suivant.add(d.id);
                      return suivant;
                    })
                  }
                >
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
                    <path d={replies.has(d.id) ? 'm6 3 5 5-5 5' : 'm3 6 5 5 5-5'} />
                  </svg>
                </button>
              ) : (
                <span className="autis-replier-vide" />
              )}
              <button
                className="autis-dossier-destination"
                title={d.chemin}
                aria-label={`Ouvrir ${d.chemin}`}
                aria-pressed={selection === d.id}
                disabled={occupe}
                onClick={() => choisir(d.id)}
                draggable={!desactive}
                onDragStart={(e) => {
                  e.dataTransfer.setData(TYPE_DOSSIER, d.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
              >
                <DossierIcone />
                <span>{d.nom}</span>
                <small>
                  {
                    [...b.notes.values()].filter(
                      (n) => n.dossierId === d.id && n.archive === archives,
                    ).length
                  }
                </small>
              </button>
              <button
                className="autis-dossier-menu"
                aria-label={`Gérer ${d.chemin}`}
                title="Renommer ou déplacer ce dossier"
                disabled={desactive}
                onClick={() => ouvrir(d)}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  aria-hidden="true"
                >
                  <path d="m4 16 12-12 4 4L8 20H4Z" />
                </svg>
              </button>
            </div>
          ))}
      </div>
      {(nouveau || edition) && (
        <form
          className="autis-dossier-formulaire"
          onSubmit={(e) => {
            e.preventDefault();
            const id = edition?.id ?? crypto.randomUUID();
            void executer(async () => {
              await b.modifierDossier(id, nom, parent || null);
              setNouveau(false);
              setEdition(null);
              setAnnonce('Dossier enregistré.');
            });
          }}
        >
          <label>
            Nom du dossier
            <input
              autoFocus
              required
              maxLength={100}
              value={nom}
              onChange={(e) => setNom(e.target.value)}
              disabled={occupe}
            />
          </label>
          {edition?.id === 'accueil' ? (
            <p className="autis-rangement-aide">
              Dossier d’accueil : les nouveaux enregistrements arrivent ici. Il reste toujours
              disponible, même vide.
            </p>
          ) : (
            <label>
              Dans le dossier
              <select value={parent} onChange={(e) => setParent(e.target.value)} disabled={occupe}>
                <option value="">À la racine</option>
                {dossiers
                  .filter((d) => !edition || !dansSousArbre(b.dossiers.dossiers, edition.id, d.id))
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.chemin}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <div>
            <button type="submit" disabled={desactive || !nom.trim()}>
              Enregistrer le dossier
            </button>
            <button
              type="button"
              disabled={occupe}
              onClick={() => {
                setNouveau(false);
                setEdition(null);
              }}
            >
              Annuler
            </button>
          </div>
          {edition && edition.id !== 'accueil' && (
            <button
              className="autis-supprimer"
              type="button"
              disabled={desactive}
              onClick={() =>
                void executer(async () => {
                  await b.modifierDossier(edition.id, edition.nom, edition.parentId, true);
                  if (selection === edition.id) choisir(null);
                  setEdition(null);
                  setAnnonce('Dossier vide supprimé.');
                })
              }
            >
              Supprimer le dossier vide
            </button>
          )}
        </form>
      )}
      <p className="autis-rangement-statut" role="status">
        {annonce || (!b.connecte ? 'Reconnectez-vous pour ranger vos enregistrements.' : '')}
      </p>
    </section>
  );
}
