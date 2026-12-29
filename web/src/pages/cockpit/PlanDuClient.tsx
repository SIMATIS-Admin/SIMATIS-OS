import type { ActionDuPlan, CockpitClient } from '../../api.js';
import { Icon } from '../../icons.js';
import { texteValeur } from '../plan-action/calcul-indicateurs.js';
import { retard } from '../plan-action/formats.js';
import {
  aRelancer,
  detailAction,
  lienDuPlan,
  objetDuRdv,
  quandDate,
  texteRelancer,
} from './phraseClient.js';

type Plan = NonNullable<CockpitClient['plan']>;

// Le plan d'action du client : ce qui a pris du retard, puis ce qui vient dans le mois.
export function PlanDAction({
  slug,
  plan,
  onRelancer,
}: {
  slug: string;
  plan: Plan;
  onRelancer: (a: ActionDuPlan) => void;
}) {
  const lien = lienDuPlan(slug, plan.id);
  return (
    <section className="aj-bloc" aria-labelledby="aj-plan">
      <header>
        <h3 id="aj-plan">Plan d’action</h3>
        <a className="aj-lien" href={lien}>
          Voir le plan
        </a>
      </header>
      {plan.actions.length === 0 ? (
        <p className="aj-vide">Aucune action à suivre ce mois-ci.</p>
      ) : (
        <ul className="aj-panneau">
          {plan.actions.map((a) => {
            const tard = a.retard > 0;
            const etat = tard ? retard(a.retard) : a.bloquee ? 'bloquée' : "à l'heure";
            return (
              <li key={a.id} className={`aj-action${tard || a.bloquee ? ' tard' : ''}`}>
                <span className="aj-ico">
                  <Icon name={tard || a.bloquee ? 'clock' : 'check'} />
                </span>
                <div>
                  <p className="aj-titre">{a.titre}</p>
                  <p className="aj-detail-lot">{detailAction(a)}</p>
                </div>
                <span className="aj-num">{etat}</span>
                {aRelancer(a) ? (
                  <button
                    type="button"
                    className="btn sm"
                    aria-label={`${texteRelancer(a)} : ${a.titre}`}
                    onClick={() => onRelancer(a)}
                  >
                    {texteRelancer(a)}
                  </button>
                ) : (
                  <a className="btn sm" href={lien} aria-label={`Ouvrir : ${a.titre}`}>
                    Ouvrir
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const Jauge = ({ part }: { part: number }) => (
  <span className="aj-jauge" aria-hidden="true">
    <i style={{ width: `${Math.min(100, Math.max(0, part))}%` }} />
  </span>
);

export function DepuisLeDebut({ plan }: { plan: Plan }) {
  return (
    <section className="aj-bloc" aria-labelledby="aj-debut">
      <header>
        <h3 id="aj-debut">Depuis le début du mandat</h3>
      </header>
      <dl className="aj-chiffres">
        <div>
          <dt>Actions terminées</dt>
          <dd className="aj-num">
            {plan.faites} sur {plan.total}
          </dd>
          {plan.total > 0 && <Jauge part={(100 * plan.faites) / plan.total} />}
        </div>
        {plan.indicateurs.map((i) => (
          <div key={i.id}>
            <dt>{i.libelle}</dt>
            <dd className="aj-num">
              {texteValeur(i.valeur, i.unite)}
              {i.cible !== null && `, cible ${texteValeur(i.cible, i.unite)}`}
            </dd>
            {i.progression !== null && <Jauge part={i.progression} />}
          </div>
        ))}
      </dl>
    </section>
  );
}

export function ProchainesDates({ d, jour }: { d: CockpitClient; jour: string }) {
  return (
    <section className="aj-bloc" aria-labelledby="aj-dates">
      <header>
        <h3 id="aj-dates">Prochaines dates</h3>
      </header>
      {d.dates.length > 0 && (
        <ul className="aj-dates">
          {d.dates.map((x) => {
            const titre = x.genre === 'rdv' ? objetDuRdv(x.titre) : x.titre;
            return (
              <li key={`${x.date}${x.titre}`}>
                <span>
                  {x.lien ? <a href={x.lien}>{titre}</a> : titre}
                  {x.genre === 'jalon' && <small>Jalon du plan</small>}
                </span>
                <span className="aj-num">{quandDate(x.date, jour)}</span>
              </li>
            );
          })}
        </ul>
      )}
      {d.agenda === 'erreur' ? (
        <p className="aj-vide">L’agenda n’a pas pu être lu.</p>
      ) : d.agenda === 'non_configure' ? (
        <p className="aj-vide">L’agenda n’est pas encore connecté.</p>
      ) : (
        d.dates.length === 0 && <p className="aj-vide">Aucune date à venir.</p>
      )}
    </section>
  );
}
