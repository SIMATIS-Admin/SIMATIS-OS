import { useCallback, useEffect, useRef, useState } from 'react';
import {
  appliquerRetouche,
  demanderRetouche,
  ecarterRetouche,
  fetchMarketing,
  importerPublication,
  modifierPublication,
  preparerMarketing,
  type PublicationMarketing,
  type VueMarketing,
} from '../../api.js';
import { decaler, jourCourt, jourLong } from '../../marketing.js';
import { Fenetre } from '../Fenetre.js';

const ETATS = { publiee: 'Publiée', passee: 'Passée', a_relire: 'À relire' } as const;
const LINKEDIN = 'https://www.linkedin.com/feed/';
const SUIVI_MS = 5000;

export function Publications({ slug }: { slug: string }) {
  const [semaine, setSemaine] = useState<string>();
  const [vue, setVue] = useState<VueMarketing>();
  const [choisi, setChoisi] = useState<string>();
  const [erreur, setErreur] = useState('');
  const [importe, setImporte] = useState<string | null>(null);
  // Les écritures passent l'une après l'autre : le texte quitté est enregistré avant la retouche.
  const file = useRef(Promise.resolve());

  const charger = useCallback(
    () =>
      fetchMarketing(slug, semaine).then(setVue, (e: Error) => {
        setErreur(e.message);
      }),
    [slug, semaine],
  );
  useEffect(() => void charger(), [charger]);

  const attend =
    !!vue && (vue.enPreparation || vue.publications.some((p) => p.retouche?.statut === 'demandee'));
  useEffect(() => {
    if (!attend) return;
    const minuterie = setInterval(() => void charger(), SUIVI_MS);
    return () => clearInterval(minuterie);
  }, [attend, charger]);

  const agir = (action: () => Promise<unknown>) => {
    file.current = file.current.then(async () => {
      setErreur('');
      try {
        await action();
      } catch (e) {
        setErreur((e as Error).message);
      }
      await charger();
    });
  };

  if (!vue) return <p className="empty">{erreur || 'Chargement…'}</p>;

  const jours = [0, 1, 2, 3, 4].map((n) => decaler(vue.semaine, n));
  const jour =
    choisi && jours.includes(choisi)
      ? choisi
      : jours.includes(vue.aujourdhui)
        ? vue.aujourdhui
        : vue.semaine;
  const de = (j: string) => vue.publications.find((p) => p.jour === j);
  const publication = de(jour);
  const aPreparer = !!vue.plan && jours.some((j) => j >= vue.aujourdhui && !de(j));

  return (
    <div className="mkt">
      <div className="mkt-tete">
        <h2>{jourLong(jour)}</h2>
        <div className="mkt-actions">
          <button className="btn sm" onClick={() => setSemaine(decaler(vue.semaine, -7))}>
            Semaine précédente
          </button>
          <button className="btn sm" onClick={() => setSemaine(decaler(vue.semaine, 7))}>
            Semaine suivante
          </button>
          <button className="btn sm" onClick={() => setImporte('')}>
            Importer ma publication
          </button>
        </div>
      </div>

      <div className="mkt-semaine">
        {jours.map((j) => {
          const p = de(j);
          return (
            <button
              key={j}
              className={`mkt-jour ${j === jour ? 'actif' : ''}`}
              aria-pressed={j === jour}
              onClick={() => setChoisi(j)}
            >
              <span>{jourCourt(j)}</span>
              <strong>{p?.theme || (p ? 'Ma publication' : '—')}</strong>
              <span>{p ? ETATS[p.etat] : 'Vide'}</span>
            </button>
          );
        })}
      </div>

      {erreur && (
        <p className="mkt-erreur" role="alert">
          {erreur}
        </p>
      )}
      {vue.enPreparation && <p className="mkt-info">Claude prépare les publications…</p>}
      {!vue.plan && (
        <div className="panel">
          <div className="panel-b">
            <p>Commencez par le plan de communication : les propositions en découlent.</p>
            <a className="btn primary" href={`#/${slug}/plan-com`}>
              Construire le plan
            </a>
          </div>
        </div>
      )}
      {aPreparer && !vue.enPreparation && (
        <button
          className="btn go mkt-preparer"
          onClick={() => agir(() => preparerMarketing(slug, { semaine: vue.semaine }))}
        >
          Préparer la semaine
        </button>
      )}

      {publication ? (
        <Editeur key={publication.id} slug={slug} publication={publication} agir={agir} />
      ) : (
        <p className="empty">Aucune proposition ce jour-là.</p>
      )}

      {importe !== null && (
        <Fenetre
          titre="Importer ma publication"
          sousTitre={jourLong(jour)}
          onFermer={() => setImporte(null)}
          pied={
            <button
              className="btn primary"
              disabled={!importe.trim() || publication?.etat === 'publiee'}
              onClick={() => {
                const corps = { texte: importe, ...(publication ? { remplacer: true } : {}) };
                setImporte(null);
                agir(() => importerPublication(slug, jour, corps));
              }}
            >
              {publication ? 'Remplacer la publication du jour' : 'Importer'}
            </button>
          }
        >
          {publication?.etat === 'publiee' && <p>Ce jour a déjà une publication publiée.</p>}
          <label className="mkt-champ">
            Ma publication
            <textarea
              rows={12}
              maxLength={3000}
              value={importe}
              onChange={(e) => setImporte(e.target.value)}
            />
          </label>
        </Fenetre>
      )}
    </div>
  );
}

function Editeur({
  slug,
  publication: p,
  agir,
}: {
  slug: string;
  publication: PublicationMarketing;
  agir: (action: () => Promise<unknown>) => void;
}) {
  const [saisie, setSaisie] = useState({ origine: p.texte, texte: p.texte });
  // Le texte du serveur a changé (retouche appliquée, import) : la saisie repart de lui, sauf si le
  // pilote a continué à taper depuis.
  if (saisie.origine !== p.texte) {
    const intacte = saisie.texte === saisie.origine || saisie.texte.trim() === p.texte;
    setSaisie({ origine: p.texte, texte: intacte ? p.texte : saisie.texte });
  }
  const texte = saisie.texte;
  const publiee = p.etat === 'publiee';
  const retouche = p.retouche;

  const enregistrer = () => {
    if (!texte.trim() || texte === p.texte) return;
    agir(() => modifierPublication(slug, p.id, { texte }));
  };
  const copier = () => {
    const copie = navigator.clipboard.writeText(texte);
    window.open(LINKEDIN, '_blank', 'noopener');
    agir(() =>
      copie.catch(() => {
        throw new Error('Copie impossible : sélectionnez le texte et copiez-le.');
      }),
    );
  };

  return (
    <div className="panel">
      <div className="panel-b">
        <label className="mkt-champ">
          Texte de la publication
          <textarea
            rows={12}
            maxLength={3000}
            value={texte}
            onChange={(e) => setSaisie({ origine: saisie.origine, texte: e.target.value })}
            onBlur={enregistrer}
          />
        </label>
        <div className="mkt-actions">
          {!publiee && (
            <>
              {(
                [
                  ['raccourcir', 'Raccourcir'],
                  ['direct', 'Plus direct'],
                  ['autre', 'Autre proposition'],
                ] as const
              ).map(([genre, libelle]) => (
                <button
                  key={genre}
                  className="btn sm"
                  disabled={retouche?.statut === 'demandee'}
                  onClick={() => agir(() => demanderRetouche(slug, p.id, genre))}
                >
                  {libelle}
                </button>
              ))}
            </>
          )}
          <button className="btn primary" onClick={copier}>
            Copier et ouvrir LinkedIn
          </button>
          <button
            className="btn sm"
            onClick={() => agir(() => modifierPublication(slug, p.id, { publiee: !publiee }))}
          >
            {publiee ? 'Annuler « publiée »' : 'Marquer publiée'}
          </button>
        </div>

        {retouche?.statut === 'demandee' && (
          <p className="mkt-info">Claude retravaille le texte…</p>
        )}
        {retouche?.statut === 'echec' && <p className="mkt-erreur">{retouche.erreur}</p>}
        {retouche?.statut === 'prete' && !publiee && (
          <div className="mkt-propose">
            <h3>Proposition de Claude</h3>
            {retouche.base !== p.texte && (
              <p className="mkt-erreur">Votre texte a changé depuis la demande.</p>
            )}
            <p className="mkt-texte">{retouche.propose}</p>
            <div className="mkt-actions">
              <button className="btn go" onClick={() => agir(() => appliquerRetouche(slug, p.id))}>
                Utiliser
              </button>
              <button className="btn sm" onClick={() => agir(() => ecarterRetouche(slug, p.id))}>
                Garder le mien
              </button>
            </div>
          </div>
        )}

        {p.aVerifier.length > 0 && (
          <div className="mkt-verifier">
            <h3>À vérifier avant de publier</h3>
            <ul>
              {p.aVerifier.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </div>
        )}
        {p.sources.length > 0 && <p className="mkt-info">Sources : {p.sources.join(' · ')}</p>}
      </div>
    </div>
  );
}
