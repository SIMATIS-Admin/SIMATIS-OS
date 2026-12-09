import { Plan } from './Plan.js';
import { Publications } from './Publications.js';
import { Retombees } from './Retombees.js';

export function Marketing({
  slug,
  marque,
  onglet,
}: {
  slug: string;
  marque: string;
  onglet?: string | undefined;
}) {
  const actif = onglet === 'plan' || onglet === 'retombees' ? onglet : '';
  return (
    <div className="mkt">
      <nav className="mkt-choix" aria-label="Marketing">
        {(
          [
            ['', 'Semaine'],
            ['plan', 'Plan'],
            ['retombees', 'Retombées'],
          ] as const
        ).map(([cle, libelle]) => (
          <a
            key={libelle}
            href={`#/${slug}/publications${cle ? `/onglet/${cle}` : ''}`}
            className={actif === cle ? 'actif' : ''}
            aria-current={actif === cle ? 'page' : undefined}
          >
            {libelle}
          </a>
        ))}
      </nav>
      {actif === 'plan' ? (
        <Plan slug={slug} />
      ) : actif === 'retombees' ? (
        <Retombees slug={slug} />
      ) : (
        <Publications slug={slug} marque={marque} />
      )}
    </div>
  );
}
