import type { JourCockpit } from '../../api.js';
import { frise, type BlocJour } from './journee.js';
import { duree, heureLisible } from './outils.js';
import { MINUTE } from './temps.js';

const longueur = (b: { debut: string; fin: string }) =>
  duree(Math.round((Date.parse(b.fin) - Date.parse(b.debut)) / MINUTE));
const pluriel = (minutes: number) => ((minutes < 60 ? minutes : minutes / 60) >= 2 ? 's' : '');

function Bloc({ b, maintenant }: { b: BlocJour; maintenant: number }) {
  if (b.genre === 'maintenant')
    return (
      <li className="aj-maintenant">
        <span className="aj-heure">{heureLisible(maintenant)}</span>
        <span className="sr-only">maintenant</span>
        <i aria-hidden="true" />
      </li>
    );
  if (b.genre === 'libre')
    return (
      <li>
        {/* Le trait donne déjà l'heure de ce qui commence maintenant. */}
        <span className="aj-heure">
          {b.reserve && Date.parse(b.debut) > maintenant && heureLisible(b.debut)}
        </span>
        <span className="aj-libre" style={{ minHeight: b.hauteur }}>
          {duree(b.minutes)} {b.reserve ? 'réservée' : 'libre'}
          {pluriel(b.minutes)}
        </span>
      </li>
    );
  const passe = b.genre === 'passe';
  const contenu = (
    <>
      <b>{b.nom}</b>
      {!passe && <small>{[b.motif, longueur(b)].filter(Boolean).join(', ')}</small>}
    </>
  );
  const props = {
    className: passe ? 'aj-passe' : 'aj-rdv',
    ...(passe ? {} : { style: { minHeight: b.hauteur } }),
  };
  return (
    <li>
      <span className="aj-heure">{heureLisible(b.debut)}</span>
      {b.lien ? (
        <a href={b.lien} {...props}>
          {contenu}
        </a>
      ) : (
        <span {...props}>{contenu}</span>
      )}
    </li>
  );
}

// La journée en frise : la hauteur d'un bloc dit sa durée.
export function MaJournee({ d, maintenant }: { d: JourCockpit; maintenant: number }) {
  const { agenda } = d.selection;
  return (
    <section className="aj-bloc" aria-labelledby="aj-journee">
      <header>
        <h3 id="aj-journee">Ma journée</h3>
      </header>
      {d.agenda !== 'ok' && agenda.length === 0 ? (
        <p className="aj-vide">
          {d.agenda === 'erreur'
            ? "L'agenda n'a pas pu être lu."
            : "L'agenda n'est pas encore connecté."}
        </p>
      ) : agenda.length > 0 ? (
        <ol className="aj-frise">
          {frise(d.selection, maintenant).map((b) => (
            <Bloc
              key={`${b.genre}${'debut' in b ? b.debut : ''}${'nom' in b ? b.nom : ''}`}
              b={b}
              maintenant={maintenant}
            />
          ))}
        </ol>
      ) : (
        <p className="aj-vide">Aucun rendez-vous.</p>
      )}
    </section>
  );
}

// Le cap : ce que les sept derniers jours ont donné, face au rythme que demande l'objectif.
export function Cap({ d, onOuvrir }: { d: JourCockpit['ouJenSuis']; onOuvrir: () => void }) {
  const fait = d.reel.rdv;
  // Le rythme est fractionnaire (2,4 par semaine) : un rendez-vous, lui, est entier.
  const vise = d.rythme && Math.ceil(d.rythme.parSemaine.rdv);
  return (
    <section className="aj-bloc aj-cap" aria-labelledby="aj-cap">
      <header>
        <h3 id="aj-cap">Le cap</h3>
      </header>
      {d.objectifMensuel > 0 ? (
        <button type="button" className="aj-cap-ligne" onClick={onOuvrir}>
          <span>Rendez-vous obtenus en 7 jours</span>
          <span className="aj-num">{vise ? `${fait} sur ${vise}` : fait}</span>
          {!!vise && (
            <span className="aj-jauge" aria-hidden="true">
              <i style={{ width: `${Math.min(100, (100 * fait) / vise)}%` }} />
            </span>
          )}
        </button>
      ) : (
        <button type="button" className="aj-lien" onClick={onOuvrir}>
          Définir le cap
        </button>
      )}
    </section>
  );
}
