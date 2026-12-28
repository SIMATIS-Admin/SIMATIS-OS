import { Markdown } from '../cours/Markdown.js';
import { separerActions } from './actions.js';
import type { BibliothequeAutis } from './bibliotheque.js';
import type { Ancre } from './Fenetre.js';
import { Icone } from './Icone.js';
import type { Brouillon } from './types.js';

export function SyntheseSession({
  note,
  bibliotheque: b,
  occupe,
  executer,
  creerTache,
}: {
  note: Brouillon;
  bibliotheque: BibliothequeAutis;
  occupe: boolean;
  executer: (action: () => Promise<void>) => Promise<void>;
  /** `repere` retrouve la ligne de l’action une fois la fenêtre fermée. */
  creerTache: (action: string, ancre: Ancre, repere: string) => void;
}) {
  const s = note.synthese;
  const attente = s?.etat === 'attente' || s?.etat === 'en_cours';
  const os = b.serveur?.os;
  const { reste, actions } =
    s?.texte && os ? separerActions(s.texte) : { reste: s?.texte ?? '', actions: [] };
  const creee = (action: string) => note.taches?.some((t) => t.action === action);
  const anciennes = os ? (note.taches ?? []).filter((t) => !actions.includes(t.action)) : [];
  const perimee = !!s?.texte && (note.local || s.revision !== note.revision);
  const generer = (
    <button
      disabled={occupe || attente || !b.serveur?.relecture || !note.texte.trim()}
      onClick={() =>
        void executer(async () => {
          await b.sauver();
          await b.action(note.id, 'synthese');
        })
      }
    >
      {attente
        ? 'Synthèse en préparation…'
        : s?.texte
          ? 'Actualiser la synthèse'
          : 'Générer la synthèse'}
    </button>
  );
  return (
    <section className="autis-synthese" aria-label="Synthèse">
      {s?.texte && (
        <details open>
          <summary>Synthèse et prochaines actions · À relire</summary>
          {perimee && (
            <p role="status">
              Le texte a changé depuis cette synthèse. Actualisez-la avant de l’utiliser.
            </p>
          )}
          <Markdown source={reste.replace(/^#{1,4} /gm, '### ')} resoudre={() => ''} />
          {!!actions.length && (
            <>
              <h3>Prochaines actions</h3>
              <ul className="autis-actions">
                {actions.map((action, i) => (
                  <li key={action} id={`autis-action-${i}`}>
                    <span>{action}</span>
                    {creee(action) ? (
                      <a href={`/#/${os}/taches`} target="_blank" rel="noreferrer">
                        <Icone nom="check" />
                        Tâche créée
                      </a>
                    ) : (
                      <button
                        aria-label={`Créer une tâche : ${action}`}
                        disabled={!b.connecte || !!note.conflit}
                        onClick={(e) =>
                          creerTache(
                            action,
                            e.currentTarget.getBoundingClientRect(),
                            `#autis-action-${i}`,
                          )
                        }
                      >
                        <Icone nom="plus" />
                        Tâche
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          {!!anciennes.length && (
            <p>Déjà dans vos tâches : {anciennes.map((t) => t.titre).join(' · ')}</p>
          )}
          <div className="autis-synthese-actions">
            <button onClick={() => void executer(() => navigator.clipboard.writeText(s.texte))}>
              Copier la synthèse
            </button>
            {generer}
          </div>
        </details>
      )}
      {!s?.texte && generer}
      {!b.serveur?.relecture && (
        <p>Activez la relecture IA dans les réglages pour générer une synthèse.</p>
      )}
      {s?.erreur && (
        <p role="alert" className="autis-erreur">
          {s.erreur}
        </p>
      )}
    </section>
  );
}

export function exporterSession(note: Brouillon) {
  const texte = `# ${note.titre || 'Sans titre'}\n\n${note.synthese?.texte ? note.synthese.texte + '\n\n' : ''}## Transcription complète\n\n${note.texte}\n`;
  const url = URL.createObjectURL(new Blob([texte], { type: 'text/markdown;charset=utf-8' }));
  const lien = document.createElement('a');
  lien.href = url;
  lien.download = `${(note.titre || 'session').replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 100)}.md`;
  lien.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
