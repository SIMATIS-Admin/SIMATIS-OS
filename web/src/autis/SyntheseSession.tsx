import { Markdown } from '../cours/Markdown.js';
import type { BibliothequeAutis } from './bibliotheque.js';
import type { Brouillon } from './types.js';

export function SyntheseSession({
  note,
  bibliotheque: b,
  occupe,
  executer,
}: {
  note: Brouillon;
  bibliotheque: BibliothequeAutis;
  occupe: boolean;
  executer: (action: () => Promise<void>) => Promise<void>;
}) {
  const s = note.synthese;
  const attente = s?.etat === 'attente' || s?.etat === 'en_cours';
  const perimee = !!s?.texte && (note.local || s.revision !== note.revision);
  return (
    <section className="autis-synthese" aria-label="Synthèse de la session">
      <h2>Synthèse et prochaines actions</h2>
      {!s?.texte && !attente && (
        <p>
          Retrouvez les idées explorées, les décisions explicites et les questions ouvertes. La
          transcription complète reste conservée.
        </p>
      )}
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
      {!b.serveur?.relecture && (
        <p>Activez la relecture IA dans les réglages pour générer une synthèse.</p>
      )}
      {s?.erreur && (
        <p role="alert" className="autis-erreur">
          {s.erreur}
        </p>
      )}
      {perimee && (
        <p role="status">
          Le texte a changé depuis cette synthèse. Actualisez-la avant de l’utiliser.
        </p>
      )}
      {s?.texte && (
        <details open>
          <summary>Lire la synthèse · À relire</summary>
          <Markdown source={s.texte.replace(/^#{1,4} /gm, '### ')} resoudre={() => ''} />
          <button onClick={() => void executer(() => navigator.clipboard.writeText(s.texte))}>
            Copier la synthèse
          </button>
        </details>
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
