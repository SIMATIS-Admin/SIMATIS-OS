import { Plan } from './Plan.js';
import { Publications } from './Publications.js';

export function Marketing({
  slug,
  marque,
  onglet,
}: {
  slug: string;
  marque: string;
  onglet?: string | undefined;
}) {
  const plan = onglet === 'plan';
  return (
    <div className="mkt">
      <nav className="mkt-choix" aria-label="Marketing">
        <a
          href={`#/${slug}/publications`}
          className={plan ? '' : 'actif'}
          aria-current={plan ? undefined : 'page'}
        >
          Semaine
        </a>
        <a
          href={`#/${slug}/publications/onglet/plan`}
          className={plan ? 'actif' : ''}
          aria-current={plan ? 'page' : undefined}
        >
          Plan
        </a>
      </nav>
      {plan ? <Plan slug={slug} /> : <Publications slug={slug} marque={marque} />}
    </div>
  );
}
