import { useEffect, useState, type ReactNode } from 'react';
import {
  ajouterAgendaGoogle,
  brancherAgendaInfomaniak,
  confirmerPassageAgenda,
  fetchAgendas,
  revenirAgendaGoogle,
  saveReglages,
  suivreAgenda,
  syncConnexion,
  type AgendaOs,
  type AgendasReponse,
  type ConnexionInfo,
  type FournisseurAgenda,
} from '../../api.js';
import { Tip } from '../widgets.js';
import { depuis, Echec, messageDe, Verrou } from './communs.js';
import { PageReservation } from './PageReservation.js';

const DROITS: Record<AgendaOs['droits'], string> = {
  modification: 'accès complet',
  lecture: 'lecture',
  occupe: 'heures prises seulement',
};

const NOMS: Record<FournisseurAgenda, { nom: string; de: string; chez: string }> = {
  google: { nom: 'Google Agenda', de: 'de Google Agenda', chez: 'dans Google Agenda' },
  infomaniak: { nom: 'Infomaniak', de: 'd’Infomaniak', chez: 'chez Infomaniak' },
};
const autre = (f: FournisseurAgenda): FournisseurAgenda =>
  f === 'google' ? 'infomaniak' : 'google';

const jourCourt = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'Europe/Paris',
  });

function BrancherAgendaInfomaniak({
  slug,
  enPlace,
  onDone,
}: {
  slug: string;
  enPlace: boolean;
  onDone: () => void;
}) {
  const [identifiant, setIdentifiant] = useState('');
  const [motDePasse, setMotDePasse] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    setBusy(true);
    setError(null);
    brancherAgendaInfomaniak(slug, identifiant.trim(), motDePasse.trim())
      .then(onDone, (e: unknown) => setError(messageDe(e)))
      .finally(() => setBusy(false));
  };
  return (
    <div className="stack" style={{ gap: 8 }}>
      {enPlace && (
        <p className="small" style={{ margin: 0 }}>
          Avant de continuer, refaites d’abord la copie de votre agenda Google chez Infomaniak :
          l’OS lira ce qui s’y trouve. Rien n’est effacé chez Google.
        </p>
      )}
      <p className="small" style={{ margin: 0 }}>
        Ouvrez config.infomaniak.com, puis « Synchronisation manuelle »&nbsp;: les deux informations
        y sont. Ce n’est pas le mot de passe d’appareil des mails.
      </p>
      <div className="grid g2">
        <label className="field">
          <span>Identifiant Infomaniak (deux lettres et des chiffres)</span>
          <input
            className="input"
            autoComplete="off"
            placeholder="AB12345"
            value={identifiant}
            onChange={(e) => setIdentifiant(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Mot de passe d’application</span>
          <input
            className="input"
            type="password"
            autoComplete="off"
            value={motDePasse}
            onChange={(e) => setMotDePasse(e.target.value)}
          />
        </label>
      </div>
      <div>
        <button
          className="btn primary"
          disabled={busy || !identifiant.trim() || !motDePasse.trim()}
          onClick={submit}
        >
          {busy ? 'Vérification…' : 'Vérifier et brancher l’agenda Infomaniak'}
        </button>
      </div>
      {error && <Echec>{error}</Echec>}
      <Verrou>
        Le mot de passe reste sur l’ordinateur de l’OS : il n’est plus jamais affiché.
      </Verrou>
    </div>
  );
}

// Aucun agenda branché : `children` est la voie Google.
export function ChoixAgenda({
  slug,
  onChange,
  children,
}: {
  slug: string;
  onChange: () => void;
  children: ReactNode;
}) {
  const [infomaniak, setInfomaniak] = useState(false);
  return (
    <>
      <div className="seg" style={{ alignSelf: 'flex-start' }}>
        <button
          className={infomaniak ? '' : 'on'}
          aria-pressed={!infomaniak}
          onClick={() => setInfomaniak(false)}
        >
          Google Agenda
        </button>
        <button
          className={infomaniak ? 'on' : ''}
          aria-pressed={infomaniak}
          onClick={() => setInfomaniak(true)}
        >
          Agenda Infomaniak
        </button>
      </div>
      {infomaniak ? (
        <BrancherAgendaInfomaniak slug={slug} enPlace={false} onDone={onChange} />
      ) : (
        children
      )}
    </>
  );
}

function ChangerDeFournisseur({
  slug,
  c,
  onChange,
}: {
  slug: string;
  c: ConnexionInfo;
  onChange: () => void;
}) {
  const [ouvert, setOuvert] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (c.fournisseur === 'google-agenda')
    return ouvert ? (
      <BrancherAgendaInfomaniak slug={slug} enPlace onDone={onChange} />
    ) : (
      <div>
        <button className="btn sm" onClick={() => setOuvert(true)}>
          Passer à l’agenda Infomaniak
        </button>
      </div>
    );
  const revenir = () => {
    setBusy(true);
    setError(null);
    revenirAgendaGoogle(slug)
      .then(onChange, (e: unknown) => setError(messageDe(e)))
      .finally(() => setBusy(false));
  };
  return (
    <>
      {(c.etat === 'erreur' || c.secret?.present === false) && (
        <BrancherAgendaInfomaniak slug={slug} enPlace={false} onDone={onChange} />
      )}
      <div>
        <button className="btn sm" disabled={busy} onClick={revenir}>
          Revenir à Google Agenda
        </button>
      </div>
      {error && <Echec>{error}</Echec>}
    </>
  );
}

// L'ancien agenda sert encore : dit pourquoi, et comment en sortir.
function PassageEnAttente({
  passage: { vers, restants, total, repris },
  occupe,
  onConfirmer,
}: {
  passage: NonNullable<AgendasReponse['passage']>;
  occupe: boolean;
  onConfirmer: () => void;
}) {
  const { nom, chez } = NOMS[vers];
  const debut = `Vos rendez-vous viennent encore ${NOMS[autre(vers)].de} : `;
  if (restants.length > 0) {
    const pluriel = restants.length > 1;
    return (
      <div className="alert amber">
        <div>
          {debut}
          {restants.map((n) => `« ${n} »`).join(', ')}{' '}
          {pluriel ? 'n’ont pas encore pu être lus' : 'n’a pas encore pu être lu'} {chez}.{' '}
          {pluriel ? 'S’ils ne servent plus, décochez-les.' : 'S’il ne sert plus, décochez-le.'}
        </div>
      </div>
    );
  }
  const avoir =
    total === 1
      ? 'n’a pas votre rendez-vous à venir'
      : repris === 0
        ? `n’a aucun de vos ${total} rendez-vous à venir`
        : `n’a que ${repris} de vos ${total} rendez-vous à venir`;
  return (
    <div className="alert amber">
      <div className="stack" style={{ gap: 8 }}>
        <span>
          {debut}
          {nom} {avoir}. Cochez l’agenda qui les porte, ou recopiez-les.
        </span>
        <div>
          <button className="btn sm" disabled={occupe} onClick={onConfirmer}>
            Passer quand même à {nom}
          </button>
        </div>
      </div>
    </div>
  );
}

export function AgendaConnexion({
  slug,
  c,
  onChange,
}: {
  slug: string;
  c: ConnexionInfo;
  onChange: () => void;
}) {
  const [lus, setLus] = useState<AgendasReponse | null>(null);
  const [enCours, setEnCours] = useState<AgendaOs | null>(null);
  const [identifiant, setIdentifiant] = useState('');
  const [occupe, setOccupe] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { tamponMin = 15 } = c.reglages as { tamponMin?: number };
  const google = c.fournisseur === 'google-agenda';
  // Un autre fournisseur, ou une relecture : la liste n'est plus la même.
  useEffect(() => {
    let vivant = true;
    fetchAgendas(slug).then(
      (r) => vivant && setLus(r),
      (e: unknown) => vivant && setError(messageDe(e)),
    );
    return () => {
      vivant = false;
    };
  }, [slug, c.fournisseur, c.derniereSynchro]);

  const faire = async (geste: () => Promise<unknown>) => {
    setOccupe(true);
    setError(null);
    try {
      return await geste();
    } catch (e) {
      setError(messageDe(e));
    } finally {
      setOccupe(false);
      setEnCours(null);
    }
  };
  const basculer = (a: AgendaOs) => {
    setEnCours(a);
    void faire(() => suivreAgenda(slug, a.id, !a.suivi).then(setLus));
  };
  const ajouter = () =>
    void faire(async () => {
      setLus(await ajouterAgendaGoogle(slug, identifiant.trim()));
      setIdentifiant('');
    });
  const passage = lus?.passage;
  const agendas = (lus?.agendas ?? []).filter((a) =>
    passage
      ? // Pendant un changement, ceux de l'ancien fournisseur ne se choisissent plus.
        a.fournisseur === passage.vers
      : // Une salle et les jours fériés ne sont pas le temps du pilote.
        a.genre === 'simple',
  );
  const relu = lus && 'releveLe' in lus ? lus.releveLe : c.derniereSynchro;
  const { de, n: absents, premiers } = lus?.manquants ?? { de: 'google', n: 0, premiers: [] };
  const confirmer = () =>
    void faire(async () => {
      setLus(await confirmerPassageAgenda(slug));
      onChange();
    });
  const probleme = c.derniereErreur ?? (lus && 'erreur' in lus ? lus.erreur : null);
  return (
    <div className="panel-b stack">
      <div className="grid g2">
        <div className="field">
          <span>
            Agendas lus{' '}
            <Tip text="Cochez les agendas dont les rendez-vous comptent : ils apparaissent dans le Cockpit et les Rendez-vous, et leurs heures ne sont plus proposées." />
          </span>
          {lus === null && !error ? (
            <p className="small muted" role="status">
              Lecture des agendas…
            </p>
          ) : agendas.length > 0 ? (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {agendas.map((a) => (
                <li key={a.id}>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={enCours?.id === a.id ? !a.suivi : a.suivi}
                      disabled={occupe}
                      onChange={() => basculer(a)}
                    />
                    <span>
                      <b>{a.nom}</b>
                      {a.principal ? ' (principal)' : ''}
                      <small className="muted">
                        {' · '}
                        {a.erreur ? `pas relu : ${a.erreur}` : DROITS[a.droits]}
                      </small>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          ) : (
            <p className="small muted">Aucun agenda lu pour l’instant.</p>
          )}
          {google && (
            <>
              <div className="row" style={{ gap: 8, marginTop: 8 }}>
                <input
                  className="input"
                  placeholder="Identifiant d'un autre agenda"
                  aria-label="Identifiant d'un autre agenda"
                  value={identifiant}
                  onChange={(e) => setIdentifiant(e.target.value)}
                />
                <button
                  className="btn sm"
                  disabled={occupe || !identifiant.trim()}
                  onClick={ajouter}
                >
                  Ajouter
                </button>
              </div>
              <p className="small muted">
                Un agenda absent de la liste : ouvrez-le dans Google Agenda, puis collez son
                identifiant ici.
              </p>
            </>
          )}
        </div>
        <label className="field">
          <span>Marge autour des rendez-vous</span>
          <select
            className="input"
            value={tamponMin}
            onChange={(e) =>
              void faire(() =>
                saveReglages(slug, 'agenda', { tamponMin: Number(e.target.value) }).then(onChange),
              )
            }
          >
            <option value={0}>Aucune</option>
            <option value={15}>15 minutes</option>
            <option value={30}>30 minutes</option>
          </select>
        </label>
      </div>
      <div className="row" style={{ gap: 8, alignItems: 'center' }}>
        <span className="small muted">
          {relu ? `Relu ${depuis(relu)}` : 'Pas encore lu'}, puis toutes les 5 minutes.
        </span>
        <button
          className="btn sm"
          disabled={occupe}
          onClick={() => void faire(() => syncConnexion(slug, 'agenda').finally(onChange))}
        >
          Relire maintenant
        </button>
      </div>
      {error && <Echec>{error}</Echec>}
      {/* Le changement en attente est déjà expliqué plus bas ; un accès refusé, non. */}
      {probleme && probleme !== error && !(passage && c.etat === 'ok') && (
        <Echec>Dernière lecture : {probleme}</Echec>
      )}
      {passage && <PassageEnAttente passage={passage} occupe={occupe} onConfirmer={confirmer} />}
      {absents > 0 && (
        <div className="alert amber">
          <div>
            {absents > 1
              ? `${absents} rendez-vous à venir ${NOMS[de].de} ne sont pas ${NOMS[autre(de)].chez}`
              : `Un rendez-vous à venir ${NOMS[de].de} n’est pas ${NOMS[autre(de)].chez}`}{' '}
            : {premiers.map((r) => `${r.titre || 'sans titre'} (${jourCourt(r.debut)})`).join(', ')}
            {absents > premiers.length ? '…' : '.'}{' '}
            {de === 'google'
              ? 'Recopiez votre agenda chez Infomaniak, ou revenez à Google Agenda.'
              : absents > 1
                ? 'Ajoutez-les dans Google Agenda.'
                : 'Ajoutez-le dans Google Agenda.'}
          </div>
        </div>
      )}
      <Verrou>
        L’OS garde sa propre copie de ces agendas : il continue de marcher en cas de panne.
      </Verrou>
      <PageReservation slug={slug} />
      <ChangerDeFournisseur key={c.fournisseur} slug={slug} c={c} onChange={onChange} />
    </div>
  );
}
