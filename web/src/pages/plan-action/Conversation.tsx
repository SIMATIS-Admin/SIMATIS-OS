import { useEffect, useState } from 'react';
import {
  annulerQuestionPlan,
  appliquerChangementsPlan,
  ecarterChangementsPlan,
  poserQuestionPlan,
  type MessagePlan,
  type PlanEntete,
} from '../../api.js';

const messageErreur = (e: unknown) => (e instanceof Error ? e.message : String(e));
const RELECTURE_MS = 4000;

// Une proposition de Claude : les changements se lisent, se cochent, puis s'appliquent ou s'écartent.
// Rien ne change dans le plan avant le clic de Marc.
function Proposition({
  message,
  occupe,
  onAppliquer,
  onEcarter,
}: {
  message: MessagePlan;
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
    <div className="plan-conv-propositions">
      <ul>
        {changements.map((c, i) => (
          <li
            key={i}
            className={message.appliquees && !message.appliquees.includes(i) ? 'plan-conv-non' : ''}
          >
            <label>
              {!traite && (
                <input type="checkbox" checked={choisis.has(i)} onChange={() => bascule(i)} />
              )}{' '}
              <span>{c.resume}</span>
            </label>
          </li>
        ))}
      </ul>
      {traite ? (
        <p className="small muted">{message.statut === 'appliquee' ? 'Appliqué' : 'Écarté'}</p>
      ) : (
        <div className="plan-conv-actions">
          <button
            className="btn primary"
            type="button"
            disabled={occupe || choisis.size === 0}
            onClick={() => onAppliquer([...choisis].sort((a, b) => a - b))}
          >
            Appliquer ({choisis.size})
          </button>
          <button className="btn" type="button" disabled={occupe} onClick={onEcarter}>
            Écarter
          </button>
        </div>
      )}
    </div>
  );
}

// Demander un changement à Claude en français : « décale le chantier 3 d'un mois ». Claude propose,
// Marc relit et applique ; le plan ne bouge que par son clic.
export function Conversation({
  slug,
  plan,
  onChange,
  onErreur,
}: {
  slug: string;
  plan: PlanEntete;
  onChange: () => void;
  onErreur: (message: string) => void;
}) {
  const [texte, setTexte] = useState('');
  const [occupe, setOccupe] = useState(false);
  const conversation = plan.conversation;
  const enCours = !!conversation?.enCours;

  // Claude répond en tâche de fond : on relit le plan jusqu'à sa réponse.
  useEffect(() => {
    if (!enCours) return;
    const t = setInterval(onChange, RELECTURE_MS);
    return () => clearInterval(t);
  }, [enCours, onChange]);

  const agir = async (appel: () => Promise<unknown>, apres?: () => void) => {
    setOccupe(true);
    try {
      await appel();
      onErreur('');
      apres?.();
      onChange();
    } catch (e) {
      onErreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };

  return (
    <section className="panel plan-bloc plan-conversation">
      <h2>Demander une modification à Claude</h2>
      <p className="small muted">
        Écrivez le changement voulu (« décale le chantier 2 d’un mois », « ajoute une revue
        trimestrielle »). Claude propose, vous relisez et appliquez : rien ne change sans votre
        clic.
      </p>
      {(conversation?.messages ?? []).map((m) => (
        <div key={m.id} className={m.de === 'marc' ? 'plan-conv-marc' : 'plan-conv-claude'}>
          <p>{m.texte}</p>
          <Proposition
            message={m}
            occupe={occupe}
            onAppliquer={(indices) =>
              void agir(() => appliquerChangementsPlan(slug, plan.id, m.id, indices))
            }
            onEcarter={() => void agir(() => ecarterChangementsPlan(slug, plan.id, m.id))}
          />
        </div>
      ))}
      {conversation?.erreur && !enCours && (
        <p className="plan-conv-erreur" role="alert">
          {conversation.erreur}
        </p>
      )}
      {enCours ? (
        <div>
          <p role="status">Claude réfléchit… La réponse s’affiche dès qu’elle est prête.</p>
          <button
            className="btn"
            type="button"
            disabled={occupe}
            onClick={() => void agir(() => annulerQuestionPlan(slug, plan.id))}
          >
            Annuler
          </button>
        </div>
      ) : (
        <div className="stack">
          <label htmlFor="pc-texte">Modification souhaitée</label>
          <textarea
            id="pc-texte"
            className="input"
            rows={2}
            value={texte}
            onChange={(e) => setTexte(e.target.value)}
          />
          <button
            className="btn primary"
            type="button"
            disabled={occupe || !texte.trim()}
            onClick={() =>
              void agir(
                () => poserQuestionPlan(slug, plan.id, texte),
                () => setTexte(''),
              )
            }
          >
            Envoyer à Claude
          </button>
        </div>
      )}
    </section>
  );
}
