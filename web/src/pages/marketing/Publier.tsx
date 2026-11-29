import { useCallback, useState } from 'react';
import { modifierPublication, type PublicationMarketing } from '../../api.js';
import { dessin, type Agir } from './commun.js';
import { telechargerPng } from './export.js';
import { Impression } from './Impression.js';
import { visuelAffiche, type Op, type Visuel } from './visuel.js';

const LINKEDIN = 'https://www.linkedin.com/feed/';

// Rien ne part tout seul : le texte est copié, l'image fournie, le pilote colle et publie.
export function Publier({
  slug,
  marque,
  publication: p,
  agir,
  texte = p.texte,
  visuel = visuelAffiche(p),
}: {
  slug: string;
  marque: string;
  publication: PublicationMarketing;
  agir: Agir;
  texte?: string;
  visuel?: Visuel;
}) {
  const [suite, setSuite] = useState<'png' | 'pdf' | 'sans-photo' | null>(null);
  const [impression, setImpression] = useState<Op[][] | null>(null);
  const fini = useCallback(() => setImpression(null), []);

  const publier = () => {
    const copie = navigator.clipboard.writeText(texte);
    const { pages } = dessin(slug, marque, p, visuel);
    let genre: 'png' | 'pdf' | 'sans-photo' = 'png';
    let image = Promise.resolve();
    if (visuel.format === 'carrousel') {
      genre = 'pdf';
      setImpression(pages);
    } else {
      window.open(LINKEDIN, '_blank', 'noopener');
      if (visuel.format === 'photo' && !p.photo) genre = 'sans-photo';
      else image = telechargerPng(pages[0] ?? [], `publication-${p.jour}.png`);
    }
    setSuite(genre);
    agir(async () => {
      await copie.catch(() => {
        throw new Error('Copie impossible : sélectionnez le texte et copiez-le.');
      });
      await image;
    });
  };

  const publiee = p.etat === 'publiee';
  return (
    <div className="mkt-publier">
      <div className="mkt-actions">
        <button className="btn primary" onClick={publier}>
          Publier sur LinkedIn
        </button>
        {(publiee || suite) && (
          <button
            className="btn sm"
            onClick={() => agir(() => modifierPublication(slug, p.id, { publiee: !publiee }))}
          >
            {publiee ? 'Annuler « publiée »' : 'Marquer publiée'}
          </button>
        )}
      </div>
      {suite === 'png' && (
        <p className="mkt-info">
          Texte copié et image téléchargée : collez le texte dans LinkedIn et joignez l’image.
        </p>
      )}
      {suite === 'sans-photo' && (
        <p className="mkt-erreur">
          Texte copié, mais aucune photo n’est ajoutée : joignez-la vous-même dans LinkedIn.
        </p>
      )}
      {suite === 'pdf' && (
        <p className="mkt-info">
          Texte copié. Dans la fenêtre d’impression, choisissez « Enregistrer au format PDF », puis{' '}
          <a href={LINKEDIN} target="_blank" rel="noopener noreferrer">
            ouvrez LinkedIn
          </a>{' '}
          et joignez ce document.
        </p>
      )}
      {impression && <Impression pages={impression} onFini={fini} />}
    </div>
  );
}
