import { useEffect, useRef, useState } from 'react';
import {
  fetchCascade,
  fetchPlanRemuneration,
  savePlanRemuneration,
  type CascadeMois,
  type PlanCompletGestion,
} from '../../api.js';
import { aujourdhui, eurCents, libelleMois } from '../../gestion.js';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
// « 1 800 » ou « 12,5 » → centimes ; contrairement à `versCents`, zéro est un montant valide.
const centimes = (saisie: string): number | null => {
  if (!saisie.trim()) return null;
  const n = Number(saisie.replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};
const euros = (cents: number) => String(cents / 100).replace('.', ',');
const nombre = (saisie: string): number | null => {
  const n = Number(saisie.replace(',', '.'));
  return saisie.trim() && Number.isFinite(n) ? n : null;
};

type Saisie = { actif: boolean; net: string; taux: string; minimum: string };
type LigneTrajet = { lieuId: string; nb: string; depuis: string; peage: string; refacture: string };
type LigneAbonnement = { id: string; libelle: string; montant: string; depuis: string };

const saisieDe = (d: PlanCompletGestion): Saisie => {
  const r = d.remuneration ?? d.remunerationParDefaut;
  return {
    // Tant que rien n'est enregistré, la rémunération reste décochée : ce n'est qu'une proposition.
    actif: d.remuneration?.actif ?? false,
    net: euros(r.netMensuelCents),
    taux: String(r.tauxCotisations).replace('.', ','),
    minimum: euros(r.minimumAnnuelCents),
  };
};

// Plan de rémunération : combien arrive sur le compte perso, et ce qui reste à la société, pour un mois.
// Le curseur et l'encaissé forcé recalculent sans rien enregistrer ; « Enregistrer » garde la rémunération
// (que la trésorerie projette aussi) et les hypothèses du plan.
export function GestionPlan({ slug }: { slug: string }) {
  const [donnees, setDonnees] = useState<PlanCompletGestion | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enregistre, setEnregistre] = useState(false);
  const [mois, setMois] = useState('');
  const [saisie, setSaisie] = useState<Saisie>({ actif: false, net: '', taux: '', minimum: '' });
  const [trajets, setTrajets] = useState<LigneTrajet[]>([]);
  const [abonnements, setAbonnements] = useState<LigneAbonnement[]>([]);
  const [encaisse, setEncaisse] = useState('');
  const [cascade, setCascade] = useState<CascadeMois | null>(null);

  const appliquer = (d: PlanCompletGestion) => {
    setDonnees(d);
    setSaisie(saisieDe(d));
    setTrajets(
      d.plan.trajets.map((t) => ({
        lieuId: t.lieuId,
        nb: String(t.allersRetoursParMois),
        depuis: t.depuis,
        peage: euros(t.peageCents),
        refacture: euros(t.refactureHtCents),
      })),
    );
    setAbonnements(
      d.plan.abonnements.map((a) => ({
        id: a.id,
        libelle: a.libelle,
        montant: euros(a.montantMensuelHtCents),
        depuis: a.depuis,
      })),
    );
  };

  useEffect(() => {
    let courant = true;
    fetchPlanRemuneration(slug)
      .then((d) => {
        if (!courant) return;
        appliquer(d);
        const jour = aujourdhui();
        setMois(jour.startsWith(String(d.plan.annee)) ? jour.slice(0, 7) : `${d.plan.annee}-01`);
      })
      .catch((e) => courant && setErreur(message(e)));
    return () => {
      courant = false;
    };
  }, [slug]);

  // Chaque calcul porte un numéro : une réponse dépassée par une plus récente est jetée.
  const sequence = useRef(0);
  useEffect(() => {
    if (!donnees || !mois) return;
    const net = centimes(saisie.net);
    const minimum = centimes(saisie.minimum);
    const taux = nombre(saisie.taux);
    if (net == null || minimum == null || taux == null || taux < 0 || taux > 100) return;
    const forcee = centimes(encaisse);
    const numero = ++sequence.current;
    const minuteur = setTimeout(() => {
      fetchCascade(slug, mois, {
        netCents: net,
        tauxCotisations: taux,
        minimumAnnuelCents: minimum,
        // La cascade montre toujours ce qui est saisi : la case ne règle que la trésorerie.
        actif: true,
        encaisseCents: forcee ?? undefined,
      })
        .then((c) => {
          if (numero !== sequence.current) return;
          setCascade(c);
          setErreur(null);
        })
        .catch((e) => numero === sequence.current && setErreur(message(e)));
    }, 200);
    return () => clearTimeout(minuteur);
  }, [slug, donnees, mois, saisie, encaisse]);

  const enregistrer = async () => {
    if (!donnees) return;
    const net = centimes(saisie.net);
    const minimum = centimes(saisie.minimum);
    const taux = nombre(saisie.taux);
    if (net == null || minimum == null)
      return setErreur(
        'Rémunération : indiquez le net mensuel et le minimum annuel (0 est permis).',
      );
    if (taux == null || taux < 0 || taux > 100)
      return setErreur('Les cotisations sont un pourcentage du net, entre 0 et 100.');
    const lignesTrajets = [];
    for (const t of trajets) {
      const nb = Number(t.nb);
      const peage = t.peage.trim() ? centimes(t.peage) : 0;
      const refacture = t.refacture.trim() ? centimes(t.refacture) : 0;
      if (
        !t.lieuId ||
        !Number.isInteger(nb) ||
        nb < 1 ||
        nb > 31 ||
        peage == null ||
        refacture == null
      )
        return setErreur(
          'Trajet type : choisissez un lieu, un nombre d’aller-retours de 1 à 31 et des montants valides.',
        );
      lignesTrajets.push({
        lieuId: t.lieuId,
        allersRetoursParMois: nb,
        depuis: t.depuis,
        peageCents: peage,
        refactureHtCents: refacture,
      });
    }
    const lignesAbonnements = [];
    for (const a of abonnements) {
      const montant = centimes(a.montant);
      if (!a.libelle.trim() || montant == null)
        return setErreur('Abonnement « si je signe » : indiquez un libellé et un montant mensuel.');
      lignesAbonnements.push({
        id: a.id,
        libelle: a.libelle.trim(),
        montantMensuelHtCents: montant,
        depuis: a.depuis,
      });
    }
    // Rien d'enregistré et rien de coché : on n'invente pas une rémunération à zéro.
    const remuneration =
      !saisie.actif && net === 0 && !donnees.remuneration
        ? null
        : {
            actif: saisie.actif,
            netMensuelCents: net,
            tauxCotisations: taux,
            minimumAnnuelCents: minimum,
            paliers: donnees.remuneration?.paliers ?? [],
          };
    try {
      const d = await savePlanRemuneration(slug, {
        plan: { annee: donnees.plan.annee, trajets: lignesTrajets, abonnements: lignesAbonnements },
        remuneration,
      });
      appliquer(d);
      setErreur(null);
      setEnregistre(true);
    } catch (e) {
      setErreur(message(e));
    }
  };

  if (!donnees)
    return erreur ? (
      <div className="alert red" role="alert">
        {erreur}
      </div>
    ) : (
      <p className="muted">Chargement du plan…</p>
    );

  const modifier = (patch: Partial<Saisie>) => {
    setSaisie({ ...saisie, ...patch });
    setEnregistre(false);
  };
  const netEuros = Math.max(0, Math.min(5000, Number(saisie.net.replace(',', '.')) || 0));
  const marches = cascade
    ? [
        { cle: 'encaisse', libelle: 'Encaissé (HT)', cents: cascade.encaisseHtCents, entree: true },
        { cle: 'frais', libelle: 'Frais de la société (HT)', cents: cascade.fraisSocieteHtCents },
        {
          cle: 'ik',
          libelle: 'Indemnités kilométriques',
          cents: cascade.fraisRembourses.ikCents,
        },
        {
          cle: 'peages',
          libelle: 'Péages prévus',
          cents: cascade.fraisRembourses.peagesPrevusCents,
        },
        {
          cle: 'avances',
          libelle: 'Loyer et frais avancés',
          cents: cascade.fraisRembourses.fraisAvancesCents,
        },
        { cle: 'net', libelle: 'Rémunération nette', cents: cascade.netCents },
        { cle: 'urssaf', libelle: 'Cotisations URSSAF', cents: cascade.urssafCents },
      ]
    : [];
  const echelle = cascade
    ? Math.max(
        cascade.encaisseHtCents,
        cascade.fraisSocieteHtCents +
          cascade.fraisRembourses.totalCents +
          cascade.netCents +
          cascade.urssafCents,
        Math.abs(cascade.resteSocieteCents),
        1,
      )
    : 1;
  const largeur = (cents: number) => `${Math.round((Math.abs(cents) / echelle) * 100)}%`;
  const premier = `${donnees.plan.annee}-01`;
  const dernier = `${donnees.plan.annee}-12`;

  return (
    <div>
      {erreur && (
        <div className="alert red" role="alert">
          {erreur}
        </div>
      )}
      <div className="g-plan">
        <div className="panel">
          <div className="panel-h">
            <h2>Ma rémunération</h2>
          </div>
          <div className="panel-b">
            <label>
              <input
                type="checkbox"
                checked={saisie.actif}
                onChange={(e) => modifier({ actif: e.target.checked })}
              />{' '}
              Compter cette rémunération dans la trésorerie (enregistré avec le plan)
            </label>
            <div className="g-curseur">
              <input
                type="range"
                min={0}
                max={5000}
                step={50}
                aria-label="Rémunération nette mensuelle (€)"
                value={netEuros}
                onChange={(e) => modifier({ net: e.target.value })}
              />
              <input
                className="input num"
                inputMode="decimal"
                aria-label="Montant de la rémunération nette (€)"
                value={saisie.net}
                onChange={(e) => modifier({ net: e.target.value })}
              />
              <span className="small muted">€ nets par mois</span>
            </div>
            <div className="g-champs2">
              <label className="field">
                <span>Cotisations (% du net)</span>
                <input
                  className="input num"
                  inputMode="decimal"
                  aria-label="Cotisations (% du net)"
                  value={saisie.taux}
                  onChange={(e) => modifier({ taux: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Minimum annuel (€)</span>
                <input
                  className="input num"
                  inputMode="decimal"
                  aria-label="Minimum annuel de cotisations (€)"
                  value={saisie.minimum}
                  onChange={(e) => modifier({ minimum: e.target.value })}
                />
              </label>
            </div>
            <p className="small muted">
              Valeurs proposées, une estimation à faire confirmer par votre comptable : les
              cotisations d’un gérant sont dues même à zéro rémunération (le minimum annuel, étalé
              sur douze mois).
            </p>
          </div>
        </div>

        <div className="panel">
          <div className="panel-h">
            <h2>Trajets types</h2>
          </div>
          <div className="panel-b">
            {donnees.lieux.length === 0 ? (
              <p className="small muted">
                Ajoutez d’abord un lieu dans l’onglet TVA &amp; IK : les trajets types s’appuient
                sur ses distances.
              </p>
            ) : (
              <>
                {trajets.map((t, i) => (
                  <div className="g-champs2" key={i}>
                    <label className="field">
                      <span>Lieu</span>
                      <select
                        className="input"
                        aria-label="Lieu du trajet type"
                        value={t.lieuId}
                        onChange={(e) =>
                          setTrajets(
                            trajets.map((x, j) => (j === i ? { ...x, lieuId: e.target.value } : x)),
                          )
                        }
                      >
                        {donnees.lieux.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.nom} ({l.distanceKm} km A/R)
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span>A/R par mois</span>
                      <input
                        className="input num"
                        inputMode="numeric"
                        aria-label="Aller-retours par mois"
                        value={t.nb}
                        onChange={(e) =>
                          setTrajets(
                            trajets.map((x, j) => (j === i ? { ...x, nb: e.target.value } : x)),
                          )
                        }
                      />
                    </label>
                    <label className="field">
                      <span>Depuis</span>
                      <input
                        className="input"
                        type="month"
                        aria-label="Trajet type à partir de"
                        value={t.depuis}
                        onChange={(e) =>
                          setTrajets(
                            trajets.map((x, j) => (j === i ? { ...x, depuis: e.target.value } : x)),
                          )
                        }
                      />
                    </label>
                    <label className="field">
                      <span>Péage A/R (€)</span>
                      <input
                        className="input num"
                        inputMode="decimal"
                        aria-label="Péage par aller-retour (€)"
                        value={t.peage}
                        onChange={(e) =>
                          setTrajets(
                            trajets.map((x, j) => (j === i ? { ...x, peage: e.target.value } : x)),
                          )
                        }
                      />
                    </label>
                    <label className="field">
                      <span>Billet refacturé A/R (€)</span>
                      <input
                        className="input num"
                        inputMode="decimal"
                        aria-label="Billet refacturé par aller-retour (€)"
                        value={t.refacture}
                        onChange={(e) =>
                          setTrajets(
                            trajets.map((x, j) =>
                              j === i ? { ...x, refacture: e.target.value } : x,
                            ),
                          )
                        }
                      />
                    </label>
                    <button
                      className="btn sm"
                      type="button"
                      onClick={() => setTrajets(trajets.filter((_, j) => j !== i))}
                    >
                      Retirer
                    </button>
                  </div>
                ))}
                <button
                  className="btn sm"
                  type="button"
                  onClick={() =>
                    setTrajets([
                      ...trajets,
                      {
                        lieuId: donnees.lieux[0]!.id,
                        nb: '1',
                        depuis: mois,
                        peage: '0',
                        refacture: '0',
                      },
                    ])
                  }
                >
                  Ajouter un trajet type
                </button>
              </>
            )}
            {!donnees.baremeValide && (
              <p className="small muted">
                Il n’y a pas de barème validé pour {donnees.plan.annee} : les IK ne sont pas
                estimées tant qu’il n’est pas validé dans l’onglet TVA &amp; IK.
              </p>
            )}
          </div>
        </div>

        <div className="panel">
          <div className="panel-h">
            <h2>Abonnements « si je signe »</h2>
          </div>
          <div className="panel-b">
            {abonnements.map((a, i) => (
              <div className="g-champs2" key={a.id}>
                <label className="field">
                  <span>Libellé</span>
                  <input
                    className="input"
                    aria-label="Libellé de l’abonnement"
                    value={a.libelle}
                    onChange={(e) =>
                      setAbonnements(
                        abonnements.map((x, j) =>
                          j === i ? { ...x, libelle: e.target.value } : x,
                        ),
                      )
                    }
                  />
                </label>
                <label className="field">
                  <span>Par mois, HT (€)</span>
                  <input
                    className="input num"
                    inputMode="decimal"
                    aria-label="Montant mensuel HT de l’abonnement (€)"
                    value={a.montant}
                    onChange={(e) =>
                      setAbonnements(
                        abonnements.map((x, j) =>
                          j === i ? { ...x, montant: e.target.value } : x,
                        ),
                      )
                    }
                  />
                </label>
                <label className="field">
                  <span>Depuis</span>
                  <input
                    className="input"
                    type="month"
                    aria-label="Abonnement à partir de"
                    value={a.depuis}
                    onChange={(e) =>
                      setAbonnements(
                        abonnements.map((x, j) => (j === i ? { ...x, depuis: e.target.value } : x)),
                      )
                    }
                  />
                </label>
                <button
                  className="btn sm"
                  type="button"
                  onClick={() => setAbonnements(abonnements.filter((_, j) => j !== i))}
                >
                  Retirer
                </button>
              </div>
            ))}
            <button
              className="btn sm"
              type="button"
              onClick={() =>
                setAbonnements([
                  ...abonnements,
                  { id: crypto.randomUUID(), libelle: '', montant: '', depuis: mois },
                ])
              }
            >
              Ajouter un abonnement
            </button>
            <p className="small muted">
              Ces abonnements n’existent que dans le plan : ils ne créent aucune recette. Trajets
              types et abonnements s’appliquent à la cascade après « Enregistrer ».
            </p>
          </div>
        </div>

        <div className="panel">
          <div className="panel-h">
            <h2>Cascade du mois</h2>
            <input
              className="input"
              type="month"
              aria-label="Mois de la cascade"
              min={premier}
              max={dernier}
              value={mois}
              onChange={(e) => e.target.value && setMois(e.target.value)}
            />
          </div>
          <div className="panel-b">
            <div className="g-champs2">
              <label className="field">
                <span>Encaissé du mois, HT (€) : laisser vide pour le calcul</span>
                <input
                  className="input num"
                  inputMode="decimal"
                  aria-label="Encaissé du mois, HT (€)"
                  placeholder={cascade ? euros(cascade.encaisseCalculeHtCents) : ''}
                  value={encaisse}
                  onChange={(e) => setEncaisse(e.target.value)}
                />
              </label>
              {encaisse && (
                <button className="btn sm" type="button" onClick={() => setEncaisse('')}>
                  Revenir au calculé
                </button>
              )}
            </div>
            {cascade ? (
              <>
                <div className="g-cascade" aria-label={`Cascade de ${libelleMois(cascade.mois)}`}>
                  {marches.map((m) => (
                    <div className="g-marche" key={m.cle}>
                      <span>
                        {m.entree ? '' : '− '}
                        {m.libelle}
                      </span>
                      <span className="g-barre-fond">
                        <span
                          className={`g-barre ${m.entree ? 'entree' : 'sortie'}`}
                          style={{ width: largeur(m.cents) }}
                        />
                      </span>
                      <span className="num">{eurCents(m.cents)}</span>
                    </div>
                  ))}
                  <div className="g-marche reste" data-testid="marche-reste">
                    <span>= Reste dans la société</span>
                    <span className="g-barre-fond">
                      <span
                        className={`g-barre ${cascade.resteSocieteCents < 0 ? 'rouge' : 'entree'}`}
                        style={{ width: largeur(cascade.resteSocieteCents) }}
                      />
                    </span>
                    <span className="num">{eurCents(cascade.resteSocieteCents)}</span>
                  </div>
                </div>
                <div className="g-perso">
                  <span>Arrive sur votre compte perso</span>
                  <b data-testid="compte-perso">{eurCents(cascade.comptePersoCents)}</b>
                  <span className="small muted">
                    rémunération nette {eurCents(cascade.netCents)} + frais remboursés{' '}
                    {eurCents(cascade.fraisRembourses.totalCents)}
                  </span>
                </div>
                <ul className="small muted">
                  {cascade.avertissements.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="muted">Calcul en cours…</p>
            )}
          </div>
        </div>
      </div>
      <div className="g-plan-actions">
        <button className="btn primary" type="button" onClick={() => void enregistrer()}>
          Enregistrer
        </button>
        {enregistre && <span className="small muted">Plan enregistré.</span>}
      </div>
    </div>
  );
}
