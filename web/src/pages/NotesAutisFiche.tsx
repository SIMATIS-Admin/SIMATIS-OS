import { useEffect, useState } from 'react';
import { fetchNotesAutis, type NoteAutisLiee } from '../api.js';

/** Notes du carnet Autis rattachées à cette fiche. Sans carnet ou sans note, rien ne s'affiche. */
export function NotesAutisFiche({
  kind,
  id,
  dateHeure,
}: {
  kind: 'entreprise' | 'contact';
  id: string;
  dateHeure: (iso: string) => string;
}) {
  const [notes, setNotes] = useState<NoteAutisLiee[]>([]);
  useEffect(() => {
    let actuel = true;
    setNotes([]);
    fetchNotesAutis(kind, id).then(
      (n) => actuel && setNotes(n),
      () => {
        /* Le carnet est facultatif : son absence ne doit pas alarmer sur la fiche. */
      },
    );
    return () => {
      actuel = false;
    };
  }, [kind, id]);
  if (!notes.length) return null;
  return (
    <section className="panel">
      <div className="panel-h">
        <h2>Notes Autis ({notes.length})</h2>
      </div>
      <ul className="panel-b fi-liste">
        {notes.map((n) => (
          <li key={n.id} className="fi-ligne">
            <span className="fi-ident">
              <span>
                <a href={`/autis/?note=${n.id}`} target="_blank" rel="noreferrer">
                  {n.titre || 'Sans titre'}
                </a>
                <span className="small muted">
                  {' '}
                  {dateHeure(n.creeLe)}
                  {n.synthese && ' · synthèse prête'}
                </span>
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
