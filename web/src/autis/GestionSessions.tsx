import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { BibliothequeAutis } from './bibliotheque.js';
import type { Brouillon } from './types.js';

function Dialogue({
  titre,
  fermer,
  children,
}: {
  titre: string;
  fermer: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const avant = document.activeElement as HTMLElement | null;
    const dialogue = ref.current!;
    if (typeof dialogue.showModal === 'function') dialogue.showModal();
    else dialogue.setAttribute('open', '');
    return () => {
      dialogue.close?.();
      avant?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="autis-dialogue"
      aria-label={titre}
      onCancel={(e) => {
        e.preventDefault();
        fermer();
      }}
    >
      <h2>{titre}</h2>
      {children}
    </dialog>
  );
}
const disponible = (n: Brouillon) =>
  !n.capture &&
  n.termine &&
  !n.local &&
  !n.conflit &&
  n.morceaux.every((m) => m.etat === 'pret') &&
  !['attente', 'en_cours'].includes(n.relecture?.etat ?? '') &&
  !['attente', 'en_cours'].includes(n.envoi?.etat ?? '');

export function GestionSessions({
  bibliotheque: b,
  note,
  occupe,
  ouvrir,
  executer,
}: {
  bibliotheque: BibliothequeAutis;
  note: Brouillon;
  occupe: boolean;
  ouvrir: (id: string | null) => void;
  executer: (action: () => Promise<void>) => Promise<void>;
}) {
  const [dialogue, setDialogue] = useState<'titre' | 'fusion' | 'suppression' | null>(null);
  const [titre, setTitre] = useState('');
  const [selection, setSelection] = useState<string[]>([]);
  const [erreur, setErreur] = useState('');
  const [attente, setAttente] = useState(false);
  const fusionID = useRef('');
  const fermer = () => {
    if (!attente) setDialogue(null);
  };
  const lancer = (mode: typeof dialogue) => {
    setTitre(mode === 'fusion' ? '' : note.titre);
    setSelection([note.id]);
    setErreur('');
    fusionID.current = crypto.randomUUID();
    setDialogue(mode);
  };
  const valider = async () => {
    setAttente(true);
    setErreur('');
    try {
      if (dialogue === 'titre') await b.renommer(note.id, titre);
      if (dialogue === 'fusion') ouvrir(await b.fusionner(selection, titre, fusionID.current));
      if (dialogue === 'suppression') {
        await b.supprimer(note.id);
        ouvrir(null);
      }
      setDialogue(null);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'La demande a échoué. Réessayez.');
    } finally {
      setAttente(false);
    }
  };
  const deplacer = (i: number, sens: number) => {
    const suivant = [...selection];
    [suivant[i], suivant[i + sens]] = [suivant[i + sens]!, suivant[i]!];
    setSelection(suivant);
  };
  return (
    <>
      <div className="autis-gestion" aria-label="Gestion de l’enregistrement">
        <button disabled={occupe} onClick={() => lancer('titre')}>
          Renommer
        </button>
        <button disabled={occupe || !disponible(note)} onClick={() => lancer('fusion')}>
          Fusionner…
        </button>
        <button
          className="autis-supprimer"
          disabled={occupe || !note.termine || !!note.capture}
          onClick={() => lancer('suppression')}
        >
          Supprimer…
        </button>
      </div>
      {!!note.parties?.length && (
        <details className="autis-parties">
          <summary>{note.parties.length} enregistrements réunis · Originaux conservés</summary>
          {note.parties.map((p) => (
            <p key={p.id}>
              <button onClick={() => ouvrir(p.id)}>{p.titre || 'Sans titre'}</button>
              <time dateTime={p.creeLe}>{new Date(p.creeLe).toLocaleDateString('fr-FR')}</time>
            </p>
          ))}
          <button
            disabled={occupe}
            onClick={() =>
              void executer(async () => {
                await b.sauver();
                await b.action(note.id, 'archive');
                ouvrir(null);
              })
            }
          >
            Dissocier : archiver la fusion et retrouver les originaux
          </button>
        </details>
      )}
      {dialogue && (
        <Dialogue
          titre={
            dialogue === 'titre'
              ? 'Renommer l’enregistrement'
              : dialogue === 'fusion'
                ? 'Réunir des enregistrements'
                : 'Supprimer cet enregistrement ?'
          }
          fermer={fermer}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void valider();
            }}
          >
            {dialogue !== 'suppression' && (
              <label>
                Nom de {dialogue === 'fusion' ? 'la session' : 'l’enregistrement'}
                <input
                  autoFocus
                  required
                  maxLength={200}
                  value={titre}
                  placeholder={
                    dialogue === 'fusion' ? 'Nom de votre brainstorming' : 'Nom de l’enregistrement'
                  }
                  onChange={(e) => setTitre(e.target.value)}
                />
              </label>
            )}
            {dialogue === 'fusion' && (
              <>
                <p>
                  Choisissez les prises à réunir. Leurs audios et leurs textes seront copiés dans
                  une seule session. Les originaux resteront accessibles depuis celle-ci.
                </p>
                <fieldset disabled={attente}>
                  <legend>Enregistrements disponibles</legend>
                  {[...b.notes.values()]
                    .filter((n) => !n.archive)
                    .sort((a, c) => a.creeLe.localeCompare(c.creeLe))
                    .map((n) => (
                      <label className="autis-choix-session" key={n.id}>
                        <input
                          type="checkbox"
                          disabled={!disponible(n)}
                          checked={selection.includes(n.id)}
                          onChange={(e) =>
                            setSelection(
                              e.target.checked
                                ? [...selection, n.id]
                                : selection.filter((id) => id !== n.id),
                            )
                          }
                        />
                        <span>
                          {n.titre || 'Sans titre'}
                          {!disponible(n) && <small>En cours de traitement ou de sauvegarde</small>}
                        </span>
                      </label>
                    ))}
                </fieldset>
                {!!selection.length && (
                  <div className="autis-ordre">
                    <p>Ordre de lecture</p>
                    <ol>
                      {selection.map((id, i) => (
                        <li key={id}>
                          <span>{b.notes.get(id)?.titre || 'Sans titre'}</span>
                          <button
                            type="button"
                            aria-label={`Monter ${b.notes.get(id)?.titre}`}
                            disabled={!i || attente}
                            onClick={() => deplacer(i, -1)}
                          >
                            Monter
                          </button>
                          <button
                            type="button"
                            aria-label={`Descendre ${b.notes.get(id)?.titre}`}
                            disabled={i === selection.length - 1 || attente}
                            onClick={() => deplacer(i, 1)}
                          >
                            Descendre
                          </button>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </>
            )}
            {dialogue === 'suppression' && (
              <>
                <p>
                  « {note.titre || 'Sans titre'} » sera supprimé du carnet sur tous vos appareils,
                  avec son audio et son texte. Cette action est définitive.
                </p>
                {note.parties?.length ? (
                  <p>
                    Les enregistrements d’origine seront conservés et réapparaîtront dans la liste.
                  </p>
                ) : null}
                {note.envoi && <p>La copie déjà envoyée au second cerveau sera conservée.</p>}
                {note.sourceVisio && (
                  <p>
                    L’enregistrement d’origine reste dans Visios ; cette copie ne sera plus importée
                    dans le carnet.
                  </p>
                )}
              </>
            )}
            {erreur && (
              <p className="autis-erreur" role="alert">
                {erreur}
              </p>
            )}
            <div className="autis-dialogue-actions">
              <button type="button" disabled={attente} onClick={fermer}>
                Annuler
              </button>
              <button
                className={dialogue === 'suppression' ? 'autis-supprimer' : 'autis-envoyer'}
                type="submit"
                disabled={
                  attente ||
                  (dialogue !== 'suppression' && !titre.trim()) ||
                  (dialogue === 'fusion' && selection.length < 2)
                }
              >
                {attente
                  ? 'En cours…'
                  : dialogue === 'titre'
                    ? 'Enregistrer le nom'
                    : dialogue === 'fusion'
                      ? 'Créer la session fusionnée'
                      : 'Supprimer définitivement'}
              </button>
            </div>
          </form>
        </Dialogue>
      )}
    </>
  );
}

export function LecteurSession({ note }: { note: Brouillon }) {
  const [index, setIndex] = useState(0);
  const lecteur = useRef<HTMLAudioElement>(null);
  const poursuivre = useRef(false);
  const morceaux = note.morceaux;
  return (
    <details className="autis-audio">
      <summary>Écouter l’enregistrement · {morceaux.length} morceaux</summary>
      <label>
        Morceau audio
        <select
          value={index}
          onChange={(e) => {
            poursuivre.current = false;
            setIndex(Number(e.target.value));
          }}
        >
          {morceaux.map((m, i) => (
            <option key={m.rang} value={i}>
              {i + 1} / {morceaux.length}
            </option>
          ))}
        </select>
      </label>
      <audio
        ref={lecteur}
        controls
        preload="none"
        src={`/api/autis/notes/${note.id}/morceaux/${morceaux[index]?.rang ?? 0}/audio`}
        onEnded={() => {
          if (index + 1 < morceaux.length) {
            poursuivre.current = true;
            setIndex(index + 1);
          }
        }}
        onLoadedMetadata={() => {
          if (poursuivre.current) {
            poursuivre.current = false;
            void lecteur.current?.play().catch(() => undefined);
          }
        }}
      />
      <p>
        Les morceaux sont lus dans l’ordre. Une coupure entre deux prises n’est pas reconstituée.
      </p>
    </details>
  );
}
