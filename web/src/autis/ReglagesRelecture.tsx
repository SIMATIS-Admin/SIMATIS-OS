import { useEffect, useState } from 'react';
import { api, json } from './types.js';
type Fournisseur = 'openai' | 'anthropic';
type Reglages = {
  revision: number;
  fournisseur: Fournisseur;
  actif: boolean;
  automatique?: boolean;
  disponibles: Record<Fournisseur, boolean>;
};
const NOMS = { openai: 'OpenAI', anthropic: 'Anthropic' } as const;
export function ReglagesRelecture() {
  const [etat, setEtat] = useState<Reglages | null>(null);
  const [choix, setChoix] = useState<Fournisseur>('openai');
  const [cle, setCle] = useState('');
  const [message, setMessage] = useState('');
  const [occupe, setOccupe] = useState(false);
  useEffect(() => {
    let actif = true;
    void api<Reglages>('/relecture').then(
      (r) => {
        if (actif) {
          setEtat(r);
          setChoix(r.fournisseur);
        }
      },
      () => {
        if (actif)
          setMessage('Les réglages ne sont pas accessibles. Vérifiez la connexion au Mac mini.');
      },
    );
    return () => {
      actif = false;
    };
  }, []);
  const basculer = async (automatique: boolean) => {
    if (!etat) return;
    setOccupe(true);
    setMessage('');
    try {
      const r = await api<Reglages>('/relecture', {
        ...json({ revision: etat.revision, fournisseur: etat.fournisseur, automatique }),
        method: 'PUT',
      });
      setEtat(r);
      setMessage(
        `Titre et synthèse automatiques ${automatique ? 'activés' : 'désactivés'}, sur tous vos appareils.`,
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Le réglage n’a pas pu être enregistré.');
    } finally {
      setOccupe(false);
    }
  };
  const enregistrer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!etat) return;
    if (!etat.disponibles[choix] && cle.trim().length < 20) {
      setMessage('Ajoutez la clé API de ce fournisseur.');
      return;
    }
    setOccupe(true);
    setMessage('');
    try {
      const r = await api<Reglages>('/relecture', {
        ...json({
          revision: etat.revision,
          fournisseur: choix,
          ...(cle.trim() ? { cle: cle.trim() } : {}),
        }),
        method: 'PUT',
      });
      setEtat(r);
      setCle('');
      setMessage('Choix enregistré pour les prochaines relectures, sur tous vos appareils.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Le choix n’a pas pu être enregistré.');
    } finally {
      setOccupe(false);
    }
  };
  return (
    <section className="autis-reglages">
      <h2>Relecture par l’IA</h2>
      <p>
        Votre texte est corrigé avec son titre et votre vocabulaire privé. Choisissez le service
        utilisé pour les prochaines relectures.
      </p>
      {!etat && !message && <p role="status">Chargement des réglages…</p>}
      {etat?.actif && (
        <label className="autis-choix-ia autis-automatique">
          <input
            type="checkbox"
            checked={!!etat.automatique}
            disabled={occupe}
            onChange={(e) => void basculer(e.target.checked)}
          />
          <span>
            Titre et synthèse automatiques
            <small>
              Dès qu’une prise est relue, votre texte part vers {NOMS[etat.fournisseur]} pour
              recevoir un nom, et une synthèse au-delà de deux minutes environ. Un nom que vous avez
              choisi n’est jamais remplacé.
            </small>
          </span>
        </label>
      )}
      {etat && (
        <form onSubmit={(e) => void enregistrer(e)}>
          <fieldset disabled={occupe}>
            <legend>Service de relecture</legend>
            {(['openai', 'anthropic'] as const).map((f) => (
              <label className="autis-choix-ia" key={f}>
                <input
                  type="radio"
                  name="fournisseur"
                  value={f}
                  checked={choix === f}
                  onChange={() => {
                    setChoix(f);
                    setCle('');
                    setMessage('');
                  }}
                />
                <span>
                  {NOMS[f]}
                  <small>{etat.disponibles[f] ? 'Clé configurée' : 'Clé API à ajouter'}</small>
                </span>
              </label>
            ))}
          </fieldset>
          {!etat.disponibles[choix] ? (
            <label className="autis-cle">
              Clé API {NOMS[choix]}
              <input
                type="password"
                aria-label={`Clé API ${NOMS[choix]}`}
                autoComplete="off"
                spellCheck={false}
                value={cle}
                onChange={(e) => setCle(e.target.value)}
                disabled={occupe}
              />
              <small>Enregistrée sur le Mac mini, jamais affichée à nouveau.</small>
            </label>
          ) : (
            <details>
              <summary>Remplacer la clé API</summary>
              <label className="autis-cle">
                Nouvelle clé API
                <input
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={cle}
                  onChange={(e) => setCle(e.target.value)}
                  disabled={occupe}
                />
              </label>
            </details>
          )}
          <button className="autis-envoyer" type="submit" disabled={occupe}>
            {occupe ? 'Enregistrement…' : 'Enregistrer mon choix'}
          </button>
          {!etat.actif && <p>La relecture automatique attend son activation sur le serveur.</p>}
        </form>
      )}
      {message && <p role="status">{message}</p>}
      <p className="autis-discret">
        Les textes, titres et termes du glossaire sont transmis au service choisi. L’audio est
        traité localement. Un service indisponible ne déclenche aucun envoi à l’autre.
      </p>
    </section>
  );
}
