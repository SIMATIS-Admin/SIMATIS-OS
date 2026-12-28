import { useCallback, useEffect, useState } from 'react';
import { fetchProspection, reglerObjectifProspection } from '../../api.js';
import { Signatures } from '../messages/Signatures.js';

const messageErreur = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function ProspectionReglages({ slug }: { slug: string }) {
  const [objectif, setObjectif] = useState<string | null>(null);
  const [message, setMessage] = useState<{ texte: string; erreur: boolean } | null>(null);

  const charger = useCallback(async () => {
    setObjectif(String((await fetchProspection(slug)).stats.objectif));
  }, [slug]);

  useEffect(() => {
    charger().catch((e: unknown) => setMessage({ texte: messageErreur(e), erreur: true }));
  }, [charger]);

  const enregistrer = async () => {
    try {
      await reglerObjectifProspection(slug, Number(objectif));
      await charger();
      setMessage({ texte: 'Objectif enregistré.', erreur: false });
    } catch (e) {
      setMessage({ texte: messageErreur(e), erreur: true });
    }
  };

  if (objectif === null)
    return (
      <div className="empty" role="status" aria-live="polite">
        {message?.texte ?? 'Chargement des réglages de prospection…'}
      </div>
    );

  return (
    <div className="grid">
      <div className="panel">
        <div className="panel-h">
          <h2>Signatures</h2>
        </div>
        <div className="panel-b">
          <Signatures slug={slug} />
          <p className="small muted">
            Les mêmes signatures servent à vos mails et à vos campagnes. Chaque campagne propose
            celle des nouveaux mails, et vous pouvez en choisir une autre.
          </p>
        </div>
      </div>
      <div className="panel">
        <div className="panel-h">
          <h2>Objectif quotidien</h2>
        </div>
        <div className="panel-b">
          <label className="field">
            <span>Mails de prospection par jour (0 à 500)</span>
            <input
              className="input"
              type="number"
              min={0}
              max={500}
              aria-label="Objectif quotidien"
              style={{ width: 120 }}
              value={objectif}
              onChange={(e) => setObjectif(e.target.value)}
            />
          </label>
          <button className="btn primary" onClick={() => void enregistrer()}>
            Enregistrer l'objectif
          </button>
          {message && (
            <p
              className="small"
              role="status"
              style={{ color: message.erreur ? 'var(--red)' : undefined }}
            >
              {message.texte}
            </p>
          )}
          <p className="small muted">
            L'objectif alimente le compteur de l'écran Prospection et du Brief du jour. À 0, le
            compteur s'affiche sans jauge.
          </p>
        </div>
      </div>
    </div>
  );
}
