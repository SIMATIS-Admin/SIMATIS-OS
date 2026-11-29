import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Image } from './Image.js';
import { COTE, type Op } from './visuel.js';

// Carrousel : LinkedIn attend un PDF, obtenu par l'impression du navigateur, une page par image.
export function Impression({ pages, onFini }: { pages: Op[][]; onFini: () => void }) {
  useEffect(() => {
    document.body.classList.add('mkt-imprime');
    window.addEventListener('afterprint', onFini);
    // Le temps que les pages soient posées.
    const minuterie = setTimeout(() => window.print(), 100);
    return () => {
      clearTimeout(minuterie);
      window.removeEventListener('afterprint', onFini);
      document.body.classList.remove('mkt-imprime');
    };
  }, [onFini]);
  return createPortal(
    <div className="mkt-impression">
      <style>{`@page { size: ${COTE}px ${COTE}px; margin: 0; }`}</style>
      {pages.map((ops, n) => (
        <Image key={n} ops={ops} />
      ))}
    </div>,
    document.body,
  );
}
