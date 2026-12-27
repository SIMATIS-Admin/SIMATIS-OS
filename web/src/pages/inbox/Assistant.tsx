import { useCallback, useEffect, useRef, useState } from 'react';
import {
  annulerAssistant,
  appliquerAssistant,
  demanderAssistant,
  ecarterAssistant,
  fetchAssistant,
  viderAssistant,
  type ConversationAssistant,
  type MessageAssistant,
} from '../../api.js';

const messageErreur = (e: unknown) => (e instanceof Error ? e.message : String(e));
const RELECTURE_MS = 3000;
export const LOT_MAX = 200;
const CLE_REPLI = 'inbox-assistant-replie';

// Une proposition de Claude : les changements se lisent, se cochent, puis s'appliquent ou s'écartent.
// Rien ne change dans l'Inbox avant le clic du pilote.
function Proposition({
  message,
  occupe,
  onAppliquer,
  onEcarter,
}: {
  message: MessageAssistant;
  occupe: boolean;
  onAppliquer: (indices: number[]) => void;
  onEcarter: () => void;
}) {
  const changements = message.changements ?? [];
  const [choisis, setChoisis] = useState<ReadonlySet<number>>(
    new Set(changements.map((_, i) => i)),
  );
  if (changements.length === 0) return null;
  const traite = message.statut !== 'en_attente';
  const bascule = (i: number) =>
    setChoisis((c) => {
      const suivant = new Set(c);
      if (!suivant.delete(i)) suivant.add(i);
      return suivant;
    });
  return (
    <div className="inbox-assistant-propositions">
      <ul>
        {changements.map((c, i) => (
          <li
            key={i}
            className={
              message.appliquees && !message.appliquees.includes(i) ? 'inbox-assistant-non' : ''
            }
          >
            <label>
              {!traite && (
                <input type="checkbox" checked={choisis.has(i)} onChange={() => bascule(i)} />
              )}{' '}
              <span>{c.resume}</span>
            </label>
            {c.operation?.op === 'reponse' ? (
              <div className="inbox-assistant-reponse">
                {c.operation.objet && <p className="small muted">Objet : {c.operation.objet}</p>}
                <pre className="reponse-texte">{c.operation.texte}</pre>
              </div>
            ) : (
              !traite && (
                <details>
                  <summary>Voir {c.titres.length > 1 ? 'les entrées' : 'l’entrée'}</summary>
                  <ul>
                    {c.titres.map((t, j) => (
                      <li key={j}>{t}</li>
                    ))}
                  </ul>
                </details>
              )
            )}
          </li>
        ))}
      </ul>
      {traite ? (
        <p className="small muted">
          {message.statut === 'appliquee' ? (message.bilan ?? 'Appliqué.') : 'Écarté.'}
        </p>
      ) : (
        <div className="inbox-assistant-actions">
          <button
            className="btn sm primary"
            type="button"
            disabled={occupe || choisis.size === 0}
            onClick={() => onAppliquer([...choisis].sort((a, b) => a - b))}
          >
            Appliquer ({choisis.size})
          </button>
          <button className="btn sm" type="button" disabled={occupe} onClick={onEcarter}>
            Écarter
          </button>
        </div>
      )}
    </div>
  );
}

// L'assistant de l'Inbox : une consigne sur le lot (la sélection, sinon ce qui est affiché) ou sur
// l'entrée ouverte, pour laquelle Claude peut rédiger une réponse. Claude propose, le pilote relit
// et applique ; rien n'est envoyé à personne.
export function Assistant({
  slug,
  ids,
  selection,
  entree = null,
  onApplique,
}: {
  slug: string;
  // Le lot sur lequel porte la prochaine consigne.
  ids: string[];
  // Vrai quand le lot est la sélection du pilote, faux quand c'est la liste affichée.
  selection: boolean;
  // L'entrée ouverte dans le détail, quand une consigne peut porter sur elle seule.
  entree?: { id: string; titre: string } | null;
  onApplique: (bilan: string, annulable: string[]) => void;
}) {
  const [conversation, setConversation] = useState<ConversationAssistant | null>(null);
  const [texte, setTexte] = useState('');
  const [occupe, setOccupe] = useState(false);
  const [erreur, setErreur] = useState('');
  const [replie, setReplie] = useState(() => localStorage.getItem(CLE_REPLI) === '1');
  const [surEntree, setSurEntree] = useState(false);
  const enCours = !!conversation?.enCours;

  const lire = useCallback(() => {
    fetchAssistant(slug).then(
      (c) => {
        // Un faux serveur de test peut répondre autre chose : on ne garde qu'une conversation.
        if (Array.isArray(c?.messages)) setConversation(c);
      },
      () => undefined,
    );
  }, [slug]);
  useEffect(lire, [lire]);
  // Claude répond en tâche de fond : on relit jusqu'à sa réponse.
  useEffect(() => {
    if (!enCours) return;
    const t = setInterval(lire, RELECTURE_MS);
    return () => clearInterval(t);
  }, [enCours, lire]);

  // Le dernier message et ses boutons restent visibles sans faire défiler à la main.
  const corps = useRef<HTMLDivElement>(null);
  const dernier = conversation?.messages.at(-1)?.id;
  useEffect(() => {
    const c = corps.current;
    if (c) c.scrollTop = c.scrollHeight;
  }, [dernier, enCours, replie]);

  const agir = async <T,>(appel: () => Promise<T>, apres: (r: T) => void) => {
    setOccupe(true);
    try {
      apres(await appel());
      setErreur('');
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };
  const replier = () => {
    localStorage.setItem(CLE_REPLI, replie ? '0' : '1');
    setReplie(!replie);
  };

  // Sans entrée ouverte, la consigne retombe sur le lot.
  const seule = surEntree && entree ? entree : null;
  const n = ids.length;
  const lot =
    n === 0
      ? 'Aucune entrée à l’écran'
      : `${n} entrée${n > 1 ? 's' : ''} ${selection ? `sélectionnée${n > 1 ? 's' : ''}` : `affichée${n > 1 ? 's' : ''}`}`;
  const portee = seule ? 'l’entrée ouverte' : lot;
  const trop = !seule && n > LOT_MAX;
  const messages = conversation?.messages ?? [];

  return (
    <section className="panel inbox-assistant" aria-label="Assistant Claude">
      <div className="inbox-assistant-tete">
        <button
          type="button"
          className="inbox-assistant-titre"
          aria-expanded={!replie}
          onClick={replier}
        >
          Assistant Claude
        </button>
        {!replie && messages.length > 0 && !enCours && (
          <button
            className="btn sm"
            type="button"
            disabled={occupe}
            onClick={() => void agir(() => viderAssistant(slug), setConversation)}
          >
            Effacer
          </button>
        )}
      </div>
      {!replie && (
        <div className="inbox-assistant-corps" ref={corps}>
          {messages.length === 0 && (
            <p className="small muted">
              Donnez une consigne sur les entrées (« classe sans suite tout ce qui vient du site »,
              « passe les devis en priorité 5 »). Claude propose, vous relisez et appliquez : rien
              ne change sans votre clic, rien n’est envoyé.
            </p>
          )}
          {messages.map((m) => (
            <div
              key={m.id}
              className={m.de === 'marc' ? 'inbox-assistant-marc' : 'inbox-assistant-claude'}
            >
              <p>{m.texte}</p>
              {m.de === 'marc' && m.portee !== undefined && (
                <small className="muted">
                  Sur {m.portee} entrée{m.portee > 1 ? 's' : ''}
                </small>
              )}
              {m.de === 'marc' && m.entree !== undefined && (
                <small className="muted">Sur l’entrée « {m.entree} »</small>
              )}
              <Proposition
                message={m}
                occupe={occupe}
                onAppliquer={(indices) =>
                  void agir(
                    () => appliquerAssistant(slug, m.id, indices),
                    (r) => {
                      setConversation(r.conversation);
                      onApplique(r.bilan, r.annulable);
                    },
                  )
                }
                onEcarter={() => void agir(() => ecarterAssistant(slug, m.id), setConversation)}
              />
            </div>
          ))}
          {conversation?.erreur && !enCours && (
            <p className="inbox-assistant-erreur" role="alert">
              {conversation.erreur}
            </p>
          )}
          {erreur && (
            <p className="inbox-assistant-erreur" role="alert">
              {erreur}
            </p>
          )}
          {enCours ? (
            <div className="inbox-assistant-actions">
              <p role="status">Claude réfléchit… La réponse s’affiche dès qu’elle est prête.</p>
              <button
                className="btn sm"
                type="button"
                disabled={occupe}
                onClick={() => void agir(() => annulerAssistant(slug), setConversation)}
              >
                Annuler
              </button>
            </div>
          ) : (
            <div className="stack">
              {entree && (
                <div
                  className="inbox-assistant-portee"
                  role="group"
                  aria-label="Portée de la consigne"
                >
                  <button
                    type="button"
                    className={`chip ${seule ? '' : 'on'}`}
                    aria-pressed={!seule}
                    onClick={() => setSurEntree(false)}
                  >
                    {lot}
                  </button>
                  <button
                    type="button"
                    className={`chip ${seule ? 'on' : ''}`}
                    aria-pressed={!!seule}
                    title={entree.titre}
                    onClick={() => setSurEntree(true)}
                  >
                    L’entrée ouverte
                  </button>
                </div>
              )}
              <label htmlFor="ia-consigne">Consigne · {portee}</label>
              {seule && (
                <p className="small muted inbox-assistant-cible">
                  « {seule.titre} » : demandez par exemple « prépare une réponse courte ». La
                  réponse sera rangée dans l’entrée, jamais envoyée.
                </p>
              )}
              <textarea
                id="ia-consigne"
                className="input"
                rows={2}
                value={texte}
                onChange={(e) => setTexte(e.target.value)}
              />
              {trop && (
                <p className="small muted">
                  Plus de {LOT_MAX} entrées : filtrez la liste ou sélectionnez-en moins.
                </p>
              )}
              <div className="inbox-assistant-actions">
                <button
                  className="btn sm primary"
                  type="button"
                  disabled={occupe || !texte.trim() || (!seule && n === 0) || trop}
                  onClick={() =>
                    void agir(
                      () =>
                        seule
                          ? demanderAssistant(slug, texte, [seule.id], 'entree')
                          : demanderAssistant(slug, texte, ids),
                      (c) => {
                        setConversation(c);
                        setTexte('');
                      },
                    )
                  }
                >
                  Demander à Claude
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
