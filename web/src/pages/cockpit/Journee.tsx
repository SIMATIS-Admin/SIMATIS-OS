import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  choisirMandatDuJour,
  fetchJourCockpit,
  marquerSeance,
  marquerSujetTraite,
  marquerTacheFaite,
  reorganiserJour,
  reporterTacheDuJour,
  type CleSeanceCockpit,
  type ElementProgramme,
  type JourCockpit,
} from '../../api.js';
import { Icon } from '../../icons.js';
import { heureParis, jourParis } from '../taches/creneaux.js';
import { ConfierMission, MissionsConfiees } from './ConfierMission.js';
import { Maintenant } from './Maintenant.js';
import { Onglets, type Onglet } from './Onglets.js';
import { OuJenSuis, TempsParEspace } from './OuJenSuis.js';
import { UNITES, duree, estCleSeance, fin } from './outils.js';
import { Semaine } from './Semaine.js';

// Valeur du sélecteur qui force Mon activité, quel que soit l'agenda (voir src/cockpit/service.ts).
const MON_ACTIVITE = 'mon-activite';
// Option qui annule un choix forcé : l'agenda redécide (`slug: null` côté serveur).
const SELON_AGENDA = '';

// Le jour ouvré qui suit `jour`, en toutes lettres (« lundi ») : ce que le bouton Reporter annonce.
const jourOuvreSuivant = (jour: string) => {
  const d = new Date(`${jour}T12:00:00Z`);
  do d.setUTCDate(d.getUTCDate() + 1);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toLocaleDateString('fr-FR', { timeZone: 'UTC', weekday: 'long' });
};
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Le cockpit de Mon activité : l'en-tête (date, mandat du jour, signaux), la carte « Maintenant »,
// la journée heure par heure, le cap du mois à droite et les onglets du bas.
// `signaux` : pastilles de l'en-tête fournies par le cockpit (Inbox, rendez-vous à confirmer…).
// `colonne` : ce qui s'affiche sous le cap du mois. `onglets` : les onglets du bas, auxquels la
// journée ajoute « Temps par espace » en troisième position.
export function Journee({
  slug,
  signaux,
  colonne,
  onglets = [],
}: {
  slug: string;
  signaux?: ReactNode;
  colonne?: ReactNode;
  onglets?: Onglet[];
}) {
  // Le jour du cockpit est celui de Paris, quel que soit le fuseau du navigateur.
  const [jour] = useState(() => jourParis(new Date().toISOString()));
  const [donnees, setDonnees] = useState<JourCockpit | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);
  const [erreurAction, setErreurAction] = useState<string | null>(null);
  // Lundi de la semaine dont la fenêtre de validation est ouverte.
  const [semaineOuverte, setSemaineOuverte] = useState<string | null>(null);
  // Tâche « Confier une mission » dont la fenêtre est ouverte (espace = mandat de la tâche).
  const [missionOuverte, setMissionOuverte] = useState<{ espace: string; id: string } | null>(null);
  // Le serveur retire à la lecture les tâches faites ; ceci ne sert que si la relecture qui suit
  // une case cochée échoue, pour que la case ne revienne pas décochée à l'écran.
  const [faits, setFaits] = useState<Set<string>>(() => new Set());
  // Relue chaque minute : la ligne en cours dans la frise suit l'heure sans recharger le programme.
  const [maintenant, setMaintenant] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setMaintenant(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const charger = useCallback(
    () => fetchJourCockpit(slug, jour).then(setDonnees, (e: unknown) => setErreur(message(e))),
    [slug, jour],
  );
  useEffect(() => {
    void charger();
  }, [charger]);

  const agir = (action: () => Promise<void>) => {
    setEnCours(true);
    setErreurAction(null);
    action()
      .catch((e: unknown) => setErreurAction(message(e)))
      .finally(() => setEnCours(false));
  };

  const date = new Date().toLocaleDateString('fr-FR', {
    timeZone: 'Europe/Paris',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  // Sans le programme, le reste du cockpit (signaux, état commercial, onglets) reste utilisable.
  if (!donnees) {
    return (
      <section className="cockpit-jour" aria-label="Programme du jour">
        <header className="cockpit-jour-entete">
          <div className="cockpit-jour-titre">
            <h2 className="cockpit-date">{date}</h2>
          </div>
          <div className="cockpit-signaux">{signaux}</div>
        </header>
        {erreur ? (
          <p className="alert amber" role="alert">
            Programme du jour indisponible : {erreur}
          </p>
        ) : (
          <p className="muted" role="status">
            Chargement du programme du jour
          </p>
        )}
        {colonne}
        {onglets.length > 0 && <Onglets onglets={onglets} label="Suivi" />}
      </section>
    );
  }

  const { programme, presence, agenda, mandats, seancesFaites, mandatChoisi } = donnees;
  const nomEspace = (espace: string) =>
    espace === slug ? 'Mon activité' : (mandats.find((m) => m.slug === espace)?.nom ?? espace);
  const choix = programme.espaceDuJour === slug ? MON_ACTIVITE : programme.espaceDuJour;
  // Seulement quand personne n'a forcé le choix : sinon c'est le pilote qui a décidé, pas l'agenda.
  const dapresAgenda =
    mandatChoisi === null && presence.slug !== null && presence.slug === programme.espaceDuJour;

  const { elements, aPlacer, debordement } = programme;

  // Le temps d'une action est déjà compté dans son bloc : on ne l'additionne pas deux fois.
  const prevu = elements.filter((e) => e.genre !== 'action').reduce((s, e) => s + e.minutes, 0);
  const actionsDe = (bloc: ElementProgramme) =>
    elements.filter((e) => e.genre === 'action' && e.debut === bloc.debut);
  const blocs = elements.filter((e) => e.genre === 'bloc');
  const rangees = [...elements]
    .filter((e) => e.genre !== 'action' || !blocs.some((b) => b.debut === e.debut))
    .sort((x, y) => (x.debut ?? '').localeCompare(y.debut ?? ''));

  const cocherTravail = (e: ElementProgramme) =>
    agir(async () => {
      // Chaque tâche ou sujet se coche dans son propre espace, pas dans Mon activité.
      if (e.source.type === 'sujet') await marquerSujetTraite(e.source.slug, e.source.id);
      else await marquerTacheFaite(e.source.slug, e.source.id);
      setFaits((f) => new Set(f).add(e.id));
      // La case est cochée côté serveur : un échec de la relecture ne doit pas laisser croire le
      // contraire.
      const relu = await fetchJourCockpit(slug, jour).catch(() => null);
      if (relu) setDonnees(relu);
      else setErreurAction("Case cochée, mais l'écran n'a pas pu se recharger");
    });
  const cocherSeance = (cle: CleSeanceCockpit, fait: boolean) =>
    agir(async () => {
      const r = await marquerSeance(slug, jour, cle, fait);
      setDonnees((d) => (d ? { ...d, seancesFaites: r.seancesFaites } : d));
    });
  const remplacer = (appel: Promise<JourCockpit>) =>
    agir(async () => {
      setDonnees(await appel);
    });

  // Fini : un bloc dont toutes les actions sont cochées, une séance marquée, une tâche cochée. Un
  // rendez-vous n'est jamais « fait » : il sort de la carte quand son créneau est passé.
  const termine = (e: ElementProgramme) => {
    if (e.genre === 'bloc') return actionsDe(e).every((a) => faits.has(a.id));
    if (e.genre === 'seance')
      return estCleSeance(e.source.id) && seancesFaites.includes(e.source.id);
    return faits.has(e.id);
  };
  // La carte « Maintenant » : ce qui est en cours, sinon le prochain élément pas encore fait, sinon
  // ce qui est resté en retard plus tôt dans la journée (un rendez-vous passé, lui, ne l'est pas).
  const dates = rangees.filter((e) => e.debut && !termine(e));
  const focus =
    dates.find((e) => Date.parse(e.debut ?? '') <= maintenant && maintenant < fin(e)) ??
    dates.find((e) => Date.parse(e.debut ?? '') > maintenant) ??
    dates.find((e) => e.genre !== 'rdv' && fin(e) <= maintenant) ??
    null;
  const ensuite = focus
    ? (dates.find(
        (e) => e !== focus && Date.parse(e.debut ?? '') >= Math.max(fin(focus), maintenant),
      ) ?? null)
    : null;
  // L'élément dont le créneau contient l'heure actuelle (la ligne mise en évidence dans la frise).
  const enCoursDe = (e: ElementProgramme) => {
    if (!e.debut) return false;
    const debut = new Date(e.debut).getTime();
    return debut <= maintenant && maintenant < debut + e.minutes * 60_000;
  };

  const caseTravail = (e: ElementProgramme) => {
    const fait = faits.has(e.id);
    return (
      <input
        type="checkbox"
        aria-label={`Fait : ${e.titre}`}
        checked={fait}
        // La route ne sait que marquer fait : une tâche cochée ne se décoche pas d'ici.
        disabled={enCours || fait}
        onChange={() => cocherTravail(e)}
      />
    );
  };

  // Une tâche « Confier une mission » (lot 3b) : le bouton ouvre la fenêtre qui l'envoie au client.
  const boutonMission = (e: ElementProgramme) =>
    e.mission &&
    e.source.type === 'tache' && (
      <button
        type="button"
        className="btn sm"
        disabled={enCours}
        aria-label={`Confier la mission : ${e.titre}`}
        onClick={() => setMissionOuverte({ espace: e.source.slug, id: e.source.id })}
      >
        Confier la mission
      </button>
    );

  const etiquettes = (e: ElementProgramme) => (
    <>
      {e.espace !== programme.espaceDuJour && (
        <span className="badge blue">{nomEspace(e.espace)}</span>
      )}
      {e.retard && <span className="badge amber">en retard</span>}
    </>
  );

  const ligne = (e: ElementProgramme, avecHeure: boolean, reportable = false) => {
    const heure = avecHeure && (
      <span className="cockpit-jour-heure">{e.debut ? heureParis(e.debut) : '—'}</span>
    );
    if (e.genre === 'bloc') {
      const actions = actionsDe(e);
      const restantes = actions.filter((a) => !faits.has(a.id)).length;
      const resume = (
        <>
          <strong>Actions · {duree(e.minutes)}</strong>
          <span className="muted small">
            {actions.length === 0
              ? 'aucune action'
              : `${restantes} action${restantes > 1 ? 's' : ''} à faire`}
          </span>
        </>
      );
      // Le bloc affiché dans la carte « Maintenant » n'y est pas répété : une ligne suffit.
      if (e.id === focus?.id) {
        return (
          <li key={e.id} className="cockpit-jour-element bloc maintenant">
            {heure}
            <div className="cockpit-jour-corps cockpit-jour-resume">
              {resume}
              <span className="badge teal">dans la carte Maintenant</span>
            </div>
          </li>
        );
      }
      return (
        <li key={e.id} className={`cockpit-jour-element bloc${enCoursDe(e) ? ' maintenant' : ''}`}>
          {heure}
          <details className="cockpit-jour-corps">
            <summary>{resume}</summary>
            {actions.length > 0 && (
              <ul className="cockpit-jour-actions">
                {actions.map((a) => (
                  <li key={a.id} className={faits.has(a.id) ? 'fait' : undefined}>
                    {caseTravail(a)}
                    <span>{a.titre}</span>
                    {etiquettes(a)}
                    {boutonMission(a)}
                  </li>
                ))}
              </ul>
            )}
          </details>
        </li>
      );
    }
    if (e.genre === 'seance') {
      const cle = estCleSeance(e.source.id) ? e.source.id : null;
      const faite = cle !== null && seancesFaites.includes(cle);
      return (
        <li
          key={e.id}
          className={`cockpit-jour-element seance${faite ? ' fait' : ''}${enCoursDe(e) ? ' maintenant' : ''}`}
        >
          {heure}
          <div className="cockpit-jour-corps">
            <span>
              {e.titre} <span className="muted nowrap">{duree(e.minutes)}</span>
            </span>
            {cle && e.objectif !== undefined && (
              <span className="muted small">
                {e.objectif} {UNITES[cle][e.objectif > 1 ? 1 : 0]}
              </span>
            )}
          </div>
          {e.ecran && (
            <a className="btn sm" href={e.ecran} aria-label={`Ouvrir ${e.titre}`}>
              Ouvrir
            </a>
          )}
          {cle && (
            <input
              type="checkbox"
              aria-label={`Fait : ${e.titre}`}
              checked={faite}
              disabled={enCours}
              onChange={() => cocherSeance(cle, !faite)}
            />
          )}
        </li>
      );
    }
    const fait = faits.has(e.id);
    return (
      <li
        key={e.id}
        className={`cockpit-jour-element ${e.genre}${fait ? ' fait' : ''}${enCoursDe(e) ? ' maintenant' : ''}`}
      >
        {heure}
        <div className="cockpit-jour-corps">
          <span>
            {e.titre} <span className="muted nowrap">{duree(e.minutes)}</span>
          </span>
          <span className="cockpit-jour-etiquettes">
            {e.genre === 'rdv' && <span className="badge">fixe</span>}
            {etiquettes(e)}
          </span>
        </div>
        {reportable && e.source.type === 'tache' && (
          <button
            type="button"
            className="btn sm"
            disabled={enCours}
            aria-label={`Reporter : ${e.titre}`}
            onClick={() => remplacer(reporterTacheDuJour(slug, jour, e.source.slug, e.source.id))}
          >
            Reporter à {jourOuvreSuivant(jour)}
          </button>
        )}
        {boutonMission(e)}
        {e.genre !== 'rdv' && caseTravail(e)}
      </li>
    );
  };

  const nDebord = debordement.length;
  const semaine = donnees.semaineAValider;
  const tousOnglets: Onglet[] = [...onglets];
  tousOnglets.splice(Math.min(2, tousOnglets.length), 0, {
    id: 'temps',
    titre: 'Temps par espace',
    contenu: <TempsParEspace temps={donnees.ouJenSuis.temps} />,
  });

  return (
    <section className="cockpit-jour" aria-label="Programme du jour">
      <header className="cockpit-jour-entete">
        <div className="cockpit-jour-titre">
          <h2 className="cockpit-date">{date}</h2>
          <div className="cockpit-jour-mandat">
            <label>
              <span>Mandat du jour</span>
              <select
                value={choix}
                disabled={enCours}
                onChange={(ev) => {
                  const v = ev.target.value;
                  remplacer(choisirMandatDuJour(slug, jour, v === SELON_AGENDA ? null : v));
                }}
              >
                <option value={SELON_AGENDA}>Selon l&apos;agenda</option>
                <option value={MON_ACTIVITE}>Mon activité</option>
                {mandats.map((m) => (
                  <option key={m.slug} value={m.slug}>
                    {m.nom}
                  </option>
                ))}
              </select>
            </label>
            <span className="muted small">
              {dapresAgenda
                ? `${nomEspace(programme.espaceDuJour)}, d'après l'agenda`
                : mandatChoisi !== null
                  ? 'choisi par vous'
                  : ''}
            </span>
          </div>
        </div>
        <div className="cockpit-signaux">
          {semaine && (
            <button
              type="button"
              className="cockpit-signal attention"
              onClick={() => setSemaineOuverte(semaine)}
            >
              <Icon name="cal" />
              Semaine du{' '}
              {new Date(`${semaine}T12:00:00Z`).toLocaleDateString('fr-FR', {
                timeZone: 'UTC',
                day: 'numeric',
                month: 'long',
              })}{' '}
              à valider
            </button>
          )}
          {signaux}
        </div>
      </header>

      {agenda === 'erreur' && (
        <p className="alert amber" role="alert">
          Agenda indisponible : les rendez-vous peuvent manquer. Réessayez avec Réorganiser.
        </p>
      )}
      {agenda === 'non_configure' && (
        <p className="alert blue">
          Agenda non connecté : le programme ne contient pas les rendez-vous.
        </p>
      )}
      {presence.inconnus.map((nom) => (
        <p key={nom} className="alert amber" role="status">
          {`Invitation « P - ${nom} » : aucun mandat de ce nom — à renseigner dans les réglages`}
        </p>
      ))}
      {presence.autres.map((autre) => (
        <p key={autre} className="alert amber" role="status">
          {`Autre présence ce jour : ${nomEspace(autre)} — la plus longue a été retenue`}
        </p>
      ))}
      {semaineOuverte && (
        <Semaine
          slug={slug}
          lundi={semaineOuverte}
          onValide={() => void charger()}
          onFermer={() => setSemaineOuverte(null)}
        />
      )}
      {missionOuverte && (
        <ConfierMission
          slug={slug}
          espace={missionOuverte.espace}
          tacheId={missionOuverte.id}
          onConfiee={() => {
            setMissionOuverte(null);
            void charger();
          }}
          onFermer={() => setMissionOuverte(null)}
        />
      )}
      {erreurAction && (
        <p className="alert amber" role="alert">
          {erreurAction}
        </p>
      )}

      <div className="cockpit-jour-colonnes">
        <div className="cockpit-jour-principal">
          <Maintenant
            slug={slug}
            focus={focus}
            ensuite={ensuite}
            actions={focus?.genre === 'bloc' ? actionsDe(focus) : []}
            maintenant={maintenant}
            faits={faits}
            seancesFaites={seancesFaites}
            enCours={enCours}
            rienDePrevu={rangees.length === 0}
            etiquettes={(e) => (
              <>
                {etiquettes(e)}
                {boutonMission(e)}
              </>
            )}
            caseTravail={caseTravail}
            onFait={cocherTravail}
            onSeance={cocherSeance}
          />
          <section className="cockpit-jour-programme" aria-label="Programme">
            <div className="cockpit-jour-programme-tete">
              <h3>
                Ma journée <span className="muted small">{duree(prevu)} prévues</span>
              </h3>
              <button
                type="button"
                className="btn sm ghost"
                disabled={enCours}
                onClick={() => remplacer(reorganiserJour(slug, jour))}
              >
                <Icon name="refresh" />
                Réorganiser la suite
              </button>
            </div>
            {mandats.length > 0 && (
              <p className="cockpit-jour-legende muted small">
                Le travail des autres espaces porte leur nom.
              </p>
            )}
            {rangees.length === 0 ? (
              <p className="muted">Rien de prévu aujourd&apos;hui.</p>
            ) : (
              <ol className="cockpit-jour-liste">{rangees.map((e) => ligne(e, true))}</ol>
            )}
            {aPlacer.length > 0 && (
              <details className="cockpit-jour-replie">
                <summary>À placer ({aPlacer.length})</summary>
                <ul className="cockpit-jour-liste">{aPlacer.map((e) => ligne(e, false))}</ul>
              </details>
            )}
            {nDebord > 0 && (
              <details className="cockpit-jour-replie debord">
                <summary>
                  Ne tient pas aujourd&apos;hui ({nDebord})
                  <span className="sr-only">
                    {nDebord === 1
                      ? ' : 1 élément ne tient pas dans la journée'
                      : ` : ${nDebord} éléments ne tiennent pas dans la journée`}
                  </span>
                </summary>
                <ul className="cockpit-jour-liste">
                  {debordement.map((e) => ligne(e, false, true))}
                </ul>
              </details>
            )}
          </section>
        </div>
        <div className="cockpit-jour-rail">
          <OuJenSuis
            donnees={donnees.ouJenSuis}
            slug={slug}
            mandats={mandats}
            onReglages={() => void charger()}
          />
          <MissionsConfiees missions={donnees.missions} />
          {colonne}
        </div>
      </div>
      <Onglets onglets={tousOnglets} label="Suivi" />
    </section>
  );
}
