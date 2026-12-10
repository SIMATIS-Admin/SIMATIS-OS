import { useEffect, useState, type FormEvent } from 'react';
import {
  creerPlan,
  creerPlanExemple,
  fetchEntreprises,
  fetchPlans,
  supprimerPlan,
  type Entreprise,
  type NaturePlan,
  type PlanListe,
  type StatutPlan,
} from '../api.js';
import { Icon } from '../icons.js';
import { Modale } from './diagnostics/Creation.js';
import { PlanVue } from './plan-action/PlanVue.js';

const messageErreur = (e: unknown) => (e instanceof Error ? e.message : String(e));
const date = (iso: string) => new Date(iso).toLocaleDateString('fr-FR');
const Beta = () => <span className="beta">Bêta</span>;

const STATUTS: Record<StatutPlan, string> = {
  brouillon: 'Brouillon',
  valide: 'Validé',
  actif: 'Actif',
  clos: 'Clos',
};
const NATURES: Record<NaturePlan, string> = {
  commercial: 'Plan commercial',
  formel: 'Plan formel',
};
const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`;

// Accueil du module : les plans de l'espace. Dans l'espace de Marc, ce sont des plans commerciaux
// (avant la signature, rattachés à une entreprise) ; dans un mandat, des plans formels.
export function PlanAction({
  slug,
  instanceType,
  ouvrir,
  onTitre,
}: {
  slug: string;
  instanceType: 'propre' | 'mandat' | 'prospect';
  // Identifiant d'un plan à ouvrir directement (lien).
  ouvrir?: string | undefined;
  onTitre?: ((titre: string | null) => void) | undefined;
}) {
  const nature: NaturePlan = instanceType === 'propre' ? 'commercial' : 'formel';
  const [plans, setPlans] = useState<PlanListe[] | null>(null);
  const [entreprises, setEntreprises] = useState<Entreprise[]>([]);
  const [ouvert, setOuvert] = useState<string | null>(ouvrir ?? null);
  const [modale, setModale] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const charger = async () => {
    try {
      setPlans(await fetchPlans(slug));
      if (nature === 'commercial') setEntreprises(await fetchEntreprises(slug, ''));
    } catch (err) {
      setErreur(messageErreur(err));
    }
  };
  useEffect(() => {
    void charger();
  }, [slug]);
  useEffect(() => {
    if (ouvrir) setOuvert(ouvrir);
  }, [ouvrir]);

  const exemple = async () => {
    try {
      setOuvert((await creerPlanExemple(slug)).id);
    } catch (err) {
      setErreur(messageErreur(err));
    }
  };

  const supprimer = async (p: PlanListe) => {
    if (!window.confirm('Supprimer ce plan et tout son contenu ?')) return;
    try {
      await supprimerPlan(slug, p.id);
      await charger();
    } catch (err) {
      setErreur(messageErreur(err));
    }
  };

  const alerte = erreur && (
    <div className="alert amber" role="alert">
      <span>{erreur}</span>
      <button className="btn" onClick={() => setErreur(null)}>
        Fermer
      </button>
    </div>
  );

  if (ouvert) {
    return (
      <div className="stack">
        {alerte}
        <PlanVue
          slug={slug}
          id={ouvert}
          onTitre={onTitre}
          onRetour={() => {
            setOuvert(null);
            void charger();
          }}
        />
      </div>
    );
  }

  if (!plans) {
    return erreur ? (
      <div className="alert amber">{erreur}</div>
    ) : (
      <div className="panel empty">Chargement…</div>
    );
  }

  return (
    <div className="stack dg">
      {alerte}
      <div className="panel plan-accueil">
        <div className="plan-accueil-t">
          <p className="dg-intro">
            Le plan d’action de chaque mission : chantiers, actions, responsables, jalons. <Beta />
          </p>
          <button className="btn" type="button" onClick={() => void exemple()}>
            Créer un exemple
          </button>
          <button className="btn go" type="button" onClick={() => setModale(true)}>
            + Nouveau plan
          </button>
        </div>
      </div>

      {plans.length === 0 ? (
        <div className="panel empty">Aucun plan d’action pour l’instant.</div>
      ) : (
        <div className="panel">
          <ul className="plan-liste">
            {plans.map((p) => (
              <li key={p.id}>
                <span>
                  <b>{p.titre}</b>
                  <span className="small muted">
                    {' '}
                    · {NATURES[p.nature]}
                    {p.entrepriseNom ? ` · ${p.entrepriseNom}` : ''} · {STATUTS[p.statut]} ·{' '}
                    {pluriel(p.nbChantiers, 'chantier')} · {pluriel(p.nbActions, 'action')} ·
                    modifié le {date(p.updatedAt)}
                  </span>
                </span>
                <span className="plan-liste-actions">
                  <button className="btn" type="button" onClick={() => setOuvert(p.id)}>
                    Ouvrir
                  </button>
                  <button
                    className="btn carre danger"
                    type="button"
                    aria-label="Supprimer le plan"
                    title="Supprimer le plan"
                    onClick={() => void supprimer(p)}
                  >
                    <Icon name="trash" />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {modale && (
        <NouveauPlan
          slug={slug}
          nature={nature}
          entreprises={entreprises}
          onFermer={() => setModale(false)}
          onOuvre={(id) => {
            setModale(false);
            setOuvert(id);
          }}
        />
      )}
    </div>
  );
}

function NouveauPlan({
  slug,
  nature,
  entreprises,
  onFermer,
  onOuvre,
}: {
  slug: string;
  nature: NaturePlan;
  entreprises: Entreprise[];
  onFermer: () => void;
  onOuvre: (id: string) => void;
}) {
  const [titre, setTitre] = useState('');
  const [entrepriseId, setEntrepriseId] = useState(entreprises[0]?.id ?? '');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const commercial = nature === 'commercial';

  const creer = async (ev: FormEvent) => {
    ev.preventDefault();
    if (commercial && !entrepriseId) return setErreur('Choisissez une entreprise.');
    setEnvoi(true);
    setErreur(null);
    try {
      const p = await creerPlan(slug, {
        titre: titre.trim(),
        nature,
        ...(commercial ? { entrepriseId } : {}),
      });
      onOuvre(p.id);
    } catch (e) {
      setErreur(messageErreur(e));
      setEnvoi(false);
    }
  };

  return (
    <Modale
      titre={commercial ? 'Nouveau plan commercial' : 'Nouveau plan formel'}
      onFermer={onFermer}
    >
      <form className="stack" onSubmit={(ev) => void creer(ev)}>
        {commercial && (
          <>
            <label htmlFor="pa-entreprise">Entreprise</label>
            <select
              id="pa-entreprise"
              value={entrepriseId}
              onChange={(e) => setEntrepriseId(e.target.value)}
            >
              {entreprises.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.nom}
                </option>
              ))}
            </select>
          </>
        )}
        <label htmlFor="pa-titre">Titre du plan</label>
        <input id="pa-titre" value={titre} onChange={(e) => setTitre(e.target.value)} />
        {erreur && <div className="alert amber">{erreur}</div>}
        <div className="dg-actions">
          <button className="btn" type="button" onClick={onFermer}>
            Annuler
          </button>
          <button className="btn go" type="submit" disabled={envoi || !titre.trim()}>
            Créer et ouvrir
          </button>
        </div>
      </form>
    </Modale>
  );
}
