import type { ReactNode, Ref } from 'react';
import { insecable } from './outils.js';
import type { Phrase } from './phrase.js';

// Une phrase, et un seul bouton plein : le reste de l'écran attend dessous.
export function EnTete({
  jour,
  titre,
  sous = null,
  repere,
  children,
}: {
  jour: string;
  titre: string;
  sous?: string | null;
  // Le clavier y revient quand ce qu'il tenait a disparu.
  repere: Ref<HTMLHeadingElement>;
  children: ReactNode;
}) {
  return (
    <header className="aj-tete">
      <div>
        <p className="aj-jour">{jour}</p>
        <h2 ref={repere} tabIndex={-1}>
          {insecable(titre)}
        </h2>
        {sous && <p className="aj-sous">{insecable(sous)}</p>}
      </div>
      <div className="aj-gestes">{children}</div>
    </header>
  );
}

// Un lien quand il mène ailleurs, un bouton quand il agit ici.
export function BoutonPhrase({
  bouton: { texte, geste },
  onGeste,
}: {
  bouton: NonNullable<Phrase['bouton']>;
  onGeste: (g: NonNullable<Phrase['bouton']>['geste']) => void;
}) {
  const lien = geste.genre === 'lien' ? geste.lien : geste.genre === 'lot' ? geste.lot.lien : null;
  return lien ? (
    <a className="btn go aj-grand" href={lien}>
      {texte}
    </a>
  ) : (
    <button type="button" className="btn go aj-grand" onClick={() => onGeste(geste)}>
      {texte}
    </button>
  );
}
