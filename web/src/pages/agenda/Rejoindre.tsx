import { Icon } from '../../icons.js';
import { ouvrirVisio } from '../../visio/onglet.js';
import { adresseVolet } from '../../visio/volet.js';

// La visio s'ouvre dans son onglet ; l'OS montre pendant ce temps le volet de Marc.
export function Rejoindre({ slug, rdvId, lien }: { slug: string; rdvId: string; lien: string }) {
  return (
    <a
      className="btn primary"
      href={lien}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => {
        const autrement = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;
        if (!autrement && ouvrirVisio(lien)) e.preventDefault();
        location.hash = adresseVolet(slug, rdvId);
      }}
    >
      <Icon name="camera" />
      Rejoindre
    </a>
  );
}
