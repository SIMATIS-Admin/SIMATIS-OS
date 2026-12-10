import { useEffect, useState } from 'react';
import {
  ajouterElementPlan,
  decalerPlan,
  fetchPlan,
  modifierElementPlan,
  modifierPlan,
  supprimerElementPlan,
  type PlanComplet,
  type StatutPlan,
} from '../../api.js';
import { Acteurs } from './Acteurs.js';
import { BarreGantt } from './gantt/BarreGantt.js';
import type { Zoom } from './gantt/calcul.js';
import { exporterGanttPdf } from './gantt/exportGantt.js';
import { GanttVue } from './gantt/GanttVue.js';
import { Champ, ZoneTexte } from './Champs.js';
import type { Edition } from './edition.js';
import { NATURES_PLAN, PRIVE, STATUTS_PLAN } from './libelles.js';
import { PhasesJalons } from './PhasesJalons.js';
import { Raci } from './Raci.js';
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
  const [onglet, setOnglet] = useState<'tableau' | 'gantt' | 'raci'>('tableau');
  const [zoom, setZoom] = useState<Zoom>('mois');
  const [relatif, setRelatif] = useState(false);
  const [replies, setReplies] = useState<ReadonlySet<string>>(new Set());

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

  // Un nouveau démarrage peut décaler tout ce qui reste à faire : on le propose, sans l'imposer.
  const changerDemarrage = async (valeur: string) => {
    const ancien = complet?.plan.demarrage;
    if (valeur && ancien && valeur !== ancien) {
      const jours = Math.round((Date.parse(valeur) - Date.parse(ancien)) / 864e5);
      const n = Math.abs(jours);
      const question = `Décaler toutes les dates non réalisées de ${n} jour${n > 1 ? 's' : ''}, ${
        jours > 0 ? 'plus tard' : 'plus tôt'
      } ?`;
      if (window.confirm(question)) {
        await enregistrer(() => decalerPlan(slug, id, valeur)).catch(() => {});
        return;
      }
    }
    await sauverPlan({ demarrage: valeur || null }).catch(() => {});
  };
  const aujourdhui = new Date().toLocaleDateString('sv-SE');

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
            onChange={(e) => void changerDemarrage(e.target.value)}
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

      <div className="plan-onglets" role="tablist" aria-label="Vue du plan">
        {(
          [
            ['tableau', 'Tableau'],
            ['gantt', 'Gantt'],
            ['raci', 'RACI'],
          ] as const
        ).map(([cle, libelle]) => (
          <button
            key={cle}
            type="button"
            role="tab"
            aria-selected={onglet === cle}
            className={onglet === cle ? 'plan-onglet actif' : 'plan-onglet'}
            onClick={() => setOnglet(cle)}
          >
            {libelle}
          </button>
        ))}
      </div>

      {onglet === 'tableau' && (
        <>
          <Acteurs acteurs={complet.acteurs} edition={edition} />
          <PhasesJalons complet={complet} edition={edition} />
          <TableauActions complet={complet} edition={edition} />
        </>
      )}
      {onglet === 'gantt' && (
        <section className="panel plan-bloc">
          <BarreGantt
            zoom={zoom}
            onZoom={setZoom}
            relatif={relatif}
            onRelatif={setRelatif}
            avecDemarrage={!!plan.demarrage}
            onToutReplier={() => setReplies(new Set(complet.chantiers.map((c) => c.id)))}
            onToutDeplier={() => setReplies(new Set())}
            onExporter={() =>
              void exporterGanttPdf(complet, aujourdhui).catch((e: unknown) =>
                setErreur(messageErreur(e)),
              )
            }
          />
          <GanttVue
            complet={complet}
            aujourdhui={aujourdhui}
            zoom={zoom}
            relatif={relatif && !!plan.demarrage}
            replies={replies}
            onBasculer={(chantierId) =>
              setReplies((r) => {
                const suivant = new Set(r);
                if (suivant.has(chantierId)) suivant.delete(chantierId);
                else suivant.add(chantierId);
                return suivant;
              })
            }
            onModifier={(actionId, patch) => edition.sauver('actions', actionId, patch)}
          />
        </section>
      )}
      {onglet === 'raci' && <Raci complet={complet} />}
    </div>
  );
}
