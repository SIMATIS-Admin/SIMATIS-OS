import { useEffect, useRef, useState } from 'react';
import {
  archiverDepenseGestion,
  archiverRevenuGestion,
  fetchCascade,
  fetchPlanRemuneration,
  modifierDepenseGestion,
  modifierRevenuGestion,
  savePlanRemuneration,
  type AjustementGestion,
  type CascadeMois,
  type LigneCascadeGestion,
  type PlanCompletGestion,
  type PlanGestion,
} from '../../api.js';
import { aujourdhui, eurCents, libelleMois } from '../../gestion.js';
import { GestionPlanAnnee } from './GestionPlanAnnee.js';
import { GestionPlanPlacement, type DepenseSaisie } from './GestionPlanPlacement.js';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
// « 1 800 » ou « 12,5 » → centimes ; contrairement à `versCents`, zéro est un montant valide.
const centimes = (saisie: string): number | null => {
  if (!saisie.trim()) return null;
  const n = Number(saisie.replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};
const euros = (cents: number) => String(cents / 100).replace('.', ',');
// Montant qui peut être négatif (la trésorerie au 1er janvier) ; vide = pas de solde saisi. `undefined` : invalide.
const montantRelatif = (saisie: string): number | null | undefined => {
  if (!saisie.trim()) return null;
  const n = Number(saisie.replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) : undefined;
};
const nombre = (saisie: string): number | null => {
  const n = Number(saisie.replace(',', '.'));
  return saisie.trim() && Number.isFinite(n) ? n : null;
};
const somme = (lignes: LigneCascadeGestion[]) => lignes.reduce((t, l) => t + l.montantCents, 0);

type Saisie = { actif: boolean; net: string; taux: string; minimum: string };
// Un lieu des IK, avec ce que Marc y fait chaque mois ; « A/R par mois » vide = lieu non utilisé.
type Deplacement = { nb: string; depuis: string; peage: string; refacture: string };
type Hypothese = { id: string; libelle: string; montant: string; depuis: string };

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

// Plan de rémunération : pour un mois, ce qui rentre, les frais de la société, ce qui vous est reversé en
// frais, puis votre rémunération et ses cotisations. Tout se simule (lignes décochées ou changées,
// déplacements, curseur) sans rien enregistrer ; « Appliquer dans Gestion » reporte un montant dans la série
// de Gestion, et « Enregistrer » garde la rémunération et les déplacements types.
export function GestionPlan({ slug }: { slug: string }) {
  const [donnees, setDonnees] = useState<PlanCompletGestion | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enregistre, setEnregistre] = useState(false);
  const [mois, setMois] = useState('');
  const [saisie, setSaisie] = useState<Saisie>({ actif: false, net: '', taux: '', minimum: '' });
  const [deplacements, setDeplacements] = useState<Record<string, Deplacement>>({});
  const [hypotheses, setHypotheses] = useState<Hypothese[]>([]);
  const [depensesAPlacer, setDepensesAPlacer] = useState<DepenseSaisie[]>([]);
  const [encaisse, setEncaisse] = useState('');
  const [tresorerieDepart, setTresorerieDepart] = useState('');
  const [rembourser, setRembourser] = useState(true);
  const [ajustements, setAjustements] = useState<AjustementGestion[]>([]);
  const [brouillons, setBrouillons] = useState<Record<string, string>>({});
  const [cascade, setCascade] = useState<CascadeMois | null>(null);
  // Augmente quand Gestion a changé : la cascade est recalculée.
  const [version, setVersion] = useState(0);

  const appliquer = (d: PlanCompletGestion) => {
    setDonnees(d);
    setSaisie(saisieDe(d));
    const debut = `${d.plan.annee}-01`;
    setTresorerieDepart(
      d.plan.tresorerieDepartCents == null ? '' : euros(d.plan.tresorerieDepartCents),
    );
    setRembourser(d.plan.rembourserAssocie);
    setDepensesAPlacer(
      d.plan.depensesAPlacer.map((x) => ({
        id: x.id,
        libelle: x.libelle,
        montant: euros(x.montantHtCents),
        versements: String(x.versements),
        moisPremier: x.moisPremier ?? '',
      })),
    );
    setDeplacements(
      Object.fromEntries(
        d.lieux.map((l) => {
          const t = d.plan.trajets.find((x) => x.lieuId === l.id);
          return [
            l.id,
            {
              nb: t ? String(t.allersRetoursParMois) : '',
              depuis: t?.depuis ?? debut,
              peage: t ? euros(t.peageCents) : '',
              refacture: t ? euros(t.refactureHtCents) : '',
            },
          ];
        }),
      ),
    );
    setHypotheses(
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

  // Le plan tel que l'écran le montre : seuls les lieux remplis et les hypothèses complètes comptent.
  const planSaisi = (strict: boolean): PlanGestion | string => {
    const trajets = [];
    for (const l of donnees!.lieux) {
      const t = deplacements[l.id];
      if (!t || !t.nb.trim()) continue;
      const nb = Number(t.nb);
      const peage = t.peage.trim() ? centimes(t.peage) : 0;
      const refacture = t.refacture.trim() ? centimes(t.refacture) : 0;
      if (!Number.isInteger(nb) || nb < 1 || nb > 31 || peage == null || refacture == null) {
        if (strict)
          return `Déplacements, ${l.nom} : indiquez un nombre d’aller-retours de 1 à 31 et des montants valides.`;
        continue;
      }
      trajets.push({
        lieuId: l.id,
        allersRetoursParMois: nb,
        depuis: t.depuis,
        peageCents: peage,
        refactureHtCents: refacture,
      });
    }
    const abonnements = [];
    for (const h of hypotheses) {
      const montant = centimes(h.montant);
      if (!h.libelle.trim() || montant == null) {
        if (strict) return 'Recette hypothétique : indiquez un libellé et un montant mensuel.';
        continue;
      }
      abonnements.push({
        id: h.id,
        libelle: h.libelle.trim(),
        montantMensuelHtCents: montant,
        depuis: h.depuis,
      });
    }
    const depensesPlan = [];
    for (const x of depensesAPlacer) {
      const montant = centimes(x.montant);
      if (!x.libelle.trim() || montant == null || montant < 1) {
        if (strict) return 'Dépense à placer : indiquez un libellé et un montant HT.';
        continue;
      }
      depensesPlan.push({
        id: x.id,
        libelle: x.libelle.trim(),
        montantHtCents: montant,
        versements: Number(x.versements),
        moisPremier: x.moisPremier || null,
      });
    }
    const depart = montantRelatif(tresorerieDepart);
    if (depart === undefined && strict)
      return 'Trésorerie au 1er janvier : indiquez un montant (un solde négatif est permis).';
    return {
      annee: donnees!.plan.annee,
      trajets,
      abonnements,
      depensesAPlacer: depensesPlan,
      tresorerieDepartCents: depart ?? null,
      rembourserAssocie: rembourser,
    };
  };

  // Chaque calcul porte un numéro : une réponse dépassée par une plus récente est jetée.
  const sequence = useRef(0);
  useEffect(() => {
    if (!donnees || !mois) return;
    const net = centimes(saisie.net);
    const minimum = centimes(saisie.minimum);
    const taux = nombre(saisie.taux);
    if (net == null || minimum == null || taux == null || taux < 0 || taux > 100) return;
    const planEssaye = planSaisi(false) as PlanGestion;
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
        plan: planEssaye,
        ajustements,
      })
        .then((c) => {
          if (numero !== sequence.current) return;
          setCascade(c);
          setErreur(null);
        })
        .catch((e) => numero === sequence.current && setErreur(message(e)));
    }, 200);
    return () => clearTimeout(minuteur);
    // planSaisi lit donnees, deplacements et hypotheses : ils sont dans les dépendances.
  }, [
    slug,
    donnees,
    mois,
    saisie,
    encaisse,
    deplacements,
    hypotheses,
    depensesAPlacer,
    ajustements,
    version,
    tresorerieDepart,
    rembourser,
  ]);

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
    const p = planSaisi(true);
    if (typeof p === 'string') return setErreur(p);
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
      const d = await savePlanRemuneration(slug, { plan: p, remuneration });
      appliquer(d);
      setErreur(null);
      setEnregistre(true);
    } catch (e) {
      setErreur(message(e));
    }
  };

  // Simulation d'une ligne : un autre montant ou la mise de côté. Une simulation sans effet disparaît.
  const modifierAjustement = (cle: string, f: (a: AjustementGestion) => AjustementGestion) =>
    setAjustements((prev) => {
      const n = f(prev.find((a) => a.cle === cle) ?? { cle });
      const vide = !n.exclu && n.montantCents === undefined;
      return [...prev.filter((a) => a.cle !== cle), ...(vide ? [] : [n])];
    });
  const oublier = (cle: string) => {
    setAjustements((prev) => prev.filter((a) => a.cle !== cle));
    setBrouillons((b) => Object.fromEntries(Object.entries(b).filter(([k]) => k !== cle)));
  };

  // Reporter dans Gestion : toute la série change, pas seulement ce mois-ci.
  const appliquerDansGestion = async (l: LigneCascadeGestion) => {
    if (!l.origine) return;
    try {
      if (l.origine.kind === 'revenu')
        await modifierRevenuGestion(slug, l.origine.id, { montantHtCents: l.montantCents });
      else if (l.nature === 'avance')
        await modifierDepenseGestion(slug, l.origine.id, { montantTtcCents: l.montantCents });
      else
        await modifierDepenseGestion(slug, l.origine.id, {
          montantTtcCents: l.montantCents + (l.origine.tvaCents ?? 0),
          ...(l.origine.tvaCents == null ? {} : { tvaCents: l.origine.tvaCents }),
        });
      oublier(l.cle);
      setVersion((v) => v + 1);
    } catch (e) {
      setErreur(message(e));
    }
  };
  const supprimerDeGestion = async (l: LigneCascadeGestion) => {
    if (!l.origine) return;
    if (
      !confirm(
        `Supprimer « ${l.libelle} » de Gestion ? Toute la série disparaît des recettes et des dépenses (elle est archivée, pas effacée).`,
      )
    )
      return;
    try {
      if (l.origine.kind === 'revenu') await archiverRevenuGestion(slug, l.origine.id);
      else await archiverDepenseGestion(slug, l.origine.id);
      oublier(l.cle);
      setVersion((v) => v + 1);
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
  const majDeplacement = (id: string, patch: Partial<Deplacement>) => {
    setDeplacements({ ...deplacements, [id]: { ...deplacements[id]!, ...patch } });
    setEnregistre(false);
  };
  const majHypothese = (i: number, patch: Partial<Hypothese>) => {
    setHypotheses(hypotheses.map((h, j) => (j === i ? { ...h, ...patch } : h)));
    setEnregistre(false);
  };
  const netEuros = Math.max(0, Math.min(5000, Number(saisie.net.replace(',', '.')) || 0));
  const netProj = centimes(saisie.net);
  const minimumProj = centimes(saisie.minimum);
  const tauxProj = nombre(saisie.taux);
  const entreeProjection =
    netProj == null || minimumProj == null || tauxProj == null || tauxProj < 0 || tauxProj > 100
      ? null
      : {
          netCents: netProj,
          tauxCotisations: tauxProj,
          minimumAnnuelCents: minimumProj,
          // Comme la cascade du mois : la projection montre ce qui est saisi, la case ne règle que la trésorerie.
          actif: true,
          plan: planSaisi(false) as PlanGestion,
        };
  const premier = `${donnees.plan.annee}-01`;
  const dernier = `${donnees.plan.annee}-12`;

  const rangee = (l: LigneCascadeGestion) => {
    const local = ajustements.find((a) => a.cle === l.cle);
    const exclue = l.ajuste === 'exclu' || local?.exclu === true;
    const modifiee = l.ajuste === 'modifie' || local?.montantCents !== undefined;
    return (
      <tr key={l.cle} className={exclue ? 'g-ligne-exclue' : undefined}>
        <td>
          <label>
            <input
              type="checkbox"
              aria-label={`Compter ${l.libelle}`}
              checked={!exclue}
              onChange={(e) =>
                modifierAjustement(l.cle, (a) => {
                  const n = { ...a };
                  delete n.exclu;
                  return e.target.checked ? n : { ...n, exclu: true };
                })
              }
            />{' '}
            <span>{l.libelle}</span>
          </label>
          {l.detail && <div className="small muted">{l.detail}</div>}
        </td>
        <td className="num">
          {l.origine ? (
            <input
              className="input num"
              inputMode="decimal"
              aria-label={`Montant de ${l.libelle} (€)`}
              value={brouillons[l.cle] ?? euros(modifiee ? l.montantCents : l.montantInitialCents)}
              onChange={(e) => {
                setBrouillons({ ...brouillons, [l.cle]: e.target.value });
                const c = centimes(e.target.value);
                if (c == null) return;
                modifierAjustement(l.cle, (a) => {
                  const n = { ...a };
                  delete n.montantCents;
                  return c === l.montantInitialCents ? n : { ...n, montantCents: c };
                });
              }}
            />
          ) : (
            eurCents(l.montantCents)
          )}
        </td>
        <td className="g-actions">
          {l.origine && modifiee && (
            <>
              <button
                className="btn sm"
                type="button"
                aria-label={`Appliquer dans Gestion : ${l.libelle}`}
                onClick={() => void appliquerDansGestion(l)}
              >
                Appliquer dans Gestion
              </button>
              <button
                className="btn sm"
                type="button"
                aria-label={`Revenir au montant de ${l.libelle}`}
                onClick={() => oublier(l.cle)}
              >
                Revenir au montant
              </button>
            </>
          )}
          {l.origine && (
            <button
              className="btn sm"
              type="button"
              aria-label={`Supprimer de Gestion : ${l.libelle}`}
              onClick={() => void supprimerDeGestion(l)}
            >
              Supprimer de Gestion
            </button>
          )}
        </td>
      </tr>
    );
  };
  const tableau = (lignes: LigneCascadeGestion[], vide: string) =>
    lignes.length === 0 ? (
      <p className="small muted">{vide}</p>
    ) : (
      <table className="g-table-plan">
        <tbody>{lignes.map(rangee)}</tbody>
      </table>
    );

  return (
    <div>
      {erreur && (
        <div className="alert red" role="alert">
          {erreur}
        </div>
      )}
      <div className="g-plan-tete">
        <label className="field">
          <span>Mois étudié</span>
          <input
            className="input"
            type="month"
            aria-label="Mois de la cascade"
            min={premier}
            max={dernier}
            value={mois}
            onChange={(e) => e.target.value && setMois(e.target.value)}
          />
        </label>
        {cascade && (
          <div className="g-perso">
            <span>Arrive sur votre compte perso</span>
            <b data-testid="compte-perso">{eurCents(cascade.comptePersoCents)}</b>
            <span className="small muted">
              rémunération nette {eurCents(cascade.netCents)} + frais remboursés{' '}
              {eurCents(somme(cascade.detail.fraisRembourses))}
            </span>
            <span data-testid="marche-reste">
              Reste dans la société <b>{eurCents(cascade.resteSocieteCents)}</b>
            </span>
          </div>
        )}
      </div>

      {!cascade ? (
        <p className="muted">Calcul en cours…</p>
      ) : (
        <div className="g-plan">
          <div className="panel">
            <div className="panel-h">
              <h2>1. Ce qui rentre</h2>
              <span className="small muted">{libelleMois(cascade.mois)}</span>
            </div>
            <div className="panel-b">
              {tableau(cascade.detail.recettes, 'Aucune recette ce mois-ci.')}
              {hypotheses.map((h, i) => (
                <div className="g-champs2" key={h.id}>
                  <label className="field">
                    <span>Libellé</span>
                    <input
                      className="input"
                      aria-label="Libellé de la recette hypothétique"
                      value={h.libelle}
                      onChange={(e) => majHypothese(i, { libelle: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span>Par mois, HT (€)</span>
                    <input
                      className="input num"
                      inputMode="decimal"
                      aria-label="Montant mensuel HT de la recette hypothétique (€)"
                      value={h.montant}
                      onChange={(e) => majHypothese(i, { montant: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span>Depuis</span>
                    <input
                      className="input"
                      type="month"
                      aria-label="Recette hypothétique à partir de"
                      value={h.depuis}
                      onChange={(e) => majHypothese(i, { depuis: e.target.value })}
                    />
                  </label>
                  <button
                    className="btn sm"
                    type="button"
                    onClick={() => setHypotheses(hypotheses.filter((_, j) => j !== i))}
                  >
                    Retirer
                  </button>
                </div>
              ))}
              <button
                className="btn sm"
                type="button"
                onClick={() =>
                  setHypotheses([
                    ...hypotheses,
                    { id: crypto.randomUUID(), libelle: '', montant: '', depuis: mois },
                  ])
                }
              >
                Ajouter une recette hypothétique
              </button>
              <div className="g-champs2">
                <label className="field">
                  <span>Encaissé du mois, HT (€) : laisser vide pour le calcul</span>
                  <input
                    className="input num"
                    inputMode="decimal"
                    aria-label="Encaissé du mois, HT (€)"
                    placeholder={euros(cascade.encaisseCalculeHtCents)}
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
              <p className="g-sous-total">
                Encaissé retenu : <b>{eurCents(cascade.encaisseHtCents)}</b> HT
              </p>
            </div>
          </div>

          <div className="panel">
            <div className="panel-h">
              <h2>2. Frais de la société</h2>
            </div>
            <div className="panel-b">
              {tableau(cascade.detail.fraisSociete, 'Aucun frais de la société ce mois-ci.')}
              <p className="g-sous-total">
                Total hors taxes : <b>{eurCents(somme(cascade.detail.fraisSociete))}</b>
              </p>
            </div>
          </div>

          <div className="panel">
            <div className="panel-h">
              <h2>3. Ce qui vous est reversé en frais</h2>
            </div>
            <div className="panel-b">
              <p className="small muted">
                Votre société vous rembourse l’usage de votre voiture (IK), vos péages et ce que
                vous avancez de votre poche (loyer…). Le forfait de déplacement refacturé au client
                est une recette, comptée à l’étape 1.
              </p>
              {tableau(cascade.detail.fraisRembourses, 'Aucun frais à vous reverser ce mois-ci.')}
              <p className="g-sous-total">
                Sous-total à vous reverser :{' '}
                <b data-testid="sous-total-frais">
                  {eurCents(somme(cascade.detail.fraisRembourses))}
                </b>
              </p>

              <h3>Vos déplacements types</h3>
              {donnees.lieux.length === 0 ? (
                <p className="small muted">
                  Ajoutez d’abord vos lieux (avec leur distance aller-retour) dans l’onglet TVA
                  &amp; IK : vos déplacements types s’appuient dessus.
                </p>
              ) : (
                donnees.lieux.map((l) => {
                  const t = deplacements[l.id]!;
                  return (
                    <div className="g-champs2" key={l.id}>
                      <div className="field">
                        <span>{l.nom}</span>
                        <span className="small muted">{l.distanceKm} km aller-retour</span>
                      </div>
                      <label className="field">
                        <span>A/R par mois</span>
                        <input
                          className="input num"
                          inputMode="numeric"
                          aria-label={`Aller-retours par mois : ${l.nom}`}
                          value={t.nb}
                          onChange={(e) => majDeplacement(l.id, { nb: e.target.value })}
                        />
                      </label>
                      <label className="field">
                        <span>Depuis</span>
                        <input
                          className="input"
                          type="month"
                          aria-label={`Déplacements à partir de : ${l.nom}`}
                          value={t.depuis}
                          onChange={(e) => majDeplacement(l.id, { depuis: e.target.value })}
                        />
                      </label>
                      <label className="field">
                        <span>Péage A/R (€)</span>
                        <input
                          className="input num"
                          inputMode="decimal"
                          aria-label={`Péage par aller-retour (€) : ${l.nom}`}
                          value={t.peage}
                          onChange={(e) => majDeplacement(l.id, { peage: e.target.value })}
                        />
                      </label>
                      <label className="field">
                        <span>Forfait refacturé A/R, HT (€)</span>
                        <input
                          className="input num"
                          inputMode="decimal"
                          aria-label={`Forfait refacturé par aller-retour (€) : ${l.nom}`}
                          value={t.refacture}
                          onChange={(e) => majDeplacement(l.id, { refacture: e.target.value })}
                        />
                      </label>
                    </div>
                  );
                })
              )}
              {!donnees.baremeValide && (
                <p className="small muted">
                  Pas de barème validé : les IK ne sont pas estimées tant qu’il n’est pas validé
                  dans l’onglet TVA &amp; IK.
                </p>
              )}
            </div>
          </div>

          <div className="panel">
            <div className="panel-h">
              <h2>4. Votre rémunération</h2>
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
              <p className="g-sous-total">
                Cotisations URSSAF estimées : <b>{eurCents(cascade.urssafCents)}</b>. Coût de votre
                rémunération pour la société :{' '}
                <b>{eurCents(cascade.netCents + cascade.urssafCents)}</b>
              </p>
              <p className="small muted">
                Valeurs proposées, une estimation à faire confirmer par votre comptable : les
                cotisations d’un gérant sont dues même à zéro rémunération (le minimum annuel, étalé
                sur douze mois).
              </p>
              <ul className="small muted">
                {cascade.avertissements.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </div>
          </div>
          <GestionPlanAnnee
            slug={slug}
            annee={donnees.plan.annee}
            entree={entreeProjection}
            version={version}
            tresorerieDepart={tresorerieDepart}
            onTresorerieDepart={(v) => {
              setTresorerieDepart(v);
              setEnregistre(false);
            }}
            rembourser={rembourser}
            onRembourser={(v) => {
              setRembourser(v);
              setEnregistre(false);
            }}
          />
          <GestionPlanPlacement
            slug={slug}
            entree={entreeProjection}
            version={version}
            depenses={depensesAPlacer}
            onChange={(v) => {
              setDepensesAPlacer(v);
              setEnregistre(false);
            }}
          />
        </div>
      )}
      <div className="g-plan-actions">
        <button className="btn primary" type="button" onClick={() => void enregistrer()}>
          Enregistrer
        </button>
        {enregistre && <span className="small muted">Plan enregistré.</span>}
        <span className="small muted">
          Enregistre la rémunération et les déplacements types ; vos simulations de lignes ne sont
          jamais enregistrées.
        </span>
      </div>
    </div>
  );
}
