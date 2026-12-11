import { useEffect, useRef, useState } from 'react';
import { fetchPlacements, type PlacementGestion } from '../../api.js';
import { eurCents, libelleMois } from '../../gestion.js';
import type { EntreeProjection } from './GestionPlanAnnee.js';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Une dépense telle qu'elle se saisit : tout en texte, validé quand le plan est envoyé ou enregistré.
export type DepenseSaisie = {
  id: string;
  libelle: string;
  montant: string;
  versements: string;
  // Vide tant que la dépense n'est pas placée dans l'année.
  moisPremier: string;
};

const NB_VERSEMENTS = Array.from({ length: 12 }, (_, i) => i + 1);

// Étape 6 du plan : pour une grosse dépense, le premier mois où la payer ne fait pas passer la trésorerie
// sous le seuil d'alerte. Le calcul vient du serveur, sur la projection de l'année sans cette dépense.
export function GestionPlanPlacement({
  slug,
  entree,
  version,
  depenses,
  onChange,
}: {
  slug: string;
  // null tant qu'un champ de rémunération est invalide : les verdicts affichés restent ceux d'avant.
  entree: EntreeProjection | null;
  // Augmente quand Gestion a changé : les verdicts sont recalculés.
  version: number;
  depenses: DepenseSaisie[];
  onChange: (depenses: DepenseSaisie[]) => void;
}) {
  const [verdicts, setVerdicts] = useState<Record<string, PlacementGestion>>({});
  const [erreur, setErreur] = useState<string | null>(null);
  const sequence = useRef(0);
  const cle = JSON.stringify(entree);
  const aCalculer = (entree?.plan.depensesAPlacer.length ?? 0) > 0;

  useEffect(() => {
    if (!entree || !aCalculer) return;
    const numero = ++sequence.current;
    const minuteur = setTimeout(() => {
      fetchPlacements(slug, entree)
        .then((r) => {
          if (numero !== sequence.current) return;
          setVerdicts(Object.fromEntries(r.placements.map((p) => [p.depenseId, p])));
          setErreur(null);
        })
        .catch((e) => numero === sequence.current && setErreur(message(e)));
    }, 300);
    return () => clearTimeout(minuteur);
    // `cle` résume `entree` : le calcul ne repart que si ce qui est saisi change.
  }, [slug, cle, version]);

  const maj = (i: number, patch: Partial<DepenseSaisie>) =>
    onChange(depenses.map((d, j) => (j === i ? { ...d, ...patch } : d)));

  return (
    <div className="panel">
      <div className="panel-h">
        <h2>6. Quand payer une grosse dépense ?</h2>
        <span className="small muted">
          le premier mois où elle ne fait pas passer la trésorerie sous le seuil
        </span>
      </div>
      <div className="panel-b">
        <p className="small muted">
          Montant hors taxes, payé en une ou plusieurs mensualités consécutives. Une dépense placée
          est comptée dans « Votre année » ; une dépense non placée reste une simple question.
        </p>
        {erreur && (
          <div className="alert red" role="alert" data-testid="erreur-placement">
            {erreur}
          </div>
        )}
        {depenses.map((d, i) => {
          const p = verdicts[d.id];
          return (
            <div className="g-depense" key={d.id}>
              <div className="g-champs2">
                <label className="field">
                  <span>Dépense</span>
                  <input
                    className="input"
                    aria-label="Libellé de la dépense à placer"
                    value={d.libelle}
                    onChange={(e) => maj(i, { libelle: e.target.value })}
                  />
                </label>
                <label className="field">
                  <span>Montant HT (€)</span>
                  <input
                    className="input num"
                    inputMode="decimal"
                    aria-label="Montant HT de la dépense à placer (€)"
                    value={d.montant}
                    onChange={(e) => maj(i, { montant: e.target.value })}
                  />
                </label>
                <label className="field">
                  <span>Payée</span>
                  <select
                    className="input"
                    aria-label="Nombre de versements de la dépense à placer"
                    value={d.versements}
                    onChange={(e) => maj(i, { versements: e.target.value })}
                  >
                    {NB_VERSEMENTS.map((n) => (
                      <option key={n} value={n}>
                        en {n} fois
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="btn sm"
                  type="button"
                  aria-label="Retirer la dépense à placer"
                  onClick={() => onChange(depenses.filter((_, j) => j !== i))}
                >
                  Retirer
                </button>
              </div>
              {d.moisPremier && (
                <p className="g-placee">
                  Placée en {libelleMois(d.moisPremier)} : comptée dans « Votre année ».{' '}
                  <button
                    className="btn sm"
                    type="button"
                    onClick={() => maj(i, { moisPremier: '' })}
                  >
                    Ne plus compter dans l’année
                  </button>
                </p>
              )}
              {p &&
                (!p.tresorerieConnue ? (
                  <p className="small muted">
                    Sans trésorerie de départ (étape 5), impossible de dire quand payer : saisissez
                    la trésorerie au 1er janvier plus haut.
                  </p>
                ) : (
                  <>
                    <p data-testid="verdict-placement" className="g-placement-verdict">
                      {p.premierMoisQuiPasse ? (
                        <>
                          Premier mois qui passe : <b>{libelleMois(p.premierMoisQuiPasse)}</b>. À
                          partir de là, la trésorerie reste au moins au seuil toute l’année.
                        </>
                      ) : (
                        <>
                          <b>Aucun mois ne convient</b> : la trésorerie passerait sous le seuil
                          quelle que soit la date.
                          {p.baseSousSeuilEn &&
                            ` Même sans cette dépense, elle passe déjà sous le seuil dès ${libelleMois(p.baseSousSeuilEn)}.`}
                        </>
                      )}
                    </p>
                    <p className="small muted" data-testid="seuil-placement">
                      {p.seuilParDefaut
                        ? 'Aucun seuil d’alerte réglé en montant : le zéro sert de seuil.'
                        : `Trésorerie comparée au seuil d’alerte de ${eurCents(p.seuilCents)}.`}{' '}
                      Seuls les mois où tous les versements tiennent dans l’année sont proposés.
                    </p>
                    <div className="g-table-defile">
                      <table
                        className="g-table-plan g-annee g-placement"
                        aria-label={`Mois de début possibles pour ${d.libelle}`}
                      >
                        <thead>
                          <tr>
                            <th>Premier versement</th>
                            <th className="num">Trésorerie la plus basse</th>
                            <th>Verdict</th>
                            <th />
                          </tr>
                        </thead>
                        <tbody>
                          {p.candidats.map((c) => (
                            <tr
                              key={c.moisPremier}
                              className={
                                c.moisPremier === p.premierMoisQuiPasse
                                  ? 'g-premier'
                                  : c.passe
                                    ? undefined
                                    : 'g-sous-seuil'
                              }
                            >
                              <td>{libelleMois(c.moisPremier)}</td>
                              <td className="num">
                                {eurCents(c.tresorerieMinCents)}{' '}
                                <span className="small muted">
                                  en {libelleMois(c.moisDuMinimum)}
                                </span>
                              </td>
                              <td>{c.passe ? 'Passe' : 'Passe sous le seuil'}</td>
                              <td>
                                {d.moisPremier === c.moisPremier ? (
                                  <span className="small muted">Placée</span>
                                ) : (
                                  <button
                                    className="btn sm"
                                    type="button"
                                    aria-label={`Placer ${d.libelle} en ${libelleMois(c.moisPremier)}`}
                                    onClick={() => maj(i, { moisPremier: c.moisPremier })}
                                  >
                                    Placer
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                ))}
            </div>
          );
        })}
        <button
          className="btn sm"
          type="button"
          onClick={() =>
            onChange([
              ...depenses,
              {
                id: crypto.randomUUID(),
                libelle: '',
                montant: '',
                versements: '1',
                moisPremier: '',
              },
            ])
          }
        >
          Ajouter une dépense à placer
        </button>
      </div>
    </div>
  );
}
