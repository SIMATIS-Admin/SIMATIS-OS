import { useEffect, useState } from 'react';
import {
  ajouterElementPlan,
  decalerPlan,
  fetchDatesContrat,
  fetchPlan,
  fetchTachesPlan,
  fetchVersionPlan,
  fetchVersionsPlan,
  modifierElementPlan,
  modifierPlan,
  supprimerElementPlan,
  type DateContratPlan,
  type PlanComplet,
  type StatutPlan,
  type TacheDeAction,
} from '../../api.js';
import { Acteurs } from './Acteurs.js';
import { BarreGantt, type ModeGantt } from './gantt/BarreGantt.js';
import type { Zoom } from './gantt/calcul.js';
import { EcartReference } from './gantt/EcartReference.js';
import { EnteteGantt } from './gantt/EnteteGantt.js';
import { ecartReference } from './gantt/ecart.js';
import { exporterGanttPdf } from './gantt/exportGantt.js';
import { GanttVue } from './gantt/GanttVue.js';
import { Champ, ZoneTexte } from './Champs.js';
import { Contrat } from './Contrat.js';
import type { Edition } from './edition.js';
import { MESSAGE_FIGE, NATURES_PLAN, PRIVE, STATUTS_PAR_NATURE, STATUTS_PLAN } from './libelles.js';
import { PhasesJalons } from './PhasesJalons.js';
import { Raci } from './Raci.js';
import { Indicateurs } from './Indicateurs.js';
import { Partage } from './Partage.js';
import { Revues } from './Revues.js';
import { Suivi } from './Suivi.js';
import { TableauActions } from './TableauActions.js';
import { Conversation } from './Conversation.js';
import { PremierJet } from './PremierJet.js';
import { Versions } from './Versions.js';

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
  const [onglet, setOnglet] = useState<
    'tableau' | 'gantt' | 'raci' | 'suivi' | 'revues' | 'indicateurs' | 'partage'
  >('tableau');
  const [zoom, setZoom] = useState<Zoom>('mois');
  // Tant que Marc n'a pas choisi, un plan commercial se lit en M1, M2… comme dans l'offre.
  const [relatifChoisi, setRelatif] = useState<boolean | null>(null);
  // Le Gantt s'ouvre en présentation, en synthèse : le rendu remis au client.
  const [modeGantt, setModeGantt] = useState<ModeGantt>('presentation');
  const [synthese, setSynthese] = useState(true);
  const [replies, setReplies] = useState<ReadonlySet<string>>(new Set());

  const [taches, setTaches] = useState<Record<string, TacheDeAction[]>>({});
  const recharger = async () => {
    setComplet(await fetchPlan(slug, id));
    // Les tâches complètent le plan : si leur lecture échoue, le plan reste affiché sans elles.
    setTaches(await fetchTachesPlan(slug, id).catch(() => ({})));
  };
  useEffect(() => {
    recharger().catch((e: unknown) => setErreur(messageErreur(e)));
  }, [slug, id]);

  // La référence (dernière version figée) et les dates du contrat ne servent qu'au Gantt : on les lit
  // à son ouverture, et un échec les laisse de côté sans cacher le diagramme.
  const [reference, setReference] = useState<{ numero: number; complet: PlanComplet } | null>(null);
  const [ecartActif, setEcartActif] = useState(false);
  const [contrat, setContrat] = useState<DateContratPlan[]>([]);
  const rechargerContrat = () =>
    fetchDatesContrat(slug, id)
      .then(setContrat)
      .catch(() => setContrat([]));
  useEffect(() => {
    if (onglet !== 'gantt') return;
    let vivant = true;
    void rechargerContrat();
    void fetchVersionsPlan(slug, id)
      .then(async (versions) => {
        const derniere = versions.find((v) => v.reference);
        if (!derniere) return null;
        const v = await fetchVersionPlan(slug, id, derniere.numero);
        // Un contenu qui n'a pas la forme d'un plan ne sert à rien : on s'en passe plutôt que d'échouer.
        if (!Array.isArray(v.contenu?.actions)) return null;
        return { numero: v.numero, complet: v.contenu };
      })
      .catch(() => null)
      .then((r) => {
        if (vivant) setReference(r);
      });
    return () => {
      vivant = false;
    };
  }, [onglet, slug, id]);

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
  const relatif = relatifChoisi ?? plan.nature === 'commercial';
  // Un plan commercial envoyé est « ce qui a été vendu » : plus rien ne s'y modifie.
  const fige = plan.nature === 'commercial' && plan.statut === 'envoye';
  const changerStatut = (statut: string) => {
    if (
      statut === 'envoye' &&
      !window.confirm(
        'Envoyer et figer ce plan commercial ? Il ne pourra plus être modifié : ce sera ce qui a été vendu.',
      )
    )
      return;
    void sauverPlan({ statut }).catch(() => {});
  };

  return (
    <div className="stack plan-vue">
      <button className="btn plan-retour" type="button" onClick={onRetour}>
        ← Plans d’action
      </button>
      {alerte}

      {fige && (
        <div className="alert plan-fige-bandeau" role="status">
          {MESSAGE_FIGE}
        </div>
      )}

      <section className="panel plan-entete">
        <fieldset className="plan-fige" disabled={fige}>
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
              onChange={(e) => changerStatut(e.target.value)}
            >
              {STATUTS_PAR_NATURE[plan.nature].map((k: StatutPlan) => (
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
        </fieldset>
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

      {!fige && complet.chantiers.length === 0 && complet.actions.length === 0 && (
        <PremierJet
          slug={slug}
          plan={plan}
          onChange={() => void recharger().catch((e: unknown) => setErreur(messageErreur(e)))}
          onErreur={setErreur}
        />
      )}

      {!fige && (complet.chantiers.length > 0 || complet.actions.length > 0) && (
        <Conversation
          slug={slug}
          plan={plan}
          onChange={() => void recharger().catch((e: unknown) => setErreur(messageErreur(e)))}
          onErreur={setErreur}
        />
      )}

      <Versions
        slug={slug}
        id={id}
        nature={plan.nature}
        statut={plan.statut}
        onErreur={setErreur}
      />

      <div className="plan-onglets" role="tablist" aria-label="Vue du plan">
        {(
          [
            ['tableau', 'Tableau'],
            ['gantt', 'Gantt'],
            ['raci', 'RACI'],
            ['suivi', 'Suivi'],
            ['revues', 'Revues'],
            // Seul un plan formel suit des indicateurs.
            ...(plan.nature === 'formel'
              ? ([
                  ['indicateurs', 'Indicateurs'],
                  ['partage', 'Partage'],
                ] as const)
              : []),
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
        <fieldset className="plan-fige" disabled={fige}>
          <Acteurs acteurs={complet.acteurs} edition={edition} />
          <PhasesJalons complet={complet} edition={edition} />
          <TableauActions
            complet={complet}
            edition={edition}
            aujourdhui={aujourdhui}
            taches={taches}
          />
        </fieldset>
      )}
      {onglet === 'gantt' && (
        <section className="panel plan-bloc">
          <BarreGantt
            mode={fige ? 'presentation' : modeGantt}
            onMode={fige ? undefined : setModeGantt}
            synthese={synthese}
            onSynthese={setSynthese}
            zoom={zoom}
            onZoom={setZoom}
            relatif={relatif}
            onRelatif={setRelatif}
            avecDemarrage={!!plan.demarrage}
            onToutReplier={() => setReplies(new Set(complet.chantiers.map((c) => c.id)))}
            onToutDeplier={() => setReplies(new Set())}
            ecart={
              reference
                ? { actif: ecartActif, onBasculer: () => setEcartActif((a) => !a) }
                : undefined
            }
            onExporter={() =>
              void exporterGanttPdf(complet, aujourdhui).catch((e: unknown) =>
                setErreur(messageErreur(e)),
              )
            }
          />
          <EnteteGantt
            complet={complet}
            aujourdhui={aujourdhui}
            relatif={relatif && !!plan.demarrage}
          />
          <GanttVue
            complet={complet}
            aujourdhui={aujourdhui}
            zoom={zoom}
            relatif={relatif && !!plan.demarrage}
            replies={replies}
            synthese={synthese}
            reference={ecartActif ? (reference?.complet ?? null) : null}
            contrat={contrat}
            onBasculer={(chantierId) =>
              setReplies((r) => {
                const suivant = new Set(r);
                if (suivant.has(chantierId)) suivant.delete(chantierId);
                else suivant.add(chantierId);
                return suivant;
              })
            }
            onModifier={
              fige || modeGantt !== 'edition'
                ? undefined
                : (actionId, patch) => edition.sauver('actions', actionId, patch)
            }
          />
          {ecartActif && reference && (
            <EcartReference
              numero={reference.numero}
              ecart={ecartReference(complet, reference.complet)}
            />
          )}
        </section>
      )}
      {onglet === 'gantt' && (
        <Contrat
          slug={slug}
          id={id}
          complet={complet}
          dates={contrat}
          onChange={() => void rechargerContrat()}
          onErreur={setErreur}
        />
      )}
      {onglet === 'raci' && <Raci complet={complet} />}
      {onglet === 'revues' && (
        <Revues
          slug={slug}
          id={id}
          nature={plan.nature}
          statut={plan.statut}
          jalons={complet.jalons}
          onChange={() => void recharger().catch((e: unknown) => setErreur(messageErreur(e)))}
          onErreur={setErreur}
        />
      )}
      {onglet === 'indicateurs' && plan.nature === 'formel' && (
        <Indicateurs slug={slug} id={id} statut={plan.statut} onErreur={setErreur} />
      )}
      {onglet === 'partage' && plan.nature === 'formel' && (
        <Partage
          slug={slug}
          id={id}
          statut={plan.statut}
          acteurs={complet.acteurs}
          chantiers={complet.chantiers}
          actions={complet.actions.filter((a) => a.parentId === null)}
          onErreur={setErreur}
        />
      )}
      {onglet === 'suivi' && (
        <Suivi
          slug={slug}
          id={id}
          statut={plan.statut}
          version={plan.updatedAt}
          onErreur={setErreur}
        />
      )}
    </div>
  );
}
