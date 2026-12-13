import type { ReactNode } from 'react';
import type { CleSeanceCockpit, ElementProgramme } from '../../api.js';
import { heureParis } from '../taches/creneaux.js';
import { UNITES, duree, estCleSeance, fin } from './outils.js';

const creneau = (e: ElementProgramme) =>
  e.debut ? `${heureParis(e.debut)} – ${heureParis(new Date(fin(e)).toISOString())}` : '';

// La carte en tête du cockpit : l'élément de la journée en cours (sinon le prochain), avec un seul
// gros bouton qui dit ce qu'il fait, puis ce qui vient ensuite. Les cases et les étiquettes sont
// celles de la frise, passées par Journee pour que cocher ici ou là-bas fasse la même chose.
export function Maintenant({
  slug,
  focus,
  ensuite,
  actions,
  maintenant,
  faits,
  seancesFaites,
  enCours,
  rienDePrevu,
  etiquettes,
  caseTravail,
  onFait,
  onSeance,
}: {
  slug: string;
  focus: ElementProgramme | null;
  ensuite: ElementProgramme | null;
  // Les actions du bloc affiché (vide pour un autre genre d'élément).
  actions: ElementProgramme[];
  maintenant: number;
  faits: Set<string>;
  seancesFaites: CleSeanceCockpit[];
  enCours: boolean;
  rienDePrevu: boolean;
  etiquettes: (e: ElementProgramme) => ReactNode;
  caseTravail: (e: ElementProgramme) => ReactNode;
  onFait: (e: ElementProgramme) => void;
  onSeance: (cle: CleSeanceCockpit, fait: boolean) => void;
}) {
  const suite = ensuite?.debut && (
    <p className="cockpit-maintenant-ensuite">
      Ensuite : <span className="num">{heureParis(ensuite.debut)}</span> {ensuite.titre}
    </p>
  );

  if (!focus) {
    return (
      <section className="cockpit-maintenant vide" aria-labelledby="cockpit-maintenant-titre">
        <h3 id="cockpit-maintenant-titre">
          {rienDePrevu ? "Rien de prévu aujourd'hui" : "Plus rien de prévu aujourd'hui"}
        </h3>
        <p>Ce qui reste à placer se trouve dans Ma journée, juste en dessous.</p>
      </section>
    );
  }

  const debut = focus.debut ? Date.parse(focus.debut) : Number.NaN;
  const etat =
    fin(focus) <= maintenant
      ? { texte: 'En retard', classe: ' retard' }
      : debut <= maintenant
        ? { texte: 'En cours', classe: ' en-cours' }
        : { texte: 'À suivre', classe: '' };
  const quand = (
    <p className="cockpit-maintenant-quand">
      <span className={`cockpit-maintenant-etat${etat.classe}`}>{etat.texte}</span>
      <span className="num">{creneau(focus)}</span>
    </p>
  );

  let corps: ReactNode;
  if (focus.genre === 'bloc') {
    const restantes = actions.filter((a) => !faits.has(a.id));
    const prochaine = restantes[0];
    const faites = actions.length - restantes.length;
    corps = (
      <>
        <div className="cockpit-maintenant-progression">
          <span>
            {faites} sur {actions.length} faite{faites > 1 ? 's' : ''}
          </span>
          <div
            className="cockpit-barre"
            role="img"
            aria-label={`${faites} actions faites sur ${actions.length}`}
          >
            <i
              style={{
                width: `${actions.length ? Math.round((faites / actions.length) * 100) : 0}%`,
              }}
            />
          </div>
        </div>
        {prochaine && (
          <button
            type="button"
            className="btn go cockpit-maintenant-action"
            disabled={enCours}
            onClick={() => onFait(prochaine)}
          >
            C&apos;est fait : {prochaine.titre}
          </button>
        )}
        <ul className="cockpit-jour-actions cockpit-maintenant-actions">
          {actions.map((a) => (
            <li key={a.id} className={faits.has(a.id) ? 'fait' : undefined}>
              {caseTravail(a)}
              <span>{a.titre}</span>
              {etiquettes(a)}
            </li>
          ))}
        </ul>
      </>
    );
  } else if (focus.genre === 'seance') {
    const cle = estCleSeance(focus.source.id) ? focus.source.id : null;
    const faite = cle !== null && seancesFaites.includes(cle);
    corps = (
      <>
        {cle && focus.objectif !== undefined && (
          <p className="cockpit-maintenant-detail">
            Objectif : {focus.objectif} {UNITES[cle][focus.objectif > 1 ? 1 : 0]}
          </p>
        )}
        <div className="cockpit-maintenant-boutons">
          {focus.ecran && (
            <a className="btn go cockpit-maintenant-action" href={focus.ecran}>
              Ouvrir {focus.titre}
            </a>
          )}
          {cle && (
            <label className="cockpit-maintenant-case">
              <input
                type="checkbox"
                checked={faite}
                disabled={enCours}
                onChange={() => onSeance(cle, !faite)}
              />
              Séance faite
            </label>
          )}
        </div>
      </>
    );
  } else if (focus.genre === 'rdv') {
    corps = (
      <a className="btn go cockpit-maintenant-action" href={`#/${slug}/agenda`}>
        Ouvrir l&apos;agenda
      </a>
    );
  } else {
    corps = (
      <button
        type="button"
        className="btn go cockpit-maintenant-action"
        disabled={enCours}
        onClick={() => onFait(focus)}
      >
        C&apos;est fait : {focus.titre}
      </button>
    );
  }

  return (
    <section className="cockpit-maintenant" aria-labelledby="cockpit-maintenant-titre">
      {quand}
      <h3 id="cockpit-maintenant-titre">
        {focus.titre} <span className="cockpit-maintenant-duree">{duree(focus.minutes)}</span>
      </h3>
      {focus.genre !== 'bloc' && (
        <span className="cockpit-jour-etiquettes">{etiquettes(focus)}</span>
      )}
      {corps}
      {suite}
    </section>
  );
}
