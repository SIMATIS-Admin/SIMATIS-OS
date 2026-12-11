import { useEffect, useState } from 'react';
import {
  annulerBrouillonPlan,
  demanderBrouillonPlan,
  importerAtelierPlan,
  type PlanEntete,
} from '../../api.js';

const messageErreur = (e: unknown) => (e instanceof Error ? e.message : String(e));
const RELECTURE_MS = 5000;

// Un plan vide ne reste pas vide : on le remplit depuis l'export de l'atelier stratégique, ou on
// demande à Claude un premier jet (depuis le diagnostic ou des notes). Dans les deux cas Marc relit,
// corrige et complète ensuite dans le tableau.
export function PremierJet({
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
  const [atelier, setAtelier] = useState('');
  const [source, setSource] = useState<'diagnostic' | 'notes'>('notes');
  const [notes, setNotes] = useState('');
  const [consigne, setConsigne] = useState('');
  const [occupe, setOccupe] = useState(false);
  const enCours = plan.brouillon?.statut === 'demandee';
  const echec = plan.brouillon?.statut === 'echec' ? plan.brouillon : null;
  const diagnosticPossible = plan.nature === 'commercial' && !!plan.entrepriseId;

  // Claude rédige en tâche de fond : on relit le plan jusqu'à ce que le premier jet arrive.
  useEffect(() => {
    if (!enCours) return;
    const t = setInterval(onChange, RELECTURE_MS);
    return () => clearInterval(t);
  }, [enCours, onChange]);

  const agir = async (appel: () => Promise<unknown>) => {
    setOccupe(true);
    try {
      await appel();
      // Une réussite efface le message d'un essai précédent.
      onErreur('');
      onChange();
    } catch (e) {
      onErreur(messageErreur(e));
    } finally {
      setOccupe(false);
    }
  };

  const reprendre = () => {
    let contenu: unknown;
    try {
      contenu = JSON.parse(atelier);
    } catch {
      onErreur('Ce n’est pas un fichier valide : collez l’export de l’atelier tel quel.');
      return;
    }
    void agir(() => importerAtelierPlan(slug, plan.id, contenu));
  };
  const lireFichier = (fichier: File | undefined) => {
    if (fichier) void fichier.text().then(setAtelier);
  };
  const demander = () =>
    agir(() =>
      demanderBrouillonPlan(slug, plan.id, {
        source,
        ...(source === 'notes' ? { texte: notes } : {}),
        ...(consigne.trim() ? { consigne: consigne.trim() } : {}),
      }),
    );

  if (enCours)
    return (
      <section className="panel plan-bloc plan-premier-jet">
        <h2>Premier jet du plan</h2>
        <p role="status">
          Claude rédige le premier jet… Cela prend en général une à deux minutes ; le plan s’affiche
          dès qu’il est prêt.
        </p>
        <button
          className="btn"
          type="button"
          disabled={occupe}
          onClick={() => void agir(() => annulerBrouillonPlan(slug, plan.id))}
        >
          Annuler
        </button>
      </section>
    );

  return (
    <section className="panel plan-bloc plan-premier-jet">
      <h2>Premier jet du plan</h2>
      <p className="small muted">
        Le plan est vide. Partez de l’atelier stratégique ou demandez un premier jet à Claude : vous
        le relisez ensuite et le corrigez dans le tableau.
      </p>
      {echec && (
        <div className="alert amber" role="alert">
          <span>{echec.erreur ?? 'Claude n’a pas pu rédiger le plan.'}</span>
          <button
            className="btn"
            type="button"
            onClick={() => void agir(() => annulerBrouillonPlan(slug, plan.id))}
          >
            Fermer
          </button>
        </div>
      )}
      <div className="plan-premier-jet-choix">
        <div className="stack">
          <h3>Depuis l’atelier stratégique</h3>
          <label htmlFor="pj-atelier">Export de l’atelier stratégique</label>
          <textarea
            id="pj-atelier"
            className="input"
            rows={4}
            placeholder="Collez ici le fichier « plan d’action brouillon » exporté par l’atelier"
            value={atelier}
            onChange={(e) => setAtelier(e.target.value)}
          />
          <input
            type="file"
            accept=".json,application/json"
            aria-label="Ou choisir le fichier"
            onChange={(e) => lireFichier(e.target.files?.[0])}
          />
          <button
            className="btn"
            type="button"
            disabled={occupe || !atelier.trim()}
            onClick={reprendre}
          >
            Reprendre l’export
          </button>
        </div>
        <div className="stack">
          <h3>Avec Claude</h3>
          {diagnosticPossible && (
            <>
              <label htmlFor="pj-source">Source</label>
              <select
                id="pj-source"
                value={source}
                onChange={(e) => setSource(e.target.value as 'diagnostic' | 'notes')}
              >
                <option value="notes">Des notes collées</option>
                <option value="diagnostic">Le diagnostic de l’entreprise</option>
              </select>
            </>
          )}
          {source === 'notes' && (
            <>
              <label htmlFor="pj-notes">Notes à partir desquelles rédiger</label>
              <textarea
                id="pj-notes"
                className="input"
                rows={4}
                placeholder="Échanges, transcription, extraits du contrat…"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </>
          )}
          <label htmlFor="pj-consigne">Précision (facultatif)</label>
          <input
            id="pj-consigne"
            className="input"
            type="text"
            placeholder="Par exemple : sur six mois, centré sur la prospection"
            value={consigne}
            onChange={(e) => setConsigne(e.target.value)}
          />
          <button
            className="btn"
            type="button"
            disabled={occupe || (source === 'notes' && !notes.trim())}
            onClick={() => void demander()}
          >
            Demander à Claude
          </button>
        </div>
      </div>
    </section>
  );
}
