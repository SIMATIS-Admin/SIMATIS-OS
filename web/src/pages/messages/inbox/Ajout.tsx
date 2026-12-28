import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from '../../../icons.js';
import { Claude } from './Rangement.js';
import type { Ajouter, ClientRepris } from './useAjout.js';

// Quelques mots suffisent : Claude en fait une entrée, ou elle entre telle quelle.
export function Ajout({
  slug,
  ajout,
  client: repris,
  arret,
  retour,
}: {
  slug: string;
  ajout: Ajouter;
  // Celui de la vue d'où l'on vient.
  client: ClientRepris | null;
  arret: string | null;
  retour: string;
}) {
  const { texte, occupe, question, erreur } = ajout;
  const [client, setClient] = useState(repris);
  const [vide, setVide] = useState(false);
  const [reponse, setReponse] = useState('');
  const champ = useRef<HTMLTextAreaElement>(null);
  const suite = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => champ.current?.focus(), []);
  useEffect(() => {
    if (question) suite.current?.focus();
  }, [question]);

  const ajouter = (faire: (c: ClientRepris | null) => void) => {
    if (occupe) return;
    if (texte.trim()) return faire(client);
    setVide(true);
    champ.current?.focus();
  };
  return (
    <section
      className="mails-lecture inbox-entree"
      aria-label="Ajouter une entrée"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented && !texte.trim()) location.hash = retour;
        if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.repeat) return;
        e.preventDefault();
        if (question) ajout.repondre(reponse);
        else ajouter(arret ? ajout.telQuel : ajout.avecClaude);
      }}
    >
      <div className="mails-outils">
        <a
          className="mails-bouton"
          href={retour}
          aria-label="Retour à la liste"
          title="Retour à la liste"
        >
          <Icon name="left" />
        </a>
      </div>
      <div className="mails-defile">
        <div className="inbox-page inbox-ajout">
          <h2>Ajouter une entrée</h2>
          <p className="inbox-aide">
            Écrivez ou collez un échange. Claude trouve le client, la date et ce qu’il y a à
            décider. Vous corrigez ensuite si besoin.
          </p>
          {client && (
            <p className="inbox-repris">
              <span className="inbox-puce">
                {client.couleur && (
                  <i
                    className="mails-pastille"
                    style={{ background: client.couleur }}
                    aria-hidden="true"
                  />
                )}
                {client.nom}
                <button
                  type="button"
                  aria-label={`Retirer ${client.nom}`}
                  title="Retirer"
                  onClick={() => setClient(null)}
                >
                  <Icon name="x" />
                </button>
              </span>
              <small>Repris de la vue ouverte</small>
            </p>
          )}
          <textarea
            ref={champ}
            className="inbox-texte"
            rows={6}
            maxLength={10_000}
            aria-label="Ce qu’il faut décider ou suivre"
            aria-invalid={vide}
            aria-describedby={vide ? `${id}-e` : undefined}
            placeholder="Par exemple : préparer un devis avant vendredi"
            readOnly={occupe || question !== null}
            value={texte}
            onChange={(e) => {
              ajout.ecrire(e.target.value);
              setVide(false);
            }}
          />
          {(vide || erreur) && (
            <p className="inbox-alerte" id={`${id}-e`} role="alert">
              {vide ? 'Écrivez au moins quelques mots.' : erreur}
            </p>
          )}
          {question && (
            <form
              className="inbox-question-c"
              onSubmit={(e) => {
                e.preventDefault();
                ajout.repondre(reponse);
              }}
            >
              <p>
                <Claude />
                <span role="status">{question}</span>
              </p>
              <input
                ref={suite}
                className="input"
                aria-label="Votre réponse à Claude"
                value={reponse}
                onChange={(e) => setReponse(e.target.value)}
              />
            </form>
          )}
          {arret && (
            <p className="inbox-aide" role="status">
              Claude est à l’arrêt : {arret}. L’entrée peut s’ajouter telle quelle.{' '}
              <a href={`#/${slug}/parametres/onglet/routines`}>Voir pourquoi</a>
            </p>
          )}
          <div className="inbox-ajout-a">
            {occupe ? (
              <>
                <span className="inbox-lit" role="status">
                  <Claude />
                  Claude lit votre entrée
                </span>
                {ajout.confiee && (
                  <button type="button" className="btn ghost" onClick={ajout.abandonner}>
                    Ne plus attendre
                  </button>
                )}
              </>
            ) : (
              <>
                {question ? (
                  <button
                    type="button"
                    className="btn primary"
                    disabled={!reponse.trim()}
                    onClick={() => {
                      ajout.repondre(reponse);
                      setReponse('');
                    }}
                  >
                    Répondre à Claude
                  </button>
                ) : (
                  !arret && (
                    <button
                      type="button"
                      className="btn primary"
                      onClick={() => ajouter(ajout.avecClaude)}
                    >
                      Ajouter avec Claude
                    </button>
                  )
                )}
                <button
                  type="button"
                  className={`btn${arret && !question ? ' primary' : ''}`}
                  onClick={() => ajouter(ajout.telQuel)}
                >
                  Ajouter tel quel
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
