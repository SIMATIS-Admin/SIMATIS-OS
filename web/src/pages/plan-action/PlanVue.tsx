import { useEffect, useState } from 'react';
import {
  ajouterElementPlan,
  fetchPlan,
  modifierElementPlan,
  modifierPlan,
  supprimerElementPlan,
  type PlanComplet,
  type StatutPlan,
} from '../../api.js';
import { Acteurs } from './Acteurs.js';
import { Champ, ZoneTexte } from './Champs.js';
import type { Edition } from './edition.js';
import { NATURES_PLAN, PRIVE, STATUTS_PLAN } from './libelles.js';
import { PhasesJalons } from './PhasesJalons.js';
import { TableauActions } from './TableauActions.js';

const messageErreur = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Le plan ouvert : en-tête, acteurs, phases et jalons, puis les actions. Chaque modification part au
// serveur quand on quitte le champ, puis le plan est relu : ce qui s'affiche est toujours ce que le
// serveur a retenu.
export function PlanVue({
  slug,
  id,
  onRetour,
  onTitre,
}: {
  slug: string;
  id: string;
  onRetour: () => void;
  onTitre?: ((titre: string | null) => void) | undefined;
}) {
  const [complet, setComplet] = useState<PlanComplet | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const recharger = async () => setComplet(await fetchPlan(slug, id));
  useEffect(() => {
    recharger().catch((e: unknown) => setErreur(messageErreur(e)));
  }, [slug, id]);

  const titre = complet?.plan.titre ?? null;
  useEffect(() => {
    onTitre?.(titre);
    return () => onTitre?.(null);
  }, [titre]);

  // Enregistre puis relit. En cas de refus, le message s'affiche et l'erreur remonte au champ.
  const enregistrer = async (appel: () => Promise<unknown>) => {
    try {
      await appel();
      setErreur(null);
      await recharger();
    } catch (e) {
      setErreur(messageErreur(e));
      throw e;
    }
  };
  const edition: Edition = {
    sauver: (genre, elementId, patch) =>
      enregistrer(() => modifierElementPlan(slug, id, genre, elementId, patch)),
    ajouter: (genre, valeurs) =>
      enregistrer(() => ajouterElementPlan(slug, id, genre, valeurs)).catch(() => {}),
    supprimer: (genre, elementId) =>
      enregistrer(() => supprimerElementPlan(slug, id, genre, elementId)).catch(() => {}),
  };
  const sauverPlan = (patch: Record<string, unknown>) =>
    enregistrer(() => modifierPlan(slug, id, patch));

  const alerte = erreur && (
    <div className="alert amber" role="alert">
      <span>{erreur}</span>
      <button className="btn" type="button" onClick={() => setErreur(null)}>
        Fermer
      </button>
    </div>
  );

  if (!complet) {
    return (
      <div className="stack">
        <button className="btn" type="button" onClick={onRetour}>
          ← Plans d’action
        </button>
        {alerte ?? <div className="panel empty">Chargement…</div>}
      </div>
    );
  }
  const { plan } = complet;

  return (
    <div className="stack plan-vue">
      <button className="btn plan-retour" type="button" onClick={onRetour}>
        ← Plans d’action
      </button>
      {alerte}

      <section className="panel plan-entete">
        <div className="plan-entete-l">
          <Champ
            label="Titre du plan"
            valeur={plan.titre}
            onSave={(v) => sauverPlan({ titre: v })}
          />
          <span className="small muted">{NATURES_PLAN[plan.nature]}</span>
        </div>
        <div className="plan-entete-l">
          <label htmlFor="pv-statut">Statut</label>
          <select
            id="pv-statut"
            aria-label="Statut du plan"
            value={plan.statut}
            onChange={(e) => void sauverPlan({ statut: e.target.value }).catch(() => {})}
          >
            {(Object.keys(STATUTS_PLAN) as StatutPlan[]).map((k) => (
              <option key={k} value={k}>
                {STATUTS_PLAN[k]}
              </option>
            ))}
          </select>
          <label htmlFor="pv-demarrage">Démarrage</label>
          <input
            id="pv-demarrage"
            className="input"
            type="date"
            value={plan.demarrage ?? ''}
            onChange={(e) => void sauverPlan({ demarrage: e.target.value || null }).catch(() => {})}
          />
          <label className="plan-confirme">
            <input
              type="checkbox"
              checked={plan.demarrageConfirme}
              onChange={(e) =>
                void sauverPlan({ demarrageConfirme: e.target.checked }).catch(() => {})
              }
            />{' '}
            Démarrage confirmé
          </label>
        </div>
        <div className="plan-note-plan">
          <label htmlFor="pv-note">Note privée du plan</label>
          <span className="small muted">{PRIVE}</span>
          <ZoneTexte
            label="Note privée du plan"
            valeur={plan.notePrivee}
            onSave={(v) => sauverPlan({ notePrivee: v })}
          />
        </div>
      </section>

      <Acteurs acteurs={complet.acteurs} edition={edition} />
      <PhasesJalons complet={complet} edition={edition} />
      <TableauActions complet={complet} edition={edition} />
    </div>
  );
}
