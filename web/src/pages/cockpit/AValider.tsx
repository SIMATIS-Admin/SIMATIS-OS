import { useState, type ReactNode } from 'react';
import type { BilanRoutines } from '../../api.js';
import { Icon } from '../../icons.js';
import type { APreparer, Lot } from './lots.js';
import { arrondir, duree } from './outils.js';

// Ce que Claude ou l'OS a préparé : une ligne par lot, toute la ligne se clique.
export function AValider({
  lots,
  finis,
  onLot,
  children,
}: {
  lots: Lot[];
  finis: string[];
  onLot: (l: Lot) => void;
  // Ce que Claude doit encore préparer.
  children: ReactNode;
}) {
  const vert = (titre: string, detail?: string) => (
    <li key={titre} className="aj-lot fini">
      <span className="aj-ico">
        <Icon name="check" />
      </span>
      <span>
        <span className="aj-titre">{titre}</span>
        {detail && <span className="aj-detail-lot">{detail}</span>}
      </span>
    </li>
  );
  return (
    <section className="aj-bloc" aria-labelledby="aj-valider">
      <header>
        <h3 id="aj-valider">À valider</h3>
      </header>
      {lots.length + finis.length > 0 ? (
        <ul className="aj-panneau">
          {lots.map((l) => {
            const contenu = (
              <>
                <span className="aj-ico">
                  <Icon name={l.icone} />
                </span>
                <span>
                  <span className="aj-titre">{l.titre}</span>
                  {l.detail && <span className="aj-detail-lot">{l.detail}</span>}
                </span>
                <span className="aj-num">{duree(arrondir(l.minutes))}</span>
                <Icon name="apres" />
              </>
            );
            return (
              <li key={l.id}>
                {l.lien ? (
                  <a className="aj-lot" href={l.lien}>
                    {contenu}
                  </a>
                ) : (
                  <button type="button" className="aj-lot" onClick={() => onLot(l)}>
                    {contenu}
                  </button>
                )}
              </li>
            );
          })}
          {lots.length > 0
            ? finis.map((f) => vert(f))
            : vert('Tout est validé', `${finis.join(', ')}.`)}
        </ul>
      ) : (
        <p className="aj-vide">Rien à valider pour le moment.</p>
      )}
      {children}
    </section>
  );
}

type Blocage = NonNullable<BilanRoutines['blocage']>['type'];
const LEVEE: Record<Blocage, string> = {
  mac: 'le Mac sera réveillé',
  deconnecte: 'sa connexion sera refaite',
  reseau: 'il répondra de nouveau',
  limite: "sa limite d'usage sera passée",
};

const etat = ({ n, max, etat }: APreparer, espace: string, blocage: Blocage | null) => {
  const relances = `${n} relance${n > 1 ? 's' : ''} pour ${espace}`;
  switch (etat) {
    case 'en_cours':
      return `Claude prépare ${relances} en ce moment.`;
    case 'demandee':
      return blocage
        ? `Claude préparera ${relances} dès que ${LEVEE[blocage]}.`
        : `Claude va bientôt préparer ${relances}.`;
    case 'plein':
      return `${n} autre${n > 1 ? 's' : ''} relance${n > 1 ? 's' : ''} pour ${espace}, dès que celles-ci seront relues.`;
    case 'possible':
      return `Claude doit encore préparer ${relances}${n > max ? `, ${max} à la fois` : ''}.`;
  }
};

// Où en est Claude pour un espace. La liste reste accessible : on peut écrire soi-même, ou reporter.
export function Preparation({
  prep,
  espace,
  blocage,
  occupe,
  onPreparer,
  children,
}: {
  prep: APreparer;
  espace: string;
  // Ce qui empêche Claude de travailler en ce moment.
  blocage: Blocage | null;
  occupe: boolean;
  onPreparer: () => void;
  children: ReactNode;
}) {
  const [ouvert, setOuvert] = useState(false);
  return (
    <div className="aj-prep">
      <p role="status">{etat(prep, espace, blocage)}</p>
      {prep.etat === 'possible' && (
        <button
          type="button"
          className="aj-lien"
          aria-label={`Préparer maintenant : ${espace}`}
          aria-busy={occupe}
          onClick={onPreparer}
        >
          Préparer maintenant
        </button>
      )}
      <button
        type="button"
        className="aj-lien"
        aria-expanded={ouvert}
        aria-label={`${ouvert ? 'Masquer' : 'Voir'} la liste : ${espace}`}
        onClick={() => setOuvert(!ouvert)}
      >
        {ouvert ? 'Masquer la liste' : 'Voir la liste'}
      </button>
      {ouvert && <ul className="aj-panneau">{children}</ul>}
    </div>
  );
}
