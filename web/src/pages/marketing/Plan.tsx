import { useCallback, useEffect, useState } from 'react';
import {
  adopterPlanMarketing,
  ecarterPlanMarketing,
  fetchMarketing,
  preparerMarketing,
  sauverPlanMarketing,
  type PlanMarketing,
  type ThemeMarketing,
  type VueMarketing,
} from '../../api.js';
import { dernierJour, JOURS, moisDepuis, nomMois } from '../../marketing.js';

const SUIVI_MS = 5000;

const planNeuf = (aujourdhui: string): PlanMarketing => {
  const mois = moisDepuis(aujourdhui);
  return {
    cible: '',
    objectif: '',
    debut: `${mois[0]}-01`,
    fin: dernierJour(mois[2] ?? aujourdhui.slice(0, 7)),
    themes: [{ nom: '', message: '', jour: 1, mois }],
  };
};

// Les trois mois du plan, plus ceux que ses thèmes citent déjà.
const colonnes = (p: PlanMarketing) =>
  [...new Set([...moisDepuis(p.debut), ...p.themes.flatMap((t) => t.mois)])].sort();

export function Plan({ slug }: { slug: string }) {
  const [vue, setVue] = useState<VueMarketing>();
  // La saisie en cours ; absente, l'écran montre le plan enregistré.
  const [saisie, setSaisie] = useState<PlanMarketing | null>(null);
  const [erreur, setErreur] = useState('');
  const [enregistre, setEnregistre] = useState(false);

  const charger = useCallback(
    () =>
      fetchMarketing(slug).then(setVue, (e: Error) => {
        setErreur(e.message);
      }),
    [slug],
  );
  useEffect(() => void charger(), [charger]);
  const attend = !!vue?.enPreparation;
  useEffect(() => {
    if (!attend) return;
    const minuterie = setInterval(() => void charger(), SUIVI_MS);
    return () => clearInterval(minuterie);
  }, [attend, charger]);

  const agir = async (action: () => Promise<unknown>) => {
    setErreur('');
    setEnregistre(false);
    try {
      await action();
      await charger();
      return true;
    } catch (e) {
      setErreur((e as Error).message);
      return false;
    }
  };

  if (!vue) return <p className="empty">{erreur || 'Chargement…'}</p>;

  const plan = saisie ?? vue.plan ?? planNeuf(vue.aujourdhui);
  const mois = colonnes(plan);
  const poser = (change: Partial<PlanMarketing>) => {
    setEnregistre(false);
    setSaisie({ ...plan, ...change });
  };
  const theme = (n: number, change: Partial<ThemeMarketing>) =>
    poser({ themes: plan.themes.map((t, i) => (i === n ? { ...t, ...change } : t)) });

  const enregistrer = async () => {
    if (plan.themes.some((t) => !t.nom.trim())) return setErreur('Chaque thème a besoin d’un nom.');
    if (await agir(() => sauverPlanMarketing(slug, plan))) {
      setSaisie(null);
      setEnregistre(true);
    }
  };

  return (
    <div className="mkt">
      <div className="mkt-tete">
        <h2>Plan de communication</h2>
        <button
          className="btn primary"
          disabled={vue.enPreparation}
          onClick={() => void agir(() => preparerMarketing(slug, { plan: true }))}
        >
          Revoir le plan avec Claude
        </button>
      </div>
      {erreur && (
        <p className="mkt-erreur" role="alert">
          {erreur}
        </p>
      )}
      {vue.enPreparation && <p className="mkt-info">Claude travaille…</p>}
      {vue.planEchu && <p className="mkt-erreur">La période est terminée : revoyez le plan.</p>}

      {vue.brouillon && (
        <section className="panel mkt-propose" aria-label="Plan proposé par Claude">
          <div className="panel-b">
            <h3>Plan proposé par Claude</h3>
            <p>
              <b>{vue.brouillon.cible}</b>
            </p>
            <p>{vue.brouillon.objectif}</p>
            <ul>
              {vue.brouillon.themes.map((t) => (
                <li key={t.nom}>
                  <b>{t.nom}</b> ({JOURS[t.jour - 1]}) : {t.message}
                </li>
              ))}
            </ul>
            <div className="mkt-actions">
              <button
                className="btn go"
                onClick={() =>
                  void agir(() => adopterPlanMarketing(slug)).then((ok) => ok && setSaisie(null))
                }
              >
                Adopter
              </button>
              <button
                className="btn sm"
                onClick={() => void agir(() => ecarterPlanMarketing(slug))}
              >
                Écarter
              </button>
            </div>
          </div>
        </section>
      )}

      <div className="panel">
        <div className="panel-b">
          <label className="mkt-champ">
            Cible
            <input value={plan.cible} onChange={(e) => poser({ cible: e.target.value })} />
          </label>
          <label className="mkt-champ">
            Objectif
            <input value={plan.objectif} onChange={(e) => poser({ objectif: e.target.value })} />
          </label>
          <div className="mkt-actions">
            <label className="mkt-champ">
              Début
              <input
                type="date"
                value={plan.debut}
                onChange={(e) => e.target.value && poser({ debut: e.target.value })}
              />
            </label>
            <label className="mkt-champ">
              Fin
              <input
                type="date"
                value={plan.fin}
                onChange={(e) => e.target.value && poser({ fin: e.target.value })}
              />
            </label>
          </div>

          {plan.themes.map((t, n) => (
            <fieldset key={n} className="mkt-theme">
              <legend>Thème {n + 1}</legend>
              <input
                aria-label={`Nom du thème ${n + 1}`}
                placeholder="Nom"
                maxLength={80}
                value={t.nom}
                onChange={(e) => theme(n, { nom: e.target.value })}
              />
              <input
                aria-label={`Message du thème ${n + 1}`}
                placeholder="Ce qu’on veut faire comprendre"
                maxLength={300}
                value={t.message}
                onChange={(e) => theme(n, { message: e.target.value })}
              />
              <select
                aria-label={`Jour du thème ${n + 1}`}
                value={t.jour}
                onChange={(e) => theme(n, { jour: Number(e.target.value) })}
              >
                {JOURS.map((j, i) => (
                  <option key={j} value={i + 1}>
                    {j}
                  </option>
                ))}
              </select>
              {mois.map((m) => (
                <label key={m} className="check">
                  <input
                    type="checkbox"
                    aria-label={`Thème ${n + 1}, ${nomMois(m)}`}
                    checked={t.mois.includes(m)}
                    onChange={(e) =>
                      theme(n, {
                        mois: e.target.checked
                          ? [...t.mois, m].sort()
                          : t.mois.filter((x) => x !== m),
                      })
                    }
                  />
                  {nomMois(m)}
                </label>
              ))}
              {plan.themes.length > 1 && (
                <button
                  className="btn ghost sm"
                  onClick={() => poser({ themes: plan.themes.filter((_, i) => i !== n) })}
                >
                  Retirer
                </button>
              )}
            </fieldset>
          ))}

          <div className="mkt-actions">
            {plan.themes.length < 12 && (
              <button
                className="btn sm"
                onClick={() =>
                  poser({
                    themes: [
                      ...plan.themes,
                      { nom: '', message: '', jour: 1, mois: moisDepuis(plan.debut) },
                    ],
                  })
                }
              >
                Ajouter un thème
              </button>
            )}
            <button className="btn primary" onClick={() => void enregistrer()}>
              Enregistrer le plan
            </button>
            {enregistre && <span className="mkt-info">Plan enregistré.</span>}
          </div>
        </div>
      </div>
    </div>
  );
}
