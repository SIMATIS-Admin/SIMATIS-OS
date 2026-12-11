import { useEffect, useRef, useState } from 'react';
import {
  fetchProjectionAnnee,
  type MoisProjectionGestion,
  type ProjectionAnneeGestion,
} from '../../api.js';
import { eurCents, libelleMois } from '../../gestion.js';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Ce que le plan envoie pour projeter l'année : la rémunération essayée à l'écran et le plan tel qu'il est saisi.
export type EntreeProjection = Parameters<typeof fetchProjectionAnnee>[1];

const somme = (mois: MoisProjectionGestion[], f: (m: MoisProjectionGestion) => number) =>
  mois.reduce((t, m) => t + f(m), 0);

// La courbe de la trésorerie de fin de mois, en SVG fait main comme celle de l'onglet Trésorerie : la ligne
// de zéro, et le seuil d'alerte quand il est réglé.
function Courbe({ projection }: { projection: ProjectionAnneeGestion }) {
  const valeurs = projection.mois.map((m) => m.tresorerieFinCents);
  if (valeurs.some((v) => v == null)) return null;
  const points = valeurs as number[];
  const L = 640;
  const H = 170;
  const marge = 14;
  const bas = Math.min(0, ...points, projection.seuilCents ?? 0);
  const haut = Math.max(0, ...points, projection.seuilCents ?? 0);
  const etendue = haut - bas || 1;
  const x = (i: number) => marge + (i * (L - 2 * marge)) / Math.max(1, points.length - 1);
  const y = (v: number) => H - marge - ((v - bas) * (H - 2 * marge)) / etendue;
  return (
    <svg
      className="g-courbe"
      viewBox={`0 0 ${L} ${H}`}
      role="img"
      aria-label={`Trésorerie de fin de mois, de ${libelleMois(projection.mois[0]!.mois)} à ${libelleMois(projection.mois.at(-1)!.mois)}`}
    >
      <line className="g-courbe-zero" x1={marge} x2={L - marge} y1={y(0)} y2={y(0)} />
      {projection.seuilCents != null && (
        <line
          className="g-courbe-seuil"
          x1={marge}
          x2={L - marge}
          y1={y(projection.seuilCents)}
          y2={y(projection.seuilCents)}
        />
      )}
      <polyline
        className="g-courbe-ligne"
        fill="none"
        points={points.map((v, i) => `${x(i)},${y(v)}`).join(' ')}
      />
      {points.map((v, i) => (
        <circle
          key={projection.mois[i]!.mois}
          className={projection.mois[i]!.souSeuil ? 'g-courbe-point rouge' : 'g-courbe-point'}
          cx={x(i)}
          cy={y(v)}
          r={3}
        />
      ))}
    </svg>
  );
}

// Étape 5 du plan : les douze mois de l'année, le résultat estimé, l'impôt à mettre de côté et la
// trésorerie. Le calcul vient du serveur, avec la rémunération et les hypothèses essayées à l'écran.
export function GestionPlanAnnee({
  slug,
  annee,
  entree,
  version,
  tresorerieDepart,
  onTresorerieDepart,
  rembourser,
  onRembourser,
}: {
  slug: string;
  annee: number;
  // null tant qu'un champ de rémunération est invalide : la projection affichée reste celle d'avant.
  entree: EntreeProjection | null;
  // Augmente quand Gestion a changé : la projection est recalculée.
  version: number;
  tresorerieDepart: string;
  onTresorerieDepart: (saisie: string) => void;
  rembourser: boolean;
  onRembourser: (valeur: boolean) => void;
}) {
  const [projection, setProjection] = useState<ProjectionAnneeGestion | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const sequence = useRef(0);
  const cle = JSON.stringify(entree);

  useEffect(() => {
    if (!entree) return;
    const numero = ++sequence.current;
    const minuteur = setTimeout(() => {
      fetchProjectionAnnee(slug, entree)
        .then((p) => {
          if (numero !== sequence.current) return;
          setProjection(p);
          setErreur(null);
        })
        .catch((e) => numero === sequence.current && setErreur(message(e)));
    }, 300);
    return () => clearTimeout(minuteur);
    // `cle` résume `entree` : le calcul ne repart que si ce qui est saisi change.
  }, [slug, cle, version]);

  const p = projection;
  return (
    <div className="panel">
      <div className="panel-h">
        <h2>5. Votre année {annee}</h2>
        <span className="small muted">douze mois, avec les valeurs saisies ci-dessus</span>
      </div>
      <div className="panel-b">
        <div className="g-champs2">
          <label className="field">
            <span>Trésorerie au 1er janvier (€)</span>
            <input
              className="input num"
              inputMode="decimal"
              aria-label="Trésorerie au 1er janvier (€)"
              placeholder="provisoire : à confirmer avec la clôture"
              value={tresorerieDepart}
              onChange={(e) => onTresorerieDepart(e.target.value)}
            />
          </label>
          <label className="field">
            <input
              type="checkbox"
              checked={rembourser}
              onChange={(e) => onRembourser(e.target.checked)}
            />{' '}
            Je me fais rembourser mes frais chaque mois
          </label>
        </div>
        {!rembourser && (
          <p className="small muted">
            Sans remboursement, ces frais restent dans la société et deviennent une somme qu’elle
            vous doit.
          </p>
        )}
        {erreur && (
          <div className="alert red" role="alert">
            {erreur}
          </div>
        )}
        {!p ? (
          !erreur && <p className="muted">Calcul de l’année en cours…</p>
        ) : (
          <>
            <div className="g-annuel">
              <p>
                Résultat estimé de l’année :{' '}
                <b data-testid="resultat-annuel">{eurCents(p.resultatCents)}</b>
              </p>
              <p>
                Impôt sur les sociétés estimé :{' '}
                <b data-testid="impot-annuel">{eurCents(p.impotCents)}</b>
                <span className="small muted">
                  {' '}
                  (15 % jusqu’à 42 500 €, 25 % au-delà), à mettre de côté pour mai {annee + 1}
                </span>
              </p>
              {p.tresorerieFinCents == null ? (
                <p className="small muted">
                  Renseignez la trésorerie au 1er janvier pour voir la trésorerie mois par mois.
                </p>
              ) : (
                <>
                  <p>
                    Trésorerie de fin d’année :{' '}
                    <b data-testid="tresorerie-fin-annee">{eurCents(p.tresorerieFinCents)}</b>
                  </p>
                  <p>
                    Une fois l’impôt mis de côté :{' '}
                    <b data-testid="tresorerie-apres-impot">
                      {eurCents(p.tresorerieFinApresIsCents ?? 0)}
                    </b>
                  </p>
                </>
              )}
              {p.soldeDuAssocieCents > 0 && (
                <p>
                  Frais avancés que la société vous doit :{' '}
                  <b data-testid="solde-du-associe">{eurCents(p.soldeDuAssocieCents)}</b>
                </p>
              )}
              {p.premierMoisSousSeuil && (
                <p className="alert red" role="status">
                  La trésorerie passe sous le seuil d’alerte dès{' '}
                  {libelleMois(p.premierMoisSousSeuil)}.
                </p>
              )}
            </div>
            <Courbe projection={p} />
            <div className="g-table-defile">
              <table className="g-table-plan g-annee" aria-label={`Les douze mois de ${annee}`}>
                <thead>
                  <tr>
                    <th scope="col">Mois</th>
                    <th scope="col" className="num">
                      Encaissé HT
                    </th>
                    <th scope="col" className="num">
                      Frais société
                    </th>
                    <th scope="col" className="num">
                      Frais reversés
                    </th>
                    <th scope="col" className="num">
                      Rémunération nette
                    </th>
                    <th scope="col" className="num">
                      URSSAF
                    </th>
                    <th scope="col" className="num">
                      Reste du mois
                    </th>
                    <th scope="col" className="num">
                      Trésorerie fin de mois
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {p.mois.map((m) => (
                    <tr key={m.mois} className={m.souSeuil ? 'g-sous-seuil' : undefined}>
                      <th scope="row">{libelleMois(m.mois)}</th>
                      <td className="num">{eurCents(m.encaisseHtCents)}</td>
                      <td className="num">{eurCents(m.fraisSocieteHtCents)}</td>
                      <td className="num">{eurCents(m.fraisRemboursesCents)}</td>
                      <td className="num">{eurCents(m.netCents)}</td>
                      <td className="num">{eurCents(m.urssafCents)}</td>
                      <td className="num">{eurCents(m.resteCents)}</td>
                      <td className="num">
                        {m.tresorerieFinCents == null ? '—' : eurCents(m.tresorerieFinCents)}
                        {m.souSeuil && <div className="small">Sous le seuil</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">Année</th>
                    <td className="num">{eurCents(somme(p.mois, (m) => m.encaisseHtCents))}</td>
                    <td className="num">{eurCents(somme(p.mois, (m) => m.fraisSocieteHtCents))}</td>
                    <td className="num">
                      {eurCents(somme(p.mois, (m) => m.fraisRemboursesCents))}
                    </td>
                    <td className="num">{eurCents(somme(p.mois, (m) => m.netCents))}</td>
                    <td className="num">{eurCents(somme(p.mois, (m) => m.urssafCents))}</td>
                    <td className="num">{eurCents(p.resultatCents)}</td>
                    <td className="num">—</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <ul className="small muted">
              {p.avertissements.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
