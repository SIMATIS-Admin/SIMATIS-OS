import { useEffect, useState } from 'react';
import { fetchSante, saveRoutine, type Sante } from '../../api.js';

// Pourquoi rien n'arrive : routine en pause, échec du dernier passage ou poste éteint.
export function Etat({
  slug,
  enPreparation,
  agir,
  preparer,
}: {
  slug: string;
  enPreparation: boolean;
  agir: (action: () => Promise<unknown>) => void;
  preparer: () => Promise<unknown>;
}) {
  const [sante, setSante] = useState<Sante>();
  useEffect(() => {
    // Sans réponse, l'écran reste utilisable : seuls ces messages manquent.
    fetchSante(slug).then(setSante, () => undefined);
  }, [slug, enPreparation]);

  const routine = sante?.routines?.find((r) => r.cle === 'marketing');
  if (!routine) return null;
  const echec =
    !enPreparation && routine.derniere?.statut === 'echouee'
      ? (routine.derniere.rapport?.echec[0] ?? 'motif inconnu')
      : null;

  return (
    <>
      {!sante?.executeur.actif && (
        <p className="mkt-erreur">
          Le poste d’exécution ne répond pas : rien ne sera préparé tant qu’il est éteint.
        </p>
      )}
      {!routine.actif && (
        <div className="mkt-actions">
          <span className="mkt-erreur">La routine « Publications » est en pause.</span>
          <button
            className="btn go"
            onClick={() => {
              setSante({
                ...sante!,
                routines: sante!.routines.map((r) =>
                  r.cle === 'marketing' ? { ...r, actif: true } : r,
                ),
              });
              agir(() => saveRoutine(slug, 'marketing', { actif: true }));
              agir(preparer);
            }}
          >
            Activer la routine
          </button>
        </div>
      )}
      {echec && routine.actif && (
        <div className="mkt-actions">
          <span className="mkt-erreur">La dernière préparation a échoué : {echec}</span>
          <button className="btn sm" onClick={() => agir(preparer)}>
            Réessayer
          </button>
        </div>
      )}
    </>
  );
}
