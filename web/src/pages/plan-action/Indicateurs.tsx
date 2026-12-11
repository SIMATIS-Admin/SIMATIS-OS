import { useEffect, useState } from 'react';
import {
  creerIndicateurPlan,
  fetchIndicateursPlan,
  modifierIndicateurPlan,
  releverIndicateursPlan,
  saisirReleveIndicateur,
  supprimerIndicateurPlan,
  supprimerReleveIndicateur,
  type FicheMesure,
  type FrequenceIndicateur,
  type IndicateurPlan,
  type IndicateursPlan,
  type MesureIndicateur,
  type StatutPlan,
  type UniteIndicateur,
} from '../../api.js';
import { courbe, libellePeriode, texteTendance, texteValeur } from './calcul-indicateurs.js';

const messageErreur = (e: unknown) => (e instanceof Error ? e.message : String(e));
const FREQUENCE_MOT: Record<FrequenceIndicateur, string> = {
  semaine: 'par semaine',
  mois: 'par mois',
  trimestre: 'par trimestre',
};
const MAX_RELEVES_AFFICHES = 6;

// Un champ numérique vide veut dire « pas de valeur » ; une virgule vaut un point ; undefined = illisible.
const enNombre = (texte: string): number | null | undefined => {
  if (texte.trim() === '') return null;
  const n = Number(texte.replace(',', '.'));
  return Number.isFinite(n) ? n : undefined;
};

type Agir = (appel: () => Promise<unknown>) => Promise<void>;

function Courbe({ indicateur }: { indicateur: IndicateurPlan }) {
  const zone = { largeur: 360, hauteur: 110, marge: 14 };
  const c = courbe(indicateur.releves, indicateur.cible, zone);
  if (c.points.length === 0) return null;
  const n = indicateur.releves.length;
  return (
    <svg
      className="plan-ind-courbe"
      role="img"
      aria-label={`Courbe de ${indicateur.libelle} : ${n} relevé${n > 1 ? 's' : ''}`}
      viewBox={`0 0 ${zone.largeur} ${zone.hauteur}`}
      width="100%"
    >
      {c.yCible !== null && (
        <line className="plan-ind-cible" x1={0} x2={zone.largeur} y1={c.yCible} y2={c.yCible} />
      )}
      {c.points.length > 1 && (
        <polyline
          className="plan-ind-trait"
          fill="none"
          points={c.points.map((p) => `${p.x},${p.y}`).join(' ')}
        />
      )}
      {c.points.map((p, i) => (
        <circle
          key={i}
          className={p.manuel ? 'plan-ind-point manuel' : 'plan-ind-point'}
          cx={p.x}
          cy={p.y}
          r={4}
        />
      ))}
    </svg>
  );
}

function CarteIndicateur({
  slug,
  planId,
  indicateur: ind,
  catalogue,
  agir,
}: {
  slug: string;
  planId: string;
  indicateur: IndicateurPlan;
  catalogue: FicheMesure[];
  agir: Agir;
}) {
  const [date, setDate] = useState('');
  const [valeur, setValeur] = useState('');
  const mesure =
    ind.mesure === 'manuelle'
      ? 'Saisie manuelle'
      : (catalogue.find((f) => f.mesure === ind.mesure)?.libelle ?? ind.mesure);
  const tendance = texteTendance(ind.tendance, ind.favorable);
  const regler = (patch: Parameters<typeof modifierIndicateurPlan>[3]) =>
    void agir(() => modifierIndicateurPlan(slug, planId, ind.id, patch));

  const saisir = () => {
    const v = enNombre(valeur);
    if (!date || v === null || v === undefined) return;
    void agir(() =>
      saisirReleveIndicateur(slug, planId, ind.id, { periode: date, valeur: v }),
    ).then(() => {
      setDate('');
      setValeur('');
    });
  };
  const recents = [...ind.releves].reverse().slice(0, MAX_RELEVES_AFFICHES);

  return (
    <div className="panel plan-bloc plan-indicateur" role="group" aria-label={ind.libelle}>
      <div className="plan-ind-tete">
        <h4>{ind.libelle}</h4>
        <span className="small muted">
          {mesure} · {FREQUENCE_MOT[ind.frequence]}
        </span>
      </div>
      <div className="plan-ind-chiffres">
        <span className="plan-ind-valeur">
          {texteValeur(ind.derniere?.valeur ?? null, ind.unite)}
        </span>
        {ind.derniere && (
          <span className="small muted">
            Dernier relevé : {libellePeriode(ind.derniere.periode, ind.frequence)}
          </span>
        )}
        {tendance && <span className={`plan-ind-tendance ${tendance.ton}`}>{tendance.texte}</span>}
        {ind.progression !== null && (
          <span className="small">{ind.progression} % du chemin vers la cible</span>
        )}
      </div>
      <Courbe indicateur={ind} />
      <div className="plan-ind-reglages">
        <label className="small">
          Cible
          <input
            className="input"
            inputMode="decimal"
            aria-label="Cible"
            defaultValue={ind.cible ?? ''}
            key={`cible-${ind.cible}`}
            onBlur={(e) => {
              const v = enNombre(e.target.value);
              if (v !== undefined && v !== ind.cible) regler({ cible: v });
            }}
          />
        </label>
        <label className="small">
          Valeur de départ
          <input
            className="input"
            inputMode="decimal"
            aria-label="Valeur de départ"
            defaultValue={ind.valeurDepart ?? ''}
            key={`depart-${ind.valeurDepart}`}
            onBlur={(e) => {
              const v = enNombre(e.target.value);
              if (v !== undefined && v !== ind.valeurDepart) regler({ valeurDepart: v });
            }}
          />
        </label>
        <label className="small">
          Sens souhaité
          <select
            className="input"
            aria-label="Sens souhaité"
            value={ind.sens}
            onChange={(e) => regler({ sens: e.target.value as 'hausse' | 'baisse' })}
          >
            <option value="hausse">Hausse</option>
            <option value="baisse">Baisse</option>
          </select>
        </label>
      </div>
      {recents.length > 0 && (
        <ul className="plan-ind-releves small">
          {recents.map((r) => (
            <li key={r.periode}>
              {`${libellePeriode(r.periode, ind.frequence)} : ${texteValeur(r.valeur, ind.unite)}`}
              {r.origine === 'manuel' && (
                <>
                  <span className="plan-ind-saisi">saisi</span>
                  <button
                    type="button"
                    className="btn"
                    aria-label={`Retirer le relevé de ${libellePeriode(r.periode, ind.frequence)}`}
                    onClick={() =>
                      void agir(() => supprimerReleveIndicateur(slug, planId, ind.id, r.periode))
                    }
                  >
                    Retirer
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="plan-ind-saisie">
        <input
          className="input"
          type="date"
          aria-label="Date du relevé"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        <input
          className="input"
          inputMode="decimal"
          aria-label="Valeur du relevé"
          placeholder="Valeur"
          value={valeur}
          onChange={(e) => setValeur(e.target.value)}
        />
        <button type="button" className="btn" onClick={saisir}>
          Saisir le relevé
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            if (window.confirm(`Supprimer l’indicateur « ${ind.libelle} » et ses relevés ?`))
              void agir(() => supprimerIndicateurPlan(slug, planId, ind.id));
          }}
        >
          Supprimer l’indicateur
        </button>
      </div>
    </div>
  );
}

function Ajout({
  catalogue,
  onAjouter,
}: {
  catalogue: FicheMesure[];
  onAjouter: (valeurs: Parameters<typeof creerIndicateurPlan>[2]) => Promise<void>;
}) {
  const [mesure, setMesure] = useState<MesureIndicateur | ''>('');
  const [libelle, setLibelle] = useState('');
  const [suggestion, setSuggestion] = useState('');
  const [frequence, setFrequence] = useState<FrequenceIndicateur>('mois');
  const [sens, setSens] = useState<'hausse' | 'baisse'>('hausse');
  const [unite, setUnite] = useState<UniteIndicateur>('nombre');
  const [cible, setCible] = useState('');
  const [depart, setDepart] = useState('');
  const fiche = catalogue.find((f) => f.mesure === mesure);

  const choisir = (valeur: MesureIndicateur | '') => {
    setMesure(valeur);
    const propose = catalogue.find((f) => f.mesure === valeur)?.libelle ?? '';
    // Le libellé proposé suit la mesure tant que Marc ne l'a pas écrit lui-même.
    if (libelle === '' || libelle === suggestion) setLibelle(propose);
    setSuggestion(propose);
  };
  const envoyer = (e: React.FormEvent) => {
    e.preventDefault();
    const c = enNombre(cible);
    const d = enNombre(depart);
    if (!mesure || !libelle.trim() || c === undefined || d === undefined) return;
    void onAjouter({
      libelle: libelle.trim(),
      mesure,
      ...(mesure === 'manuelle' ? { unite } : {}),
      frequence,
      sens,
      cible: c,
      valeurDepart: d,
    }).then(() => {
      setMesure('');
      setLibelle('');
      setSuggestion('');
      setCible('');
      setDepart('');
    });
  };

  return (
    <form
      className="panel plan-bloc plan-ind-ajout"
      aria-label="Ajouter un indicateur"
      onSubmit={envoyer}
    >
      <h4>Ajouter un indicateur</h4>
      <div className="plan-ind-champs">
        <label className="small">
          Mesure
          <select
            className="input"
            aria-label="Mesure"
            value={mesure}
            onChange={(e) => choisir(e.target.value as MesureIndicateur | '')}
          >
            <option value="">Choisir une mesure…</option>
            {catalogue.map((f) => (
              <option key={f.mesure} value={f.mesure}>
                {f.libelle}
              </option>
            ))}
            <option value="manuelle">Saisie manuelle (hors CRM)</option>
          </select>
        </label>
        <label className="small">
          Libellé
          <input
            className="input"
            aria-label="Libellé"
            value={libelle}
            onChange={(e) => setLibelle(e.target.value)}
          />
        </label>
        <label className="small">
          Fréquence
          <select
            className="input"
            aria-label="Fréquence"
            value={frequence}
            onChange={(e) => setFrequence(e.target.value as FrequenceIndicateur)}
          >
            <option value="semaine">Par semaine</option>
            <option value="mois">Par mois</option>
            <option value="trimestre">Par trimestre</option>
          </select>
        </label>
        <label className="small">
          Sens souhaité
          <select
            className="input"
            aria-label="Sens souhaité"
            value={sens}
            onChange={(e) => setSens(e.target.value as 'hausse' | 'baisse')}
          >
            <option value="hausse">Hausse</option>
            <option value="baisse">Baisse</option>
          </select>
        </label>
        {mesure === 'manuelle' && (
          <label className="small">
            Unité
            <select
              className="input"
              aria-label="Unité"
              value={unite}
              onChange={(e) => setUnite(e.target.value as UniteIndicateur)}
            >
              <option value="nombre">Nombre</option>
              <option value="euros">Euros</option>
              <option value="pourcent">Pourcentage</option>
            </select>
          </label>
        )}
        <label className="small">
          Cible
          <input
            className="input"
            inputMode="decimal"
            aria-label="Cible"
            value={cible}
            onChange={(e) => setCible(e.target.value)}
          />
        </label>
        <label className="small">
          Valeur de départ
          <input
            className="input"
            inputMode="decimal"
            aria-label="Valeur de départ"
            value={depart}
            onChange={(e) => setDepart(e.target.value)}
          />
        </label>
      </div>
      {fiche && <p className="small muted">{fiche.description}</p>}
      {mesure === 'manuelle' && (
        <p className="small muted">
          Pour un chiffre hors CRM : vous saisissez vous-même chaque relevé.
        </p>
      )}
      <button type="submit" className="btn">
        Ajouter l’indicateur
      </button>
    </form>
  );
}

// Ce que le plan suit : mesures relevées toutes seules sur le CRM de l'espace (ou chiffres saisis),
// avec courbe, cible et tendance.
export function Indicateurs({
  slug,
  id,
  statut,
  onErreur,
}: {
  slug: string;
  id: string;
  statut: StatutPlan;
  onErreur: (message: string) => void;
}) {
  const [donnees, setDonnees] = useState<IndicateursPlan | null>(null);
  const [rafraichir, setRafraichir] = useState(0);

  useEffect(() => {
    let vivant = true;
    fetchIndicateursPlan(slug, id)
      .then((d) => {
        if (vivant) setDonnees(d);
      })
      .catch((e: unknown) => onErreur(messageErreur(e)));
    return () => {
      vivant = false;
    };
  }, [slug, id, rafraichir]);

  const agir: Agir = async (appel) => {
    try {
      await appel();
      setRafraichir((n) => n + 1);
    } catch (e) {
      onErreur(messageErreur(e));
    }
  };
  const peutReleve = statut === 'valide' || statut === 'actif';
  if (!donnees) return null;

  return (
    <div className="plan-indicateurs">
      <section className="panel plan-bloc">
        <h3>Indicateurs</h3>
        <p className="small muted">
          Les mesures du catalogue se relèvent toutes seules sur le CRM de cet espace, à la
          fréquence choisie. Une saisie à la main reste possible pour un chiffre hors CRM.
        </p>
        {peutReleve ? (
          <button
            type="button"
            className="btn"
            onClick={() =>
              void agir(async () => {
                setDonnees(await releverIndicateursPlan(slug, id));
              })
            }
          >
            Mettre à jour maintenant
          </button>
        ) : (
          <p className="small muted">
            {statut === 'clos'
              ? 'Le plan est clos : plus de relevé automatique.'
              : 'Les relevés automatiques démarrent à la validation du plan.'}
          </p>
        )}
        {donnees.indicateurs.length === 0 && (
          <p className="small muted">Aucun indicateur pour l’instant.</p>
        )}
      </section>
      {donnees.indicateurs.map((ind) => (
        <CarteIndicateur
          key={ind.id}
          slug={slug}
          planId={id}
          indicateur={ind}
          catalogue={donnees.catalogue}
          agir={agir}
        />
      ))}
      <Ajout
        catalogue={donnees.catalogue}
        onAjouter={(valeurs) => agir(() => creerIndicateurPlan(slug, id, valeurs))}
      />
    </div>
  );
}
