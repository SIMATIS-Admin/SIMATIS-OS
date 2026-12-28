import { useEffect, useRef } from 'react';
import { adresseOnglet } from '../onglets.js';
import { pluriel } from '../textes.js';

export function FinRevue({
  slug,
  faites,
  passees,
  onRevoir,
  onListe,
}: {
  slug: string;
  faites: number;
  passees: number;
  onRevoir: () => void;
  onListe: () => void;
}) {
  const titre = useRef<HTMLHeadingElement>(null);
  useEffect(() => titre.current?.focus(), []);
  return (
    <section className="mails-lecture" aria-label="Fin de la revue">
      <div className="messages-vide">
        <h2 ref={titre} tabIndex={-1}>
          {passees ? 'Fin de la revue' : 'Tout est décidé'}
        </h2>
        <p>
          {pluriel(faites, 'décidée', 'décidées')}
          {passees > 0 && `, ${pluriel(passees, 'passée', 'passées')}`}.
        </p>
        <div className="inbox-fin">
          {passees > 0 && (
            <button type="button" className="btn primary" onClick={onRevoir}>
              {passees > 1 ? `Revoir les ${passees} passées` : 'Revoir celle que vous avez passée'}
            </button>
          )}
          <button type="button" className="btn" onClick={onListe}>
            Revenir à la liste
          </button>
          <a className="btn" href={adresseOnglet(slug, 'mails')}>
            Aller aux mails
          </a>
        </div>
      </div>
    </section>
  );
}
