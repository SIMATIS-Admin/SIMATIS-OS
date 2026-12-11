import { useEffect, useState, type ReactNode } from 'react';
import {
  fetchObjectifCockpit,
  fetchPipeline,
  lancerRoutine,
  saveNomsAgendaCockpit,
  saveObjectifCockpit,
  type EtapeCockpit,
  type JourCockpit,
  type ObjectifCockpit,
  type TauxCockpit,
} from '../../api.js';
import { Fenetre } from '../Fenetre.js';

type Mandat = JourCockpit['mandats'][number];
type TauxStocke = ObjectifCockpit['taux'][number];
type EtapeTaux = 'contact' | 'reponse' | 'rdv' | 'proposition';

// Les quatre taux de passage, de chaque étape de l'entonnoir à la suivante (src/cockpit/objectif.ts).
const TAUX: { de: EtapeTaux; libelle: string }[] = [
  { de: 'contact', libelle: 'contact → réponse' },
  { de: 'reponse', libelle: 'réponse → rendez-vous' },
  { de: 'rdv', libelle: 'rendez-vous → proposition' },
  { de: 'proposition', libelle: 'proposition → signature' },
];
const estEtapeTaux = (de: EtapeCockpit): de is EtapeTaux => TAUX.some((t) => t.de === de);

const ORIGINES: Record<TauxCockpit['origine'], string> = {
  estime: 'estimé',
  saisi: 'saisi',
  mesure: 'mesuré',
};

// Bornes de src/cockpit/routes.ts (schéma Zod du PUT), vérifiées ici pour dire l'erreur avant
// l'envoi. Le serveur accepte un taux à 0 ; ici il est refusé : à 0 le rythme ne se calcule pas.
const ERREUR_TAUX = 'Un taux doit être compris entre 0,1 % et 100 %.';
const DUREE_MAX = 240;
const TEMPS_MAX = 240;
const LIBELLE_MAX = 200;
const NOM_AGENDA_MAX = 120;
const EXCEPTIONNELS_MAX = 200;

type ChampTaux = {
  texte: string;
  // Valeur affichée au chargement : un taux n'est « modifié à la main » que si le texte en diffère.
  initial: string;
  stocke: TauxStocke | null;
};
type Exceptionnel = { cle: number; mois: string; montant: string; libelle: string };
type Formulaire = {
  mensuel: string;
  dateCible: string;
  dureeMoyenneMois: string;
  panierDefaut: string;
  taux: Record<EtapeTaux, ChampTaux>;
  rdv: string;
  proposition: string;
  mail: string;
  demande: string;
  publication: string;
  debut: string;
  fin: string;
  exceptionnels: Exceptionnel[];
};

// 0,125 → « 12,5 » : une décimale au plus, virgule française.
const enPourcent = (valeur: number) => String(Math.round(valeur * 1000) / 10).replace('.', ',');
const nombreFr = (v: number) => String(v).replace('.', ',');

function champTaux(stocke: TauxStocke | null): ChampTaux {
  const texte = stocke ? enPourcent(stocke.valeur) : '';
  return { texte, initial: texte, stocke };
}

let compteur = 0;
const nouvelleCle = () => (compteur += 1);

function formulaireDe(o: ObjectifCockpit): Formulaire {
  const taux = Object.fromEntries(
    TAUX.map((t) => [t.de, champTaux(o.taux.find((x) => x.de === t.de) ?? null)]),
  ) as Record<EtapeTaux, ChampTaux>;
  return {
    mensuel: String(o.mensuel),
    dateCible: o.dateCible,
    dureeMoyenneMois: String(o.dureeMoyenneMois),
    panierDefaut: String(o.panierDefaut),
    taux,
    rdv: o.etapes.rdv ?? '',
    proposition: o.etapes.proposition ?? '',
    mail: nombreFr(o.tempsUnitaire.mail),
    demande: nombreFr(o.tempsUnitaire.demande),
    publication: nombreFr(o.tempsUnitaire.publication),
    debut: o.heures.debut,
    fin: o.heures.fin,
    exceptionnels: o.exceptionnels.map((e) => ({
      cle: nouvelleCle(),
      mois: e.mois,
      montant: String(e.montant),
      libelle: e.libelle,
    })),
  };
}

const modifie = (c: ChampTaux) => c.texte.trim() !== c.initial;

// Pourcentage saisi (entier ou une décimale) → fraction ; null s'il sort de ]0 %, 100 %].
function fraction(texte: string): number | null {
  const t = texte.trim().replace(',', '.');
  if (!/^\d{1,3}(\.\d)?$/.test(t)) return null;
  const p = Number(t);
  if (!(p > 0) || p > 100) return null;
  // Arrondi au millième : 12,5 % donne 0,125 et non 0,12500000000000003.
  return Math.round(p * 10) / 1000;
}

function entier(texte: string, min: number, max: number): number | null {
  const t = texte.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= min && n <= max ? n : null;
}

function minutes(texte: string): number | null {
  const t = texte.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return n > 0 && n <= TEMPS_MAX ? n : null;
}

const jourValide = (v: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`));
const heureValide = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const moisValide = (v: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

// Objectif complet à envoyer : le PUT remplace `config.objectif` en entier. Un taux non modifié
// repart tel que chargé (valeur exacte, origine, source) ; un taux modifié devient `saisi`, sans la
// source, qui décrivait l'estimation remplacée. Un taux vidé à la main est retiré.
function construire(
  f: Formulaire,
  base: ObjectifCockpit,
): { objectif: ObjectifCockpit } | { erreur: string } {
  const mensuel = entier(f.mensuel, 0, Number.MAX_SAFE_INTEGER);
  if (mensuel === null) return { erreur: "L'objectif mensuel doit être un nombre entier d'euros." };
  if (f.dateCible !== '' && !jourValide(f.dateCible)) {
    return { erreur: 'La date cible doit être une date valide.' };
  }
  const dureeMoyenneMois = entier(f.dureeMoyenneMois, 0, DUREE_MAX);
  if (dureeMoyenneMois === null) {
    return {
      erreur: `La durée moyenne d'un mandat doit être un nombre entier de mois (0 à ${DUREE_MAX}).`,
    };
  }
  const panierDefaut = entier(f.panierDefaut, 0, Number.MAX_SAFE_INTEGER);
  if (panierDefaut === null)
    return { erreur: "Le panier par défaut doit être un nombre entier d'euros." };

  const taux: TauxStocke[] = [];
  for (const t of TAUX) {
    const c = f.taux[t.de];
    if (!modifie(c)) {
      if (c.stocke) taux.push(c.stocke);
      continue;
    }
    if (c.texte.trim() === '') continue;
    const valeur = fraction(c.texte);
    if (valeur === null) return { erreur: ERREUR_TAUX };
    taux.push({ de: t.de, valeur, origine: 'saisi' });
  }
  // Un taux d'une autre étape (aucune dans l'écran aujourd'hui) n'est pas perdu à l'enregistrement.
  taux.push(...base.taux.filter((t) => !estEtapeTaux(t.de)));

  const mail = minutes(f.mail);
  const demande = minutes(f.demande);
  const publication = minutes(f.publication);
  if (mail === null || demande === null || publication === null) {
    return { erreur: `Un temps unitaire doit être compris entre 0 et ${TEMPS_MAX} minutes.` };
  }
  if (!heureValide(f.debut) || !heureValide(f.fin)) {
    return { erreur: 'Les heures de travail doivent être au format HH:MM.' };
  }
  if (f.debut >= f.fin) return { erreur: 'La fin de journée doit suivre le début.' };

  const exceptionnels: ObjectifCockpit['exceptionnels'] = [];
  for (const [i, e] of f.exceptionnels.entries()) {
    const montant = entier(e.montant, 0, Number.MAX_SAFE_INTEGER);
    if (!moisValide(e.mois) || montant === null) {
      return {
        erreur: `Revenu exceptionnel ${i + 1} : un mois et un montant entier d'euros sont attendus.`,
      };
    }
    exceptionnels.push({ mois: e.mois, montant, libelle: e.libelle.slice(0, LIBELLE_MAX) });
  }

  return {
    objectif: {
      mensuel,
      dateCible: f.dateCible,
      dureeMoyenneMois,
      panierDefaut,
      taux,
      etapes: { rdv: f.rdv || null, proposition: f.proposition || null },
      tempsUnitaire: { mail, demande, publication },
      heures: { debut: f.debut, fin: f.fin },
      exceptionnels,
    },
  };
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function Champ({ libelle, children }: { libelle: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{libelle}</span>
      {children}
    </label>
  );
}

// Réglages de l'objectif d'activité de Mon activité, et nom de chaque mandat dans l'agenda (deux
// enregistrements séparés : l'un ne doit pas attendre ni bloquer l'autre).
export function ReglagesObjectif({
  slug,
  mandats,
  tauxEffectifs = [],
  onFermer,
  onEnregistre,
}: {
  slug: string;
  mandats: Mandat[];
  // Taux réellement utilisés par le cockpit : un taux mesuré y prime sur le réglage.
  tauxEffectifs?: TauxCockpit[];
  onFermer: () => void;
  onEnregistre: () => void;
}) {
  const [base, setBase] = useState<ObjectifCockpit | null>(null);
  const [form, setForm] = useState<Formulaire | null>(null);
  const [erreurChargement, setErreurChargement] = useState<string | null>(null);
  const [etapes, setEtapes] = useState<{ id: string; label: string }[]>([]);
  const [erreurEtapes, setErreurEtapes] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enregistre, setEnregistre] = useState(false);
  const [routine, setRoutine] = useState<'repos' | 'envoi' | 'demande'>('repos');
  const [erreurRoutine, setErreurRoutine] = useState<string | null>(null);
  const [rechargement, setRechargement] = useState(false);
  const [noms, setNoms] = useState<Record<string, string>>(() =>
    Object.fromEntries(mandats.map((m) => [m.slug, m.nomAgenda ?? ''])),
  );
  const [envoiNoms, setEnvoiNoms] = useState(false);
  const [nomsEnregistres, setNomsEnregistres] = useState(false);
  const [erreurNoms, setErreurNoms] = useState<string | null>(null);

  useEffect(() => {
    let vivant = true;
    fetchObjectifCockpit(slug).then(
      (o) => {
        if (!vivant) return;
        setBase(o);
        setForm(formulaireDe(o));
      },
      (e: unknown) => vivant && setErreurChargement(message(e)),
    );
    // Étapes lues comme le fait l'écran Pipeline : mêmes identifiants que ceux du réglage.
    fetchPipeline(slug).then(
      (p) => vivant && setEtapes(p.etapes.map((e) => ({ id: e.id, label: e.label }))),
      (e: unknown) => vivant && setErreurEtapes(message(e)),
    );
    return () => {
      vivant = false;
    };
  }, [slug]);

  const changer = (modif: Partial<Formulaire>) => {
    setEnregistre(false);
    setForm((f) => (f ? { ...f, ...modif } : f));
  };
  const changerTaux = (de: EtapeTaux, texte: string) => {
    setEnregistre(false);
    setForm((f) => (f ? { ...f, taux: { ...f.taux, [de]: { ...f.taux[de], texte } } } : f));
  };
  const changerExceptionnel = (cle: number, modif: Partial<Exceptionnel>) =>
    changer({
      exceptionnels: (form?.exceptionnels ?? []).map((e) =>
        e.cle === cle ? { ...e, ...modif } : e,
      ),
    });

  const enregistrer = () => {
    if (!form || !base) return;
    setErreur(null);
    setEnregistre(false);
    const r = construire(form, base);
    if ('erreur' in r) {
      setErreur(r.erreur);
      return;
    }
    setEnvoi(true);
    saveObjectifCockpit(slug, r.objectif)
      .then((o) => {
        setBase(o);
        setForm(formulaireDe(o));
        setEnregistre(true);
        onEnregistre();
      })
      .catch((e: unknown) => setErreur(message(e)))
      .finally(() => setEnvoi(false));
  };

  const demanderAClaude = () => {
    setRoutine('envoi');
    setErreurRoutine(null);
    lancerRoutine(slug, 'objectif').then(
      () => setRoutine('demande'),
      (e: unknown) => {
        setRoutine('repos');
        setErreurRoutine(message(e));
      },
    );
  };

  // Relit les taux écrits par Claude entre-temps. Seuls les taux que le pilote n'a pas touchés dans
  // cette fenêtre changent : sa saisie prime, et le reste du formulaire ne bouge pas.
  const rechargerTaux = () => {
    setRechargement(true);
    setErreurRoutine(null);
    fetchObjectifCockpit(slug)
      .then((o) => {
        setBase((b) => (b ? { ...b, taux: o.taux } : o));
        setForm((f) => {
          if (!f) return f;
          const taux = { ...f.taux };
          for (const t of TAUX) {
            if (!modifie(taux[t.de]))
              taux[t.de] = champTaux(o.taux.find((x) => x.de === t.de) ?? null);
          }
          return { ...f, taux };
        });
      })
      .catch((e: unknown) => setErreurRoutine(message(e)))
      .finally(() => setRechargement(false));
  };

  const enregistrerNoms = () => {
    setEnvoiNoms(true);
    setErreurNoms(null);
    setNomsEnregistres(false);
    saveNomsAgendaCockpit(
      slug,
      mandats.map((m) => ({ slug: m.slug, nom: noms[m.slug] ?? '' })),
    )
      .then((liste) => {
        setNoms(Object.fromEntries(liste.map((m) => [m.slug, m.nomAgenda ?? ''])));
        setNomsEnregistres(true);
        onEnregistre();
      })
      .catch((e: unknown) => setErreurNoms(message(e)))
      .finally(() => setEnvoiNoms(false));
  };

  const optionsEtape = (actuelle: string) => (
    <>
      <option value="">Aucune</option>
      {etapes.map((e) => (
        <option key={e.id} value={e.id}>
          {e.label}
        </option>
      ))}
      {/* Étape réglée qui n'est plus dans le pipeline : gardée visible plutôt que perdue en silence. */}
      {actuelle && etapes.length > 0 && !etapes.some((e) => e.id === actuelle) && (
        <option value={actuelle}>{actuelle} (absente du pipeline)</option>
      )}
      {actuelle && etapes.length === 0 && <option value={actuelle}>{actuelle}</option>}
    </>
  );

  return (
    <Fenetre
      titre="Réglages de l'objectif"
      sousTitre="Mon activité : objectif récurrent, entonnoir et temps de prospection"
      onFermer={onFermer}
      pied={
        <div className="stack">
          {erreur && (
            <p className="enregistrements-erreur" role="alert">
              {erreur}
            </p>
          )}
          {enregistre && (
            <p className="small muted" role="status">
              Enregistré.
            </p>
          )}
          <div className="cockpit-reglages-ligne">
            <button className="btn primary" disabled={!form || envoi} onClick={enregistrer}>
              Enregistrer l'objectif
            </button>
            <button className="btn" onClick={onFermer}>
              Fermer
            </button>
          </div>
        </div>
      }
    >
      {!form ? (
        erreurChargement ? (
          <p className="enregistrements-erreur" role="alert">
            Réglages indisponibles : {erreurChargement}
          </p>
        ) : (
          <p className="muted" role="status">
            Chargement des réglages
          </p>
        )
      ) : (
        <div className="stack cockpit-reglages">
          <fieldset>
            <legend>Objectif</legend>
            <div className="grid g2">
              <Champ libelle="Objectif mensuel récurrent (€)">
                <input
                  className="input"
                  inputMode="numeric"
                  value={form.mensuel}
                  onChange={(e) => changer({ mensuel: e.target.value })}
                />
              </Champ>
              <Champ libelle="Date cible">
                <input
                  className="input"
                  type="date"
                  value={form.dateCible}
                  onChange={(e) => changer({ dateCible: e.target.value })}
                />
              </Champ>
              <Champ libelle="Durée moyenne d'un mandat (mois)">
                <input
                  className="input"
                  inputMode="numeric"
                  value={form.dureeMoyenneMois}
                  onChange={(e) => changer({ dureeMoyenneMois: e.target.value })}
                />
              </Champ>
              <Champ libelle="Panier par défaut (€ par mois)">
                <input
                  className="input"
                  inputMode="numeric"
                  value={form.panierDefaut}
                  onChange={(e) => changer({ panierDefaut: e.target.value })}
                />
              </Champ>
            </div>
          </fieldset>

          <fieldset>
            <legend>Taux de passage</legend>
            <p className="small muted">
              En pourcentage, entier ou avec une décimale. Un taux modifié ici devient « saisi ».
            </p>
            <div className="grid g2">
              {TAUX.map((t) => {
                const c = form.taux[t.de];
                const touche = modifie(c);
                const origine = touche ? 'saisi' : c.stocke?.origine;
                const mesure = tauxEffectifs.find((x) => x.de === t.de && x.origine === 'mesure');
                const invalide = touche && c.texte.trim() !== '' && fraction(c.texte) === null;
                return (
                  <div key={t.de} className="cockpit-reglages-taux">
                    <Champ libelle={`Taux ${t.libelle} (%)`}>
                      <input
                        className="input"
                        inputMode="decimal"
                        value={c.texte}
                        aria-invalid={invalide || undefined}
                        onChange={(e) => changerTaux(t.de, e.target.value)}
                      />
                    </Champ>
                    <div className="cockpit-jour-etiquettes">
                      {origine && (
                        <span
                          className="badge cockpit-jour-origine"
                          // Texte venu du web : en attribut et en texte, jamais interprété.
                          title={!touche ? c.stocke?.source : undefined}
                        >
                          {ORIGINES[origine]}
                        </span>
                      )}
                      {mesure && (
                        <span className="badge cockpit-jour-origine">
                          {ORIGINES.mesure} : {enPourcent(mesure.valeur)} %
                        </span>
                      )}
                    </div>
                    {!touche && c.stocke?.source && (
                      <span className="cockpit-jour-source">{c.stocke.source}</span>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="cockpit-reglages-ligne">
              <button
                className="btn"
                disabled={routine === 'envoi' || rechargement}
                onClick={demanderAClaude}
              >
                Demander à Claude
              </button>
              {routine === 'demande' && (
                <>
                  <span className="small muted" role="status">
                    Estimation demandée à Claude : rechargez les taux une fois la routine passée.
                  </span>
                  <button className="btn" disabled={rechargement} onClick={rechargerTaux}>
                    Recharger les taux
                  </button>
                </>
              )}
            </div>
            {erreurRoutine && (
              <p className="enregistrements-erreur" role="alert">
                {erreurRoutine}
              </p>
            )}
          </fieldset>

          <fieldset>
            <legend>Étapes du pipeline</legend>
            {erreurEtapes && (
              <p className="enregistrements-erreur" role="alert">
                Étapes du pipeline indisponibles : {erreurEtapes}
              </p>
            )}
            <div className="grid g2">
              <Champ libelle="Étape « rendez-vous »">
                <select
                  className="input"
                  value={form.rdv}
                  onChange={(e) => changer({ rdv: e.target.value })}
                >
                  {optionsEtape(form.rdv)}
                </select>
              </Champ>
              <Champ libelle="Étape « proposition »">
                <select
                  className="input"
                  value={form.proposition}
                  onChange={(e) => changer({ proposition: e.target.value })}
                >
                  {optionsEtape(form.proposition)}
                </select>
              </Champ>
            </div>
          </fieldset>

          <fieldset>
            <legend>Temps et heures de travail</legend>
            <div className="grid g3">
              <Champ libelle="Minutes par mail">
                <input
                  className="input"
                  inputMode="decimal"
                  value={form.mail}
                  onChange={(e) => changer({ mail: e.target.value })}
                />
              </Champ>
              <Champ libelle="Minutes par demande de connexion">
                <input
                  className="input"
                  inputMode="decimal"
                  value={form.demande}
                  onChange={(e) => changer({ demande: e.target.value })}
                />
              </Champ>
              <Champ libelle="Minutes par publication">
                <input
                  className="input"
                  inputMode="decimal"
                  value={form.publication}
                  onChange={(e) => changer({ publication: e.target.value })}
                />
              </Champ>
            </div>
            <div className="grid g2">
              <Champ libelle="Début de journée">
                <input
                  className="input"
                  type="time"
                  value={form.debut}
                  onChange={(e) => changer({ debut: e.target.value })}
                />
              </Champ>
              <Champ libelle="Fin de journée">
                <input
                  className="input"
                  type="time"
                  value={form.fin}
                  onChange={(e) => changer({ fin: e.target.value })}
                />
              </Champ>
            </div>
          </fieldset>

          <fieldset>
            <legend>Revenus exceptionnels</legend>
            <p className="small muted">
              Formation, prestation avec un partenaire… Affichés à côté, hors du calcul du rythme.
            </p>
            {form.exceptionnels.length === 0 && <p className="small muted">Aucun.</p>}
            <ul className="cockpit-reglages-exceptionnels">
              {form.exceptionnels.map((e, i) => (
                <li key={e.cle}>
                  <Champ libelle={`Libellé du revenu ${i + 1}`}>
                    <input
                      className="input"
                      maxLength={LIBELLE_MAX}
                      value={e.libelle}
                      onChange={(ev) => changerExceptionnel(e.cle, { libelle: ev.target.value })}
                    />
                  </Champ>
                  <Champ libelle={`Mois du revenu ${i + 1}`}>
                    <input
                      className="input"
                      type="month"
                      value={e.mois}
                      onChange={(ev) => changerExceptionnel(e.cle, { mois: ev.target.value })}
                    />
                  </Champ>
                  <Champ libelle={`Montant du revenu ${i + 1} (€)`}>
                    <input
                      className="input"
                      inputMode="numeric"
                      value={e.montant}
                      onChange={(ev) => changerExceptionnel(e.cle, { montant: ev.target.value })}
                    />
                  </Champ>
                  <button
                    className="btn ghost"
                    aria-label={`Supprimer le revenu ${i + 1}`}
                    onClick={() =>
                      changer({ exceptionnels: form.exceptionnels.filter((x) => x.cle !== e.cle) })
                    }
                  >
                    Supprimer
                  </button>
                </li>
              ))}
            </ul>
            <button
              className="btn"
              disabled={form.exceptionnels.length >= EXCEPTIONNELS_MAX}
              onClick={() =>
                changer({
                  exceptionnels: [
                    ...form.exceptionnels,
                    { cle: nouvelleCle(), mois: '', montant: '', libelle: '' },
                  ],
                })
              }
            >
              Ajouter un revenu
            </button>
          </fieldset>

          <fieldset>
            <legend>Nom dans l'agenda</legend>
            <p className="small muted">
              Le nom qui repère chaque mandat dans l'agenda. Vide : le nom de l'espace sert.
            </p>
            {mandats.length === 0 ? (
              <p className="small muted">Aucun mandat dans Mon activité.</p>
            ) : (
              <>
                <div className="grid g2">
                  {mandats.map((m) => (
                    <Champ key={m.slug} libelle={m.nom}>
                      <input
                        className="input"
                        maxLength={NOM_AGENDA_MAX}
                        value={noms[m.slug] ?? ''}
                        onChange={(e) => {
                          setNomsEnregistres(false);
                          setNoms((n) => ({ ...n, [m.slug]: e.target.value }));
                        }}
                      />
                    </Champ>
                  ))}
                </div>
                {erreurNoms && (
                  <p className="enregistrements-erreur" role="alert">
                    {erreurNoms}
                  </p>
                )}
                <div className="cockpit-reglages-ligne">
                  <button className="btn" disabled={envoiNoms} onClick={enregistrerNoms}>
                    Enregistrer les noms
                  </button>
                  {nomsEnregistres && (
                    <span className="small muted" role="status">
                      Noms enregistrés.
                    </span>
                  )}
                </div>
              </>
            )}
          </fieldset>
        </div>
      )}
    </Fenetre>
  );
}
