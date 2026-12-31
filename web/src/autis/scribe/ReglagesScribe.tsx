import { useEffect, useState } from 'react';
import { Icone } from '../Icone.js';
import type { ConversationScribe } from './conversation.js';
import { serveurScribe, type EtatServeurScribe } from './serveur.js';

export function ReglagesScribe({
  conversation: c,
  microPris = false,
}: {
  conversation: ConversationScribe;
  /** Un enregistrement est en cours : une voix essayée maintenant y entrerait. */
  microPris?: boolean;
}) {
  const [etat, setEtat] = useState<EtatServeurScribe | null>(null);
  const [mistral, setMistral] = useState('');
  const [anthropic, setAnthropic] = useState('');
  const [message, setMessage] = useState('');
  const [occupe, setOccupe] = useState(false);
  useEffect(() => {
    let actif = true;
    void serveurScribe.etat().then(
      (e) => {
        if (actif) setEtat(e);
      },
      () => {
        if (actif)
          setMessage('Les réglages du scribe ne sont pas accessibles. Vérifiez la connexion.');
      },
    );
    return () => {
      actif = false;
      c.arreter();
    };
  }, [c]);
  const enregistrer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!etat) return;
    const cles = {
      ...(mistral.trim() ? { mistral: mistral.trim() } : {}),
      ...(anthropic.trim() ? { anthropic: anthropic.trim() } : {}),
    };
    if (!Object.keys(cles).length) {
      setMessage('Collez d’abord une clé.');
      return;
    }
    setOccupe(true);
    setMessage('');
    try {
      setEtat({ ...etat, ...(await serveurScribe.sauverCles(etat.revision, cles)) });
      setMistral('');
      setAnthropic('');
      setMessage('Clés enregistrées sur le serveur.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Les clés n’ont pas pu être enregistrées.');
    } finally {
      setOccupe(false);
    }
  };
  const champ = (
    nom: string,
    usage: string,
    presente: boolean,
    valeur: string,
    changer: (v: string) => void,
  ) => (
    <label className="autis-cle">
      <span>
        Clé {nom} ({usage})
      </span>
      <input
        type="password"
        autoComplete="off"
        value={valeur}
        onChange={(e) => changer(e.target.value)}
      />
      <small>
        {presente
          ? 'Une clé est enregistrée. Laissez vide pour la garder.'
          : 'Aucune clé enregistrée.'}
      </small>
    </label>
  );
  return (
    <section className="autis-reglages" aria-labelledby="autis-reglages-scribe">
      <h2 id="autis-reglages-scribe">Le scribe</h2>
      {etat && (
        <>
          <div className="autis-voix">
            <label className="autis-etiquette">
              Voix du scribe
              <select
                value={c.voix}
                onChange={(e) => void c.choisirVoix(e.target.value)}
                disabled={!etat.disponibles.mistral || microPris}
              >
                {etat.voix.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.nom}
                  </option>
                ))}
              </select>
            </label>
            <button
              disabled={!etat.disponibles.mistral || microPris}
              onClick={() => void c.choisirVoix(c.voix)}
            >
              <Icone nom="son" />
              Écouter
            </button>
          </div>
          {c.panne && <p role="status">{c.avis}</p>}
          <p className="autis-discret">La voix choisie vaut pour cet appareil.</p>
          <form onSubmit={(e) => void enregistrer(e)}>
            {champ('Mistral', 'écoute et voix', etat.disponibles.mistral, mistral, setMistral)}
            {champ('Claude', 'réponses', etat.disponibles.anthropic, anthropic, setAnthropic)}
            <button type="submit" disabled={occupe}>
              Enregistrer les clés
            </button>
          </form>
        </>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
