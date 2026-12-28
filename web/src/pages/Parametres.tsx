import { useEffect, useState } from 'react';
import {
  changerPhase,
  convertirProspect,
  fetchInstanceFiche,
  reinitialiserDemo,
  renameInstance,
  type InstanceFiche,
} from '../api.js';
import { Icon } from '../icons.js';
import { libelleType, type InstanceSummary } from '../nav.js';
import { Journal } from './Journal.js';
import { Connexions } from './parametres/Connexions.js';
import { Partenaires } from './parametres/Partenaires.js';
import { DevisParametres } from './parametres/DevisParametres.js';
import { ProspectionReglages } from './parametres/ProspectionReglages.js';
import { RoutinesParametres } from './parametres/Routines.js';
import { Tip } from './widgets.js';

const TYPE_BADGE: Record<InstanceSummary['type'], string> = {
  propre: 'green',
  mandat: 'blue',
  prospect: 'amber',
};

type Props = { slug: string; onRenamed: () => void };

function Phase({
  slug,
  phase,
  onChange,
}: {
  slug: string;
  phase: 'closing' | 'en_cours';
  onChange: (phase: 'closing' | 'en_cours') => void;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const choisir = (p: 'closing' | 'en_cours') =>
    changerPhase(slug, p).then(
      () => {
        setMessage(null);
        onChange(p);
      },
      (e: unknown) => setMessage(e instanceof Error ? e.message : String(e)),
    );
  return (
    <div className="panel">
      <div className="panel-h">
        <h2>Phase</h2>
      </div>
      <div className="panel-b stack">
        <p style={{ margin: 0 }}>
          En Closing : prospect qualifié, données réelles. Passer en cours à la signature n'efface
          rien.
        </p>
        <div className="seg">
          {(
            [
              ['closing', 'Closing'],
              ['en_cours', 'En cours'],
            ] as const
          ).map(([p, label]) => (
            <button
              key={p}
              className={phase === p ? 'on' : ''}
              disabled={phase === p}
              onClick={() => void choisir(p)}
            >
              {label}
            </button>
          ))}
        </div>
        {message && <p className="small muted">{message}</p>}
      </div>
    </div>
  );
}

// Two clicks for anything that deletes data: no browser dialog.
function Demonstration({ slug, onChange }: { slug: string; onChange: () => void }) {
  const [armed, setArmed] = useState<'reset' | 'convert' | null>(null);
  const [crm, setCrm] = useState<'hubspot' | 'aucun'>('hubspot');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const run = (action: () => Promise<unknown>, done: string, then?: () => void) => {
    setBusy(true);
    setMessage(null);
    action()
      .then(
        () => {
          setMessage(done);
          onChange();
          then?.();
        },
        (e: unknown) => setMessage(e instanceof Error ? e.message : String(e)),
      )
      .finally(() => {
        setBusy(false);
        setArmed(null);
      });
  };
  return (
    <div className="panel">
      <div className="panel-h">
        <h2>Démonstration</h2>
      </div>
      <div className="panel-b stack">
        <p style={{ margin: 0 }}>
          Espace aux données fictives. Réinitialiser remet le jeu de démonstration de départ.
        </p>
        <div>
          <button
            className="btn"
            disabled={busy}
            onClick={() =>
              armed === 'reset'
                ? run(() => reinitialiserDemo(slug), 'Démonstration réinitialisée.')
                : setArmed('reset')
            }
          >
            {armed === 'reset' ? 'Confirmer la réinitialisation' : 'Réinitialiser la démo'}
          </button>
        </div>
        <hr />
        <p style={{ margin: 0 }}>
          Le prospect a signé ? Transformer en mandat supprime les données fictives ; il restera à
          brancher ses outils dans Connexions.
        </p>
        <label className="field">
          <span>CRM du client</span>
          <select
            className="input"
            value={crm}
            onChange={(e) => setCrm(e.target.value as 'hubspot' | 'aucun')}
          >
            <option value="hubspot">HubSpot</option>
            <option value="aucun">Pas de CRM : l'OS tient le pipeline</option>
          </select>
        </label>
        <div>
          <button
            className="btn primary"
            disabled={busy}
            onClick={() =>
              armed === 'convert'
                ? run(
                    () => convertirProspect(slug, crm === 'hubspot' ? 'hubspot' : null),
                    'Mandat créé : branchez ses outils dans Connexions.',
                    () => location.reload(),
                  )
                : setArmed('convert')
            }
          >
            {armed === 'convert'
              ? 'Confirmer : supprimer les données fictives'
              : 'Transformer en mandat'}
          </button>
        </div>
        {message && <p className="small muted">{message}</p>}
      </div>
    </div>
  );
}

export function Parametres({ slug, onRenamed }: Props) {
  const [fiche, setFiche] = useState<InstanceFiche | null>(null);
  const [nom, setNom] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [tab, setTab] = useState<
    'instance' | 'connexions' | 'partenaires' | 'routines' | 'prospection' | 'devis' | 'journal'
  >(
    location.hash.includes('google=')
      ? 'connexions'
      : location.hash.endsWith('/onglet/routines')
        ? 'routines'
        : 'instance',
  );

  useEffect(() => {
    fetchInstanceFiche(slug).then(
      (f) => {
        setFiche(f);
        setNom(f.nom);
      },
      (e: unknown) => setMessage(String(e)),
    );
  }, [slug]);

  if (!fiche)
    return (
      <div className="empty" role="status" aria-live="polite">
        {message ?? 'Chargement des paramètres…'}
      </div>
    );

  const save = () =>
    renameInstance(slug, nom).then(
      () => {
        setMessage('Nom enregistré.');
        onRenamed();
      },
      (e: unknown) => setMessage(e instanceof Error ? e.message : String(e)),
    );

  return (
    <>
      <div className="seg" style={{ marginBottom: 14 }}>
        <button className={tab === 'instance' ? 'on' : ''} onClick={() => setTab('instance')}>
          {fiche.type === 'propre' ? 'Activité' : 'Mandat'}
        </button>
        <button className={tab === 'connexions' ? 'on' : ''} onClick={() => setTab('connexions')}>
          Connexions
        </button>
        <button className={tab === 'partenaires' ? 'on' : ''} onClick={() => setTab('partenaires')}>
          Partenaires
        </button>
        <button className={tab === 'routines' ? 'on' : ''} onClick={() => setTab('routines')}>
          Automatismes
        </button>
        <button className={tab === 'prospection' ? 'on' : ''} onClick={() => setTab('prospection')}>
          Prospection
        </button>
        {fiche.type === 'propre' && fiche.modules.includes('devis') && (
          <button className={tab === 'devis' ? 'on' : ''} onClick={() => setTab('devis')}>
            Devis
          </button>
        )}
        <button className={tab === 'journal' ? 'on' : ''} onClick={() => setTab('journal')}>
          Journal d'audit
        </button>
      </div>
      <div className="alert blue" style={{ marginBottom: 18 }}>
        <Icon name="lock" />
        <div>
          Réglages de <b>{fiche.nom}</b> uniquement. Chaque instance a ses propres connexions ; les
          accès eux-mêmes ne sont jamais affichés.
        </div>
      </div>
      {tab === 'connexions' ? (
        <Connexions slug={slug} />
      ) : tab === 'partenaires' ? (
        <Partenaires slug={slug} />
      ) : tab === 'routines' ? (
        <RoutinesParametres slug={slug} onConnexions={() => setTab('connexions')} />
      ) : tab === 'prospection' ? (
        <ProspectionReglages slug={slug} />
      ) : tab === 'devis' ? (
        <DevisParametres slug={slug} />
      ) : tab === 'journal' ? (
        <Journal slug={slug} />
      ) : (
        <div className="grid g2">
          <div className="panel">
            <div className="panel-h">
              <h2>{fiche.nom}</h2>
              <span className={`badge ${TYPE_BADGE[fiche.type]}`}>{libelleType(fiche)}</span>
            </div>
            <div className="panel-b">
              {fiche.type !== 'propre' && (
                <label className="field">
                  <span>Nom affiché</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input className="input" value={nom} onChange={(e) => setNom(e.target.value)} />
                    <button
                      className="btn primary"
                      disabled={!nom.trim() || nom === fiche.nom}
                      onClick={() => void save()}
                    >
                      Enregistrer
                    </button>
                  </div>
                </label>
              )}
              {message && <p className="small muted">{message}</p>}
              <table className="tbl small">
                <tbody>
                  <tr>
                    <td className="muted">Type</td>
                    <td>{libelleType(fiche)}</td>
                  </tr>
                  <tr>
                    <td className="muted">Données</td>
                    <td>
                      {fiche.type === 'prospect'
                        ? 'Fictives, propres à cet espace'
                        : 'Copie de travail des outils du client'}
                    </td>
                  </tr>
                  <tr>
                    <td className="muted">
                      Écritures réelles{' '}
                      <Tip text="Double verrou : il faut l'activer sur le serveur (REAL_WRITES) et pour cette instance. Sinon, toute écriture vers un outil tiers est simulée." />
                    </td>
                    <td>{fiche.ecrituresReelles ? 'Activées' : 'Désactivées (simulation)'}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
          {fiche.type === 'mandat' && (
            <Phase
              slug={slug}
              phase={fiche.phase ?? 'en_cours'}
              onChange={(phase) => {
                setFiche({ ...fiche, phase });
                onRenamed();
              }}
            />
          )}
          {fiche.type === 'mandat' && (
            <div className="panel">
              <div className="panel-h">
                <h2>Fin de mandat</h2>
              </div>
              <div className="panel-b">
                <p style={{ margin: 0 }}>
                  À la fin du mandat, l'instance est archivée puis sa copie de travail purgée. Rien
                  à exporter : le client a déjà tout dans ses outils.
                </p>
              </div>
            </div>
          )}
          {fiche.type === 'prospect' && <Demonstration slug={slug} onChange={onRenamed} />}
        </div>
      )}
    </>
  );
}
