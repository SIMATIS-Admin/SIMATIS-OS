import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { documentMail } from '../ConversationsMail.js';

// En dessous, un mail trop large défile dans son cadre plutôt que de devenir illisible.
const ECHELLE_MIN = 0.55;

type Html = { html: string; integrees: Record<string, string>; distantes: boolean };

// Le cadre n'exécute aucun script (jamais `allow-scripts`). `allow-same-origin` sert seulement à
// mesurer sa hauteur d'ici.
export function CorpsHtml({ html, integrees, distantes }: Html) {
  const cadre = useRef<HTMLIFrameElement>(null);
  const [charge, setCharge] = useState(0);
  const srcDoc = useMemo(
    () => documentMail(html, { integrees, distantes }),
    [html, integrees, distantes],
  );
  // Un clic dans le mail donne le clavier à son cadre : ses touches repartent d'ici.
  useLayoutEffect(() => {
    const doc = cadre.current?.contentDocument;
    if (!doc) return;
    const relayer = (e: KeyboardEvent) => {
      const { key, ctrlKey, metaKey, altKey, shiftKey } = e;
      const copie = { key, ctrlKey, metaKey, altKey, shiftKey, bubbles: true, cancelable: true };
      if (!cadre.current?.dispatchEvent(new KeyboardEvent('keydown', copie))) e.preventDefault();
    };
    doc.addEventListener('keydown', relayer);
    return () => doc.removeEventListener('keydown', relayer);
  }, [charge]);
  useLayoutEffect(() => {
    const f = cadre.current;
    const doc = f?.contentDocument;
    if (!f || !doc?.body || typeof ResizeObserver === 'undefined') return;
    const { body, documentElement: racine } = doc;
    const hauteur = () => Math.ceil(body.getBoundingClientRect().height);
    const ajuster = () => {
      // Mesuré dans une fenêtre de hauteur nulle : un mail réglé sur la hauteur de la fenêtre
      // (`100vh`) grandirait sinon à chaque mesure. La marge garde sa place à l'écran pendant ce
      // temps, pour que la conversation ne saute pas.
      f.style.paddingBottom = `${f.offsetHeight}px`;
      f.style.height = '0px';
      racine.style.overflowY = 'hidden';
      body.style.transform = '';
      body.style.width = '';
      const echelle = Math.max(ECHELLE_MIN, Math.min(1, f.clientWidth / racine.scrollWidth));
      if (echelle < 1) {
        body.style.width = `${racine.scrollWidth}px`;
        body.style.transform = `scale(${echelle})`;
        body.style.transformOrigin = '0 0';
      }
      const voulue = hauteur();
      f.style.height = `${voulue}px`;
      f.style.paddingBottom = '';
      if (hauteur() > voulue) racine.style.overflowY = 'auto';
    };
    // Marges du premier et du dernier paragraphe comprises dans la hauteur.
    body.style.display = 'flow-root';
    body.style.height = 'auto';
    ajuster();
    const suivi = new ResizeObserver(ajuster);
    suivi.observe(body);
    suivi.observe(f);
    return () => suivi.disconnect();
  }, [charge]);
  return (
    <iframe
      ref={cadre}
      className="mails-cadre"
      title="Contenu du mail"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      srcDoc={srcDoc}
      onLoad={() => setCharge((n) => n + 1)}
    />
  );
}

const ADRESSE = /(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]'’»])/;
const CITATION =
  /^(>|Le .{5,200} a écrit\s*:\s*$|On .{5,200} wrote:\s*$|-{2,} ?(Original|Message)|_{20,}$)/m;

const lignes = (texte: string): ReactNode[] =>
  texte.split(ADRESSE).map((morceau, i) =>
    i % 2 ? (
      <a key={i} href={morceau} target="_blank" rel="noopener noreferrer">
        {morceau}
      </a>
    ) : (
      morceau
    ),
  );

export function CorpsTexte({ texte }: { texte: string }) {
  const debut = CITATION.exec(texte)?.index ?? texte.length;
  const [ecrit, cite] = [texte.slice(0, debut).trimEnd(), texte.slice(debut).trim()];
  return (
    <div className="mails-texte">
      {ecrit && <p>{lignes(ecrit)}</p>}
      {cite && (
        <details open={!ecrit}>
          <summary>Afficher les messages cités</summary>
          <p>{lignes(cite)}</p>
        </details>
      )}
    </div>
  );
}
