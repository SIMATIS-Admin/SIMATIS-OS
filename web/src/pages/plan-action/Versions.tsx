import { useEffect, useState } from 'react';
import {
  fetchVersionsPlan,
  figerVersionPlan,
  type NaturePlan,
  type StatutPlan,
  type VersionPlan,
} from '../../api.js';

const jour = (iso: string) => new Date(iso).toLocaleDateString('fr-FR');
const messageErreur = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Les versions figées du plan : la dernière est la référence, celle à laquelle le suivi se compare.
// Un plan formel validé ou actif peut en figer une de plus (par exemple après une revue).
export function Versions({
  slug,
  id,
  nature,
  statut,
  onErreur,
}: {
  slug: string;
  id: string;
  nature: NaturePlan;
  statut: StatutPlan;
  onErreur: (message: string) => void;
}) {
  const [versions, setVersions] = useState<VersionPlan[]>([]);
  const [libelle, setLibelle] = useState('');
  const [rafraichir, setRafraichir] = useState(0);

  useEffect(() => {
    fetchVersionsPlan(slug, id)
      .then(setVersions)
      .catch((e: unknown) => onErreur(messageErreur(e)));
  }, [slug, id, statut, rafraichir]);

  const peutFiger = nature === 'formel' && (statut === 'valide' || statut === 'actif');
  if (versions.length === 0 && !peutFiger) return null;

  const figer = async () => {
    try {
      await figerVersionPlan(slug, id, libelle.trim() || undefined);
      setLibelle('');
      setRafraichir((n) => n + 1);
    } catch (e) {
      onErreur(messageErreur(e));
    }
  };

  return (
    <section className="panel plan-bloc plan-versions">
      <h3>Versions</h3>
      {versions.length === 0 ? (
        <p className="small muted">Aucune version figée pour l’instant.</p>
      ) : (
        <ul>
          {[...versions].reverse().map((v) => (
            <li key={v.numero}>
              <b>v{v.numero}</b>
              {v.libelle ? ` · ${v.libelle}` : ''}
              <span className="small muted"> · figée le {jour(v.createdAt)}</span>
              {v.reference && <span className="plan-reference">Référence</span>}
            </li>
          ))}
        </ul>
      )}
      {peutFiger && (
        <div className="plan-versions-ajout">
          <input
            className="input"
            aria-label="Libellé de la version"
            placeholder="Libellé (facultatif), par exemple « Après la revue de mars »"
            value={libelle}
            onChange={(e) => setLibelle(e.target.value)}
          />
          <button className="btn" type="button" onClick={() => void figer()}>
            Figer une nouvelle version
          </button>
        </div>
      )}
    </section>
  );
}
