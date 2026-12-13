import { useState } from 'react';
import {
  fermerPartie,
  ouvrirPartie,
  type CibleOuverture,
  type OuverturePartageVue,
  type PartagePlan,
} from '../../api.js';

const messageErreur = (e: unknown) => (e instanceof Error ? e.message : String(e));
const NIVEAU = { apercu: 'aperçu', detail: 'détail' } as const;

// « Sa partie » d'un membre = les actions dont il est responsable ; Marc peut lui en ouvrir d'autres,
// en aperçu (titre, dates, statut) ou en détail. Le client ne reçoit que ce qui est ouvert.
export function PartiesOuvertes({
  slug,
  id,
  ouvertures,
  membres,
  chantiers,
  actions,
  onChange,
  onErreur,
}: {
  slug: string;
  id: string;
  ouvertures: OuverturePartageVue[];
  membres: { id: string; libelle: string }[];
  chantiers: { id: string; numero: number; titre: string }[];
  actions: { id: string; ref: string; titre: string }[];
  onChange: (etat: PartagePlan) => void;
  onErreur: (message: string) => void;
}) {
  const [membre, setMembre] = useState('');
  const [partie, setPartie] = useState('');
  const [niveau, setNiveau] = useState<'apercu' | 'detail'>('detail');
  const [occupe, setOccupe] = useState(false);

  const sansCible = partie === 'indicateurs' || partie === 'avancement';
  const agir = async (travail: () => Promise<PartagePlan>) => {
    setOccupe(true);
    try {
      onChange(await travail());
    } catch (e) {
      onErreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };
  const ouvrir = () => {
    const [cible, cibleId] = partie.split(':') as [CibleOuverture, string | undefined];
    void agir(() =>
      ouvrirPartie(
        slug,
        id,
        sansCible
          ? { acteurId: membre, cible }
          : { acteurId: membre, cible, ...(cibleId ? { cibleId } : {}), niveau },
      ),
    );
    setPartie('');
  };

  const parPersonne = membres
    .map((m) => ({ m, lignes: ouvertures.filter((o) => o.acteurId === m.id) }))
    .filter(({ lignes }) => lignes.length > 0);

  return (
    <div className="panel plan-bloc">
      <h4>Parties en plus pour un membre</h4>
      <p className="small muted">
        Par défaut, un membre ne voit que sa partie : les actions dont il est responsable. Vous
        pouvez lui ouvrir un chantier, une action, les indicateurs ou l’avancement global, en aperçu
        (titre, dates, statut) ou en détail. Il les lit sans pouvoir les modifier.
      </p>
      {parPersonne.length === 0 ? (
        <p className="small muted">Rien d’ouvert en plus pour le moment.</p>
      ) : (
        parPersonne.map(({ m, lignes }) => (
          <div key={m.id} role="group" aria-label={m.libelle} className="plan-partage-ouvertures">
            <b>{m.libelle}</b>
            <ul>
              {lignes.map((o) => (
                <li key={o.id}>
                  {o.libelle}
                  {o.cible === 'chantier' || o.cible === 'action'
                    ? ` · ${NIVEAU[o.niveau]}`
                    : ''}{' '}
                  <button
                    type="button"
                    className="btn"
                    disabled={occupe}
                    onClick={() => void agir(() => fermerPartie(slug, id, o.id))}
                  >
                    Fermer
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
      <div className="plan-partage-ouvrir">
        <label className="small">
          Membre
          <select value={membre} onChange={(e) => setMembre(e.target.value)}>
            <option value="">Choisir…</option>
            {membres.map((m) => (
              <option key={m.id} value={m.id}>
                {m.libelle}
              </option>
            ))}
          </select>
        </label>
        <label className="small">
          Partie à ouvrir
          <select value={partie} onChange={(e) => setPartie(e.target.value)}>
            <option value="">Choisir…</option>
            <optgroup label="Un chantier">
              {chantiers.map((c) => (
                <option key={c.id} value={`chantier:${c.id}`}>
                  Chantier {c.numero} : {c.titre}
                </option>
              ))}
            </optgroup>
            <optgroup label="Une action">
              {actions.map((a) => (
                <option key={a.id} value={`action:${a.id}`}>
                  {a.ref} {a.titre}
                </option>
              ))}
            </optgroup>
            <optgroup label="Le reste">
              <option value="indicateurs">Les indicateurs</option>
              <option value="avancement">L’avancement global</option>
            </optgroup>
          </select>
        </label>
        <label className="small">
          Niveau
          <select
            value={niveau}
            disabled={sansCible}
            onChange={(e) => setNiveau(e.target.value as 'apercu' | 'detail')}
          >
            <option value="apercu">Aperçu</option>
            <option value="detail">Détail</option>
          </select>
        </label>
        <button
          type="button"
          className="btn"
          disabled={!membre || !partie || occupe}
          onClick={ouvrir}
        >
          Ouvrir
        </button>
      </div>
    </div>
  );
}
