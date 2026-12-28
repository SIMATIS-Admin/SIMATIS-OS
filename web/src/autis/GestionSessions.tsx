import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { BibliothequeAutis } from './bibliotheque.js';
import { dureeLisible, dureeNote, nomAffiche } from './classement.js';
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
export const disponible = (n: Brouillon) =>
  !n.capture &&
  n.termine &&
  !n.local &&
  !n.conflit &&
  n.morceaux.every((m) => m.etat === 'pret') &&
  !['attente', 'en_cours'].includes(n.relecture?.etat ?? '') &&
  !['attente', 'en_cours'].includes(n.envoi?.etat ?? '');

export type ModeSession = 'fusion' | 'suppression';

/** Confirmation d’une fusion ou d’une suppression, ouverte depuis « Autres actions ». */
export function DialogueSession({
  bibliotheque: b,
  note,
  mode,
  fermer: quitter,
  fait,
}: {
  bibliotheque: BibliothequeAutis;
  note: Brouillon;
  mode: ModeSession;
  fermer: () => void;
  /** Reçoit la session fusionnée, ou null après une suppression. */
  fait: (id: string | null) => void;
}) {
  const [titre, setTitre] = useState('');
  const [selection, setSelection] = useState<string[]>([note.id]);
  const [erreur, setErreur] = useState('');
  const [attente, setAttente] = useState(false);
  const [fusionID] = useState(() => crypto.randomUUID());
  const fermer = () => {
    if (!attente) quitter();
  };
  const valider = async () => {
    setAttente(true);
    setErreur('');
    try {
      if (mode === 'fusion') fait(await b.fusionner(selection, titre, fusionID));
      else {
        await b.supprimer(note.id);
        fait(null);
      }
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'La demande a échoué. Réessayez.');
      setAttente(false);
    }
  };
  const nommer = (id: string) => {
    const n = b.notes.get(id);
    return n ? nomAffiche(n) : 'Sans titre';
  };
  const deplacer = (i: number, sens: number) => {
    const suivant = [...selection];
    [suivant[i], suivant[i + sens]] = [suivant[i + sens]!, suivant[i]!];
    setSelection(suivant);
  };
  return (
    <Dialogue
      titre={mode === 'fusion' ? 'Réunir des enregistrements' : 'Supprimer cet enregistrement ?'}
      fermer={fermer}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void valider();
        }}
      >
        {mode === 'fusion' && (
          <label>
            Nom de l’enregistrement
            <input
              autoFocus
              required
              maxLength={200}
              value={titre}
              placeholder="Nom de votre brainstorming"
              onChange={(e) => setTitre(e.target.value)}
            />
          </label>
        )}
        {mode === 'fusion' && (
          <>
            <p>
              Choisissez les prises à réunir. Leurs audios et leurs textes seront copiés dans un
              seul enregistrement. Les originaux resteront accessibles depuis celui-ci.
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
                      {nomAffiche(n)}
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
                      <span>{nommer(id)}</span>
                      <button
                        type="button"
                        aria-label={`Monter ${nommer(id)}`}
                        disabled={!i || attente}
                        onClick={() => deplacer(i, -1)}
                      >
                        Monter
                      </button>
                      <button
                        type="button"
                        aria-label={`Descendre ${nommer(id)}`}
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
        {mode === 'suppression' && (
          <>
            <p>
              «&nbsp;{nomAffiche(note)}&nbsp;» sera supprimé du carnet sur tous vos appareils, avec
              son audio et son texte. Cette action est définitive.
            </p>
            {note.parties?.length ? (
              <p>Les enregistrements d’origine seront conservés et réapparaîtront dans la liste.</p>
            ) : null}
            {note.envoi && <p>La copie déjà envoyée au second cerveau sera conservée.</p>}
            {note.sourceVisio && (
              <p>
                L’enregistrement d’origine reste dans SIMATIS OS ; cette copie ne sera plus importée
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
            className={mode === 'suppression' ? 'autis-supprimer' : 'autis-envoyer'}
            type="submit"
            disabled={attente || (mode === 'fusion' && (!titre.trim() || selection.length < 2))}
          >
            {attente ? 'En cours…' : mode === 'fusion' ? 'Réunir' : 'Supprimer définitivement'}
          </button>
        </div>
      </form>
    </Dialogue>
  );
}

export function PartiesSession({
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
  if (!note.parties?.length) return null;
  return (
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
  );
}

/** Un seul lecteur pour toute la prise ; ses parties se suivent tant que le son complet se prépare. */
export function LecteurSession({ note }: { note: Brouillon }) {
  const [index, setIndex] = useState(0);
  // Son complet introuvable, ou arrivé pendant l’écoute des parties : la couper serait pire.
  const [parParties, setParParties] = useState(false);
  const lecteur = useRef<HTMLAudioElement>(null);
  const poursuivre = useRef(false);
  const { morceaux, ecoute } = note;
  const complet = !parParties && !!ecoute?.secondes && ecoute.nombre === morceaux.length;
  const duree = dureeNote(note);
  // Le navigateur peut refuser : les commandes restent là pour lancer la lecture.
  const lire = () => void lecteur.current?.play().catch(() => undefined);
  return (
    <details
      className="autis-audio"
      onToggle={(e) => {
        if (e.currentTarget.open) lire();
        else lecteur.current?.pause();
      }}
    >
      <summary>Écouter{complet && duree ? ` · ${dureeLisible(duree)}` : ''}</summary>
      <audio
        ref={lecteur}
        controls
        preload="none"
        src={`/api/autis/notes/${note.id}/${complet ? 'audio' : `morceaux/${morceaux[index]?.rang ?? 0}/audio`}`}
        onError={() => setParParties(true)}
        onPlay={() => {
          if (!complet) setParParties(true);
        }}
        onEnded={() => {
          if (!complet && index + 1 < morceaux.length) {
            poursuivre.current = true;
            setIndex(index + 1);
          }
        }}
        onLoadedMetadata={() => {
          if (!poursuivre.current) return;
          poursuivre.current = false;
          lire();
        }}
      />
      {!complet && morceaux.length > 1 && (
        <p>
          Partie {index + 1} sur {morceaux.length}, lues à la suite.
        </p>
      )}
    </details>
  );
}
