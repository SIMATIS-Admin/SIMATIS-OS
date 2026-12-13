import { useEffect, useState } from 'react';
import {
  confierMissionCockpit,
  fetchBrouillonMission,
  type BrouillonMissionCockpit,
  type EtatMissionCockpit,
  type MissionCockpit,
} from '../../api.js';
import { Fenetre } from '../Fenetre.js';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Ce que Marc lit pour chaque état renvoyé par l'équipe du client (états A2A du relais).
const ETATS: Record<EtatMissionCockpit, { libelle: string; ton?: 'amber' | 'blue' | 'red' }> = {
  simulation: { libelle: 'Simulation' },
  submitted: { libelle: 'Envoyée', ton: 'blue' },
  working: { libelle: 'En cours', ton: 'blue' },
  'input-required': { libelle: 'Question du client', ton: 'amber' },
  completed: { libelle: 'Faite' },
  failed: { libelle: 'Échec', ton: 'red' },
  canceled: { libelle: 'Annulée' },
  rejected: { libelle: 'Refusée', ton: 'red' },
};

// La fenêtre qui transforme une tâche « Confier une mission » en mission pour l'équipe du client :
// le texte de départ vient de l'indicateur qui recule, Marc le corrige, « Envoyer » confie la mission.
export function ConfierMission({
  slug,
  espace,
  tacheId,
  onConfiee,
  onFermer,
}: {
  // Mon activité : le cockpit y est servi.
  slug: string;
  // Le mandat de la tâche.
  espace: string;
  tacheId: string;
  onConfiee: () => void;
  onFermer: () => void;
}) {
  const [brouillon, setBrouillon] = useState<BrouillonMissionCockpit | null>(null);
  const [partenaireId, setPartenaireId] = useState('');
  const [titre, setTitre] = useState('');
  const [consigne, setConsigne] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);

  useEffect(() => {
    let actif = true;
    fetchBrouillonMission(slug, espace, tacheId).then(
      (b) => {
        if (!actif) return;
        setBrouillon(b);
        setPartenaireId(b.partenaires[0]?.id ?? '');
        setTitre(b.titre);
        setConsigne(b.consigne);
      },
      (e: unknown) => actif && setErreur(message(e)),
    );
    return () => {
      actif = false;
    };
  }, [slug, espace, tacheId]);

  const envoyer = () => {
    setOccupe(true);
    setErreur(null);
    confierMissionCockpit(slug, { espace, tacheId, partenaireId, titre, consigne }).then(
      onConfiee,
      (e: unknown) => {
        setErreur(message(e));
        setOccupe(false);
      },
    );
  };

  const sansPartenaire = brouillon !== null && brouillon.partenaires.length === 0;
  const pret = partenaireId !== '' && titre.trim() !== '' && consigne.trim() !== '' && !occupe;

  return (
    <Fenetre
      titre="Confier la mission"
      sousTitre={brouillon?.mandat.nom}
      onFermer={onFermer}
      pied={
        <>
          <button type="button" className="btn" onClick={onFermer}>
            Annuler
          </button>
          {!sansPartenaire && (
            <button type="button" className="btn primary" disabled={!pret} onClick={envoyer}>
              Envoyer la mission
            </button>
          )}
        </>
      }
    >
      {erreur && (
        <p className="alert amber" role="alert">
          {erreur}
        </p>
      )}
      {!brouillon && !erreur && (
        <p className="muted" role="status">
          Chargement du texte de départ
        </p>
      )}
      {sansPartenaire && (
        <p className="alert blue" role="status">
          Aucune équipe n&apos;est connectée à ce mandat : la mission n&apos;a nulle part où partir.
          Connectez d&apos;abord le client (réglages du mandat, Partenaires), puis revenez ici.
        </p>
      )}
      {brouillon && !sansPartenaire && (
        <div className="cockpit-mission-formulaire">
          {brouillon.partenaires.length > 1 ? (
            <label className="field">
              <span>Équipe qui reçoit la mission</span>
              <select value={partenaireId} onChange={(e) => setPartenaireId(e.target.value)}>
                {brouillon.partenaires.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nom}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p>
              <span className="muted">À : </span>
              {brouillon.partenaires[0]?.nom}
            </p>
          )}
          <label className="field">
            <span>Titre</span>
            <input
              type="text"
              value={titre}
              maxLength={200}
              onChange={(e) => setTitre(e.target.value)}
            />
          </label>
          <label className="field">
            <span>Consigne</span>
            <textarea
              rows={9}
              value={consigne}
              maxLength={10000}
              onChange={(e) => setConsigne(e.target.value)}
            />
          </label>
          <p className="muted small">
            Le client reçoit ce titre, cette consigne et les valeurs de l&apos;indicateur. Rien
            d&apos;autre ne part.
          </p>
        </div>
      )}
    </Fenetre>
  );
}

// Les missions confiées aux équipes des clients et leur retour : ouvertes, ou revenues depuis moins
// de 7 jours. Une réponse qui demande une précision ou qui annonce « faite » est aussi dans l'Inbox.
export function MissionsConfiees({ missions }: { missions: MissionCockpit[] }) {
  if (missions.length === 0) return null;
  return (
    <section className="cockpit-jour-bilan cockpit-missions" aria-label="Missions confiées">
      <div className="cockpit-jour-bilan-tete">
        <h3>Missions confiées</h3>
      </div>
      <ul className="cockpit-missions-liste">
        {missions.map((m) => {
          const etat = ETATS[m.etat];
          return (
            <li key={m.id}>
              <span className="cockpit-missions-titre">
                <strong>{m.titre}</strong>
                <span className={`badge${etat.ton ? ` ${etat.ton}` : ''}`}>{etat.libelle}</span>
              </span>
              <span className="muted small">
                {m.mandatNom} · {m.partenaire}
              </span>
              {m.dernierMessage && <span className="small">{m.dernierMessage}</span>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
