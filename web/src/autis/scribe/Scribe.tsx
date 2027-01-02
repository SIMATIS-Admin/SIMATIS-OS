import { useEffect, useRef, useState } from 'react';
import { Icone } from '../Icone.js';
import { NiveauSonore } from '../NiveauSonore.js';
import { VeilleAutis } from '../veille.js';
import type { ConversationScribe, EtatScribe, MessageScribe } from './conversation.js';
import { serveurScribe, type EtatServeurScribe } from './serveur.js';

// Le serveur redémarre à chaque mise à jour : ne pas laisser l’écran bloqué sur un seul échec.
const NOUVEL_ESSAI_MS = 5000;
// Passé ce délai, on a pu passer à autre chose : le micro ne doit plus s’ouvrir de lui-même.
const DEMANDE_VALABLE_MS = 10_000;
const ETATS: Record<Exclude<EtatScribe, 'repos'>, string> = {
  voix: 'Je prépare ma voix…',
  ouverture: 'Ouverture du micro…',
  ecoute: 'Je vous écoute',
  transcription: 'Je note votre question…',
  reflexion: 'Je cherche dans vos fiches…',
  lecture: 'Je vous réponds',
};

export function Scribe({
  conversation: c,
  connecte,
  microPris,
  demande = null,
  demandeVue,
  noteExiste,
  garder,
  ouvrir,
  ouvrirReglages,
}: {
  conversation: ConversationScribe;
  connecte: boolean;
  /** Un enregistrement est en cours ou en pause : le micro lui appartient. */
  microPris: boolean;
  /** Moment où le raccourci du Mac a demandé à parler, tant que l’écran n’y a pas répondu. */
  demande?: number | null;
  demandeVue?: () => void;
  noteExiste: (id: string) => boolean;
  /** Crée une note ordinaire et rend son identifiant. */
  garder: (note: { titre: string; texte: string }) => Promise<string>;
  ouvrir: (id: string) => void;
  ouvrirReglages: () => void;
}) {
  const [serveur, setServeur] = useState<EtatServeurScribe | null>(null);
  const [injoignable, setInjoignable] = useState(false);
  const [question, setQuestion] = useState('');
  const bas = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!connecte) return;
    let actif = true;
    let attente: ReturnType<typeof setTimeout> | undefined;
    const demander = () =>
      void serveurScribe.etat().then(
        (e) => {
          if (!actif) return;
          setServeur(e);
          setInjoignable(false);
        },
        () => {
          if (!actif) return;
          setInjoignable(true);
          attente = setTimeout(demander, NOUVEL_ESSAI_MS);
        },
      );
    demander();
    return () => {
      actif = false;
      clearTimeout(attente);
    };
  }, [connecte]);
  // Changer de rubrique referme le micro et coupe la voix ; la conversation, elle, reste.
  useEffect(() => () => c.arreter(), [c]);
  const repos = c.etat === 'repos';
  useEffect(() => {
    if (repos) return;
    const veille = new VeilleAutis(() => {});
    void veille.activer();
    return () => void veille.relacher();
  }, [repos]);
  const dernier = c.messages.at(-1);
  useEffect(() => {
    // Absent des navigateurs simulés par les tests. L’accueil, lui, se lit depuis le haut.
    if (c.messages.length) bas.current?.scrollIntoView?.({ block: 'end' });
  }, [c.messages.length, dernier?.texte.length]);

  const manquantes = serveur
    ? [
        !serveur.disponibles.mistral && 'Mistral',
        !serveur.disponibles.anthropic && 'Claude',
      ].filter(Boolean)
    : [];
  const pret = connecte && !!serveur && !manquantes.length;
  const repondreDemande = useRef(() => {});
  repondreDemande.current = () => {
    if (pret && !microPris && demande && Date.now() - demande < DEMANDE_VALABLE_MS) c.geste();
    demandeVue?.();
  };
  const reponsePossible = microPris || (connecte && !!serveur);
  useEffect(() => {
    if (demande && reponsePossible) repondreDemande.current();
  }, [demande, reponsePossible]);
  const empechement =
    !connecte || injoignable
      ? 'Mac mini injoignable. Le scribe répondra au retour de la connexion.'
      : microPris
        ? 'Terminez l’enregistrement en cours pour parler au scribe. Vous pouvez lui écrire : il répondra sans voix.'
        : '';
  const demandee = c.messages.some((m) => m.role === 'vous');
  const gardee = c.gardee && noteExiste(c.gardee) ? c.gardee : null;
  return (
    <>
      <div className="autis-contenu">
        <section className="autis-scribe" aria-labelledby="autis-titre-scribe">
          <div className="autis-liste-titre">
            <h1 id="autis-titre-scribe">Le scribe</h1>
            <div className="autis-titre-actions">
              <button
                className="autis-nu autis-carre"
                aria-label="Voix coupée"
                aria-pressed={c.muet}
                title={c.muet ? 'Rétablir la voix' : 'Couper la voix'}
                onClick={() => c.basculerMuet()}
              >
                <Icone nom={c.muet ? 'muet' : 'son'} />
              </button>
              {!!c.messages.length && (
                <button className="autis-nu" onClick={() => c.nouvelle()}>
                  Nouvelle
                </button>
              )}
              {demandee &&
                (gardee ? (
                  <button onClick={() => ouvrir(gardee)}>
                    <Icone nom="note" />
                    Ouvrir la note
                  </button>
                ) : (
                  <button
                    disabled={!repos}
                    onClick={() => {
                      c.oublierNote();
                      void c.garder(garder);
                    }}
                  >
                    <Icone nom="note" />
                    Garder en note
                  </button>
                ))}
            </div>
          </div>
          {!!manquantes.length && (
            <div className="autis-erreur" role="alert">
              <p>
                Il manque la clé {manquantes.join(' et la clé ')}. Le scribe en a besoin pour vous
                entendre et vous répondre.
              </p>
              <button onClick={ouvrirReglages}>Ouvrir les réglages</button>
            </div>
          )}
          {serveur && !serveur.cerveau && (
            <p className="autis-discret">
              Le second cerveau n’est pas relié à ce serveur : le scribe répondra sans vos fiches.
            </p>
          )}
          {!c.messages.length ? (
            <div className="autis-accueil autis-scribe-accueil">
              <div className="autis-symbole">
                <img src="/autis/symbole.svg" width="52" height="52" alt="" />
              </div>
              <h2>Interrogez votre second cerveau</h2>
              <p>
                Touchez « Parler » et posez votre question. Le scribe cherche dans vos fiches, vous
                répond par écrit et à voix haute, puis vous écoute de nouveau.
              </p>
              <button disabled={!pret || microPris} onClick={() => void c.essayer()}>
                <Icone nom="son" />
                Faire un essai
              </button>
              <small>
                Votre voix et ses réponses passent par Mistral, votre question et les extraits de
                vos fiches par Anthropic. Aucun son n’est conservé.
              </small>
            </div>
          ) : (
            <ol className="autis-echanges" role="log" aria-busy={!repos && !!dernier?.incomplet}>
              {c.messages.map((m) => (
                <Message
                  key={m.id}
                  m={m}
                  enCours={!repos && m === dernier}
                  reecouter={pret && !microPris ? () => void c.reecouter(m.id) : undefined}
                />
              ))}
            </ol>
          )}
          <div ref={bas} />
        </section>
      </div>
      <div className="autis-dock autis-scribe-dock">
        {(c.avis || empechement) && (
          <p className={`autis-scribe-avis ${c.panne ? 'panne' : ''}`} role="status">
            {c.avis || empechement}
          </p>
        )}
        {repos ? (
          !microPris && (
            <button
              className="autis-principal autis-enregistrer"
              disabled={!pret}
              onClick={() => void c.parler()}
            >
              <Icone nom="micro" />
              Parler
            </button>
          )
        ) : (
          <div className={`autis-capture ${c.etat === 'ecoute' ? 'ecoute' : ''}`}>
            <div className="autis-capture-etat">
              <span className="autis-capture-titre" role="status">
                {ETATS[c.etat as Exclude<EtatScribe, 'repos'>]}
              </span>
              {c.etat === 'ecoute' && <NiveauSonore lire={c.niveau} />}
            </div>
            <div className="autis-capture-gestes">
              <button onClick={() => c.arreter()}>Arrêter</button>
              {c.etat === 'ecoute' && (
                <button className="autis-dicter" onClick={() => c.envoyer()}>
                  Envoyer
                </button>
              )}
              {c.etat === 'lecture' && c.mainsLibres && (
                <button className="autis-dicter" onClick={() => c.interrompre()}>
                  <Icone nom="micro" />
                  Interrompre
                </button>
              )}
            </div>
          </div>
        )}
        {/* Mains libres, l’écran reste à la conversation. */}
        {!c.mainsLibres && (
          <form
            className="autis-scribe-ecrire"
            onSubmit={(e) => {
              e.preventDefault();
              if (!question.trim()) return;
              setQuestion('');
              void c.ecrire(question, microPris);
            }}
          >
            <input
              className="autis-champ"
              aria-label="Écrire au scribe"
              placeholder="Ou écrivez votre question"
              enterKeyHint="send"
              maxLength={4000}
              value={question}
              disabled={!pret}
              onChange={(e) => setQuestion(e.target.value)}
            />
            <button disabled={!pret || !question.trim()}>Envoyer</button>
          </form>
        )}
      </div>
    </>
  );
}

function Message({
  m,
  enCours,
  reecouter,
}: {
  m: MessageScribe;
  enCours: boolean;
  reecouter?: () => void;
}) {
  if (m.role === 'vous')
    return (
      <li className="autis-question">
        <span className="sr-only">Vous : </span>
        {m.texte}
      </li>
    );
  return (
    <li className="autis-reponse">
      <span className="sr-only">Le scribe : </span>
      <p>{m.texte}</p>
      {m.incomplet && !enCours && <p className="autis-incomplet">Réponse interrompue.</p>}
      <div className="autis-reponse-suite">
        {!enCours && reecouter && (
          <button className="autis-nu" onClick={reecouter}>
            <Icone nom="son" />
            Réécouter
          </button>
        )}
        {!!m.sources?.length && (
          <details>
            <summary>
              {m.sources.length > 1 ? `${m.sources.length} fiches consultées` : 'Fiche consultée'}
            </summary>
            <ul>
              {m.sources.map((s) => (
                <li key={s.chemin} title={s.chemin}>
                  {s.titre}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </li>
  );
}
