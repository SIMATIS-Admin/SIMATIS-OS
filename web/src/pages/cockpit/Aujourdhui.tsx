import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  annulerReportDuJour,
  changerDureeTache,
  choisirMandatDuJour,
  createTache,
  fetchJourCockpit,
  lancerRoutine,
  marquerSeance,
  marquerSujetTraite,
  marquerTacheFaite,
  mettreEnCours,
  remettreSujet,
  reporterTachesDuJour,
  updateTache,
  type CandidatCockpit,
  type JourCockpit,
} from '../../api.js';
import { texteEchecs, useBilanRoutines } from '../../bilanRoutines.js';
import { Icon } from '../../icons.js';
import { Fenetre } from '../Fenetre.js';
import { adresseOnglet } from '../messages/onglets.js';
import { parisVersIso } from '../taches/creneaux.js';
import { AlerteRouge, Alertes, type Alerte } from './Alertes.js';
import { AValider, Preparation } from './AValider.js';
import { Carte, CarteMails } from './Carte.js';
import { ConfierMission, MissionsConfiees } from './ConfierMission.js';
import { BoutonPhrase, EnTete } from './EnTete.js';
import { EnCours } from './EnCours.js';
import { nomCourt } from './journee.js';
import { aFaire, aPreparer, lots, lotsFinis, personneDe, type LigneCockpit } from './lots.js';
import { Cap, MaJournee } from './MaJournee.js';
import { MenuPlus } from './MenuPlus.js';
import { OuJenSuis, TempsParEspace } from './OuJenSuis.js';
import { estCleSeance, heureLisible } from './outils.js';
import { phrase, type Geste } from './phrase.js';
import { RelancesGroupees } from './RelancesGroupees.js';
import { Semaine } from './Semaine.js';
import { useJour } from './useJour.js';

// Une information de second rang, ouverte depuis « Plus ». Son contenu ne se charge qu'à l'ouverture.
export type Rubrique = { id: string; titre: string; contenu: ReactNode };

// Valeur du sélecteur qui force Mon activité, quel que soit l'agenda (voir src/cockpit/service.ts).
const MON_ACTIVITE = 'mon-activite';
// Option qui annule un choix forcé : l'agenda redécide (`slug: null` côté serveur).
const SELON_AGENDA = '';

const jourEnLettres = (jour: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${jour}T12:00:00Z`)
    .toLocaleDateString('fr-FR', { timeZone: 'UTC', ...options })
    .replace(/(^| )1 /, '$11er ');
const dateLongue = (jour: string) => {
  const texte = jourEnLettres(jour, { weekday: 'long', day: 'numeric', month: 'long' });
  return texte.charAt(0).toUpperCase() + texte.slice(1);
};
// « à jeudi », ou « au lundi 4 janvier » quand le nom du jour ne suffit plus.
const dateDeReport = (vers: string, jour: string) => {
  const proche = Date.parse(vers) - Date.parse(jour) < 7 * 86_400_000;
  const semaine = jourEnLettres(vers, { weekday: 'long' });
  return proche
    ? { quand: `à ${semaine}`, court: `à ${semaine}` }
    : {
        quand: `au ${jourEnLettres(vers, { weekday: 'long', day: 'numeric', month: 'long' })}`,
        court: `au ${jourEnLettres(vers, { day: 'numeric', month: 'short' })}`,
      };
};

// Écriture HubSpot non autorisée. La case « fait » répond aussi `simulation: false`, d'où la valeur.
const simulee = (r: unknown): r is { message?: string } =>
  typeof r === 'object' && r !== null && 'simulation' in r && r.simulation === true;
// Modifier ou créer une tâche en simulation n'a rien changé : cela se signale comme un refus.
const verifier = (r: unknown) => {
  if (simulee(r)) throw new Error(r.message ?? "Simulation : rien n'a été modifié.");
};

// Jour de congé où le pilote travaille quand même : il quitte l'écran à chaque tâche, et y revient.
const CLE_CONGE = 'cockpit:travailler';

// Le cockpit de Mon activité : une phrase dit le temps qu'il reste et par quoi commencer, puis deux
// listes, ce qui est prêt à valider et ce que le pilote fait lui-même. Tout le reste est sous « Plus ».
export function Aujourdhui({
  slug,
  dansBoite,
  aConfirmer,
  rubriques,
}: {
  slug: string;
  // « dans l'Inbox » : la boîte ne porte pas le même nom pour tous les pilotes.
  dansBoite: string;
  // Blocs de l'agenda que l'OS n'a pas su classer.
  aConfirmer: number;
  rubriques: Rubrique[];
}) {
  const titre = useRef<HTMLHeadingElement>(null);
  const titreAFaire = useRef<HTMLHeadingElement>(null);
  // Ce que le clavier tenait a disparu : il repart de la liste, ou à défaut de la phrase.
  const reprendreLeClavier = () => {
    if (document.activeElement === document.body)
      (titreAFaire.current ?? titre.current)?.focus({ preventScroll: true });
  };
  const {
    maintenant,
    jour,
    donnees: d,
    erreur,
    erreurAction,
    setErreurAction,
    message,
    setMessageTenu,
    attente,
    charger,
    relire,
    agir,
  } = useJour(slug, reprendreLeClavier);
  const [travaillerQuandMeme, setTravaillerQuandMeme] = useState(() =>
    sessionStorage.getItem(CLE_CONGE),
  );
  const [ajout, setAjout] = useState('');
  const [fenetre, setFenetre] = useState<string | null>(null);
  // Fenêtre de la semaine : le lundi à valider, ou '' pour la semaine suivante.
  const [semaine, setSemaine] = useState<string | null>(null);
  const [mission, setMission] = useState<CandidatCockpit | null>(null);
  const [relances, setRelances] = useState<CandidatCockpit[] | null>(null);
  const { bilan, alerte: routinesBloquees } = useBilanRoutines(slug);

  const s = d?.selection;
  const nomEspace = (espace: string) =>
    espace === slug ? 'Mon activité' : (d?.mandats.find((m) => m.slug === espace)?.nom ?? espace);
  const report = s ? dateDeReport(s.reporterAu, jour) : { quand: '', court: '' };

  // Un mail répond à toutes les tâches de la personne, même ouvert depuis l'une d'elles.
  const memePersonne = (x: CandidatCockpit) =>
    (s?.candidats ?? []).filter(
      (c) => c.mail === x.mail && c.espace === x.espace && personneDe(c) === personneDe(x),
    );
  // La tâche en cours a quitté les listes : elle suit quand même les mails de sa personne.
  const ouvrirMails = (taches: CandidatCockpit[]) => {
    const e = s?.enCours;
    const oubliee =
      e?.personne &&
      !e.appel &&
      taches.every((t) => t.id !== e.id) &&
      taches.some((t) => t.espace === e.espace && t.personne === e.personne);
    setRelances(oubliee ? [e, ...taches] : taches);
  };
  // Ce qui s'ouvre ici, sans passer « en cours » : l'écran le montre déjà.
  const surPlace = (c: CandidatCockpit): (() => void) | undefined => {
    if (c.mission) return () => setMission(c);
    if (c.appel || c.ecrire) return () => setRelances([c]);
    if (c.mail === 'relance' || c.mail === 'prete' || c.mail === 'attendue') {
      const siennes = memePersonne(c);
      return () => ouvrirMails(siennes.length > 0 ? siennes : [c]);
    }
    return undefined;
  };
  const lienDe = (c: CandidatCockpit) =>
    c.genre === 'sujet' ? adresseOnglet(slug, 'inbox') : (c.ecran ?? c.fiche);

  const remise = (c: CandidatCockpit) => ({
    texte: `Remise à faire : ${c.titre}`,
    annuler: () => mettreEnCours(slug, jour, c.id),
  });
  const commencer = (c: CandidatCockpit) => {
    const ici = surPlace(c);
    if (ici) return ici();
    const avant = s?.enCours;
    const depuis = location.hash;
    void agir(
      c.id,
      async () => {
        await mettreEnCours(slug, jour, c.id);
        const lien = lienDe(c);
        // Parti ailleurs entre-temps, le pilote n'est pas ramené de force.
        if (lien && location.hash === depuis) location.hash = lien;
      },
      avant ? { dire: () => remise(avant) } : {},
    );
  };
  const remettre = (c: CandidatCockpit) =>
    void agir(c.id, () => mettreEnCours(slug, jour, null), { dire: () => remise(c) });

  const finir = (c: CandidatCockpit) => {
    const { genre, sourceId, espace } = c;
    // Chaque tâche ou sujet se coche dans son propre espace, pas dans Mon activité.
    const marquer = async (fait: boolean): Promise<unknown> => {
      if (genre === 'sujet')
        return fait ? marquerSujetTraite(espace, sourceId) : remettreSujet(espace, sourceId);
      if (genre === 'seance')
        return estCleSeance(sourceId) ? marquerSeance(slug, jour, sourceId, fait) : undefined;
      if (fait) return marquerTacheFaite(espace, sourceId);
      return verifier(await updateTache(espace, sourceId, { fait: false }));
    };
    void agir(c.id, () => marquer(true), {
      genre: 'fait',
      // En simulation, la tâche est bien faite dans l'OS, mais HubSpot la garde ouverte. La rouvrir
      // passerait par HubSpot, donc serait refusé : pas d'« Annuler ».
      dire: (r) =>
        simulee(r)
          ? { texte: `Terminé dans l'OS seulement, HubSpot n'a pas été modifié : ${c.titre}` }
          : { texte: `Terminé : ${c.titre}`, annuler: () => marquer(false) },
    });
  };

  const reporter = (cle: string, cartes: CandidatCockpit[]) => {
    const taches = cartes.filter((c) => c.genre === 'tache');
    const visees = taches.map((c) => ({ slug: c.espace, id: c.sourceId }));
    // Une tâche candidate est échue : elle a toujours une date à rendre.
    const avant = taches.flatMap((c) =>
      c.echeance
        ? [
            {
              slug: c.espace,
              id: c.sourceId,
              echeance: c.echeance,
              choisie: c.echeanceChoisie ?? false,
            },
          ]
        : [],
    );
    void agir(cle, () => reporterTachesDuJour(slug, jour, visees), {
      dire: () => ({
        texte:
          taches.length === 1
            ? `Reporté ${report.quand} : ${taches[0]?.titre}`
            : `${taches.length} tâches reportées ${report.quand}`,
        annuler: () => annulerReportDuJour(slug, jour, avant),
        lot: taches.length > 1,
      }),
    });
  };

  const ajouter = () => {
    const titre = ajout.trim();
    if (!titre) return;
    void agir(
      'ajout',
      async () => {
        const t = await createTache(slug, {
          titre,
          echeance: parisVersIso(jour, '12:00'),
          hubspot: false,
        });
        verifier(t);
        // Le type vient du titre : « Préparer la réunion » passerait pour une réunion, que le cockpit
        // ne montre pas. Ce qui est saisi ici est toujours une chose à faire.
        if ('type' in t && (t.type === 'reunion' || t.type === 'dejeuner'))
          verifier(await updateTache(slug, t.id, { type: 'tache' }));
      },
      { dire: () => ({ texte: `Ajoutée pour aujourd'hui : ${titre}` }) },
    ).then((reussi) => {
      if (reussi) setAjout('');
    });
  };

  const fermerFenetre = () => {
    setFenetre(null);
    relire().catch(() => undefined);
  };
  const fermerRelances = (echecs: number) => {
    setRelances(null);
    setErreurAction(
      echecs > 0 ? `${echecs} tâche${echecs > 1 ? 's' : ''} à reporter de nouveau.` : null,
    );
    relire()
      .catch(() => undefined)
      .finally(() => setTimeout(reprendreLeClavier, 0));
  };

  const off = !!s?.off && travaillerQuandMeme !== jour;
  const travailler = () => {
    sessionStorage.setItem(CLE_CONGE, jour);
    setTravaillerQuandMeme(jour);
  };
  const lundi = d?.semaineAValider;
  const echecs = bilan?.echecs ?? [];
  const [echec] = echecs;
  const deconnecte = bilan?.blocage?.type === 'deconnecte';

  const alertes: Alerte[] = [
    ...(erreur
      ? [
          {
            texte: d ? `L'écran n'est plus à jour. ${erreur}` : erreur,
            action: 'Réessayer',
            agir: charger,
          },
        ]
      : []),
    ...(routinesBloquees && !deconnecte ? [routinesBloquees] : []),
    ...(d?.agenda === 'erreur'
      ? [
          {
            texte: 'Agenda indisponible : vos rendez-vous manquent.',
            action: 'Réessayer',
            agir: charger,
          },
        ]
      : []),
    ...(echec
      ? [
          {
            texte:
              echecs.length === 1
                ? `${echec.routine} : échec pour ${echec.espace}.`
                : texteEchecs(echecs.length),
            action: 'Voir les routines',
            lien: `#/${slug}/parametres/onglet/routines`,
          },
        ]
      : []),
    ...(d?.missions ?? [])
      .filter((m) => m.etat === 'input-required')
      .map((m) => ({
        texte: `${m.mandatNom} attend une réponse : ${m.titre}`,
        action: 'Voir les missions',
        agir: () => setFenetre('missions'),
      })),
    ...(lundi && !off
      ? [
          {
            texte: `Semaine du ${jourEnLettres(lundi, { day: 'numeric', month: 'long' })} à valider`,
            action: 'Valider la semaine',
            agir: () => setSemaine(lundi),
          },
        ]
      : []),
    ...(aConfirmer > 0 && !off
      ? [
          {
            texte: `${aConfirmer} rendez-vous à confirmer`,
            action: 'Voir les rendez-vous',
            lien: `#/${slug}/rendez-vous`,
          },
        ]
      : []),
    ...(d?.presence.inconnus ?? []).map((nom) => ({
      texte: `Invitation « P - ${nom} » : aucun mandat de ce nom, à renseigner dans les réglages.`,
      action: 'Ouvrir les réglages',
      agir: () => setFenetre('cap'),
    })),
    ...(d?.presence.autres ?? []).map((autre) => ({
      texte: `Autre présence ce jour : ${nomEspace(autre)}. La plus longue a été retenue.`,
      action: 'Choisir le mandat',
      agir: () => setFenetre('mandat'),
    })),
    ...(d?.agenda === 'non_configure'
      ? [{ texte: "Agenda non connecté : l'écran ne connaît pas vos rendez-vous." }]
      : []),
  ];

  const candidats = s?.candidats ?? [];
  const aValider = d ? lots(candidats, d.attente, { slug, dansBoite, nomEspace }) : [];
  const finis = d ? lotsFinis(`${slug}:${jour}`, aValider) : [];
  const { priorites, plusTard } = aFaire(candidats);
  const preparations = aPreparer(candidats, s?.relances ?? {});
  const ditPar = s
    ? phrase({
        agenda: s.agenda,
        agendaLu: d.agenda === 'ok',
        maintenant,
        lots: aValider,
        priorites,
        aPreparer: preparations.reduce((n, p) => n + p.n, 0),
        faits: s.faits.length,
        enCours: s.enCours !== null,
      })
    : null;
  const taches = candidats.filter((c) => c.genre === 'tache');

  const geste = (g: Geste) => {
    if (g.genre === 'lot') ouvrirMails(g.lot.taches);
    else if (g.genre === 'ligne')
      if (g.ligne.genre === 'mails') ouvrirMails(g.ligne.taches);
      else commencer(g.ligne);
  };

  const carte = (c: CandidatCockpit, secondaire = false) => (
    <Carte
      key={c.id}
      carte={c}
      espace={nomEspace(c.espace)}
      report={report}
      attente={attente[c.id] ?? null}
      secondaire={secondaire}
      onCommencer={commencer}
      onFait={finir}
      onReporter={(x) => reporter(x.id, [x])}
      onDuree={(x, m) =>
        void agir(x.id, () => changerDureeTache(slug, jour, { slug: x.espace, id: x.sourceId }, m))
      }
    />
  );
  const ligne = (l: LigneCockpit, secondaire = false) =>
    l.genre === 'mails' ? (
      <CarteMails
        key={l.id}
        mails={l}
        espace={nomEspace(l.espace)}
        report={report}
        attente={!!attente[l.id]}
        onLancer={() => setRelances(l.taches)}
        onReporter={() => reporter(l.id, l.taches)}
      >
        {l.taches.map((c) => carte(c, true))}
      </CarteMails>
    ) : (
      carte(l, secondaire)
    );

  const contenus: Record<string, { titre: string; contenu: ReactNode; large?: boolean }> = {
    ...Object.fromEntries(rubriques.map((r) => [r.id, { ...r, large: true }])),
    ...(d
      ? {
          cap: {
            titre: 'Cap du mois',
            contenu: (
              <OuJenSuis
                donnees={d.ouJenSuis}
                slug={slug}
                mandats={d.mandats}
                onReglages={() => void relire().catch(() => undefined)}
              />
            ),
          },
          temps: {
            titre: 'Temps par espace',
            contenu: <TempsParEspace temps={d.ouJenSuis.temps} />,
          },
          missions: {
            titre: 'Missions confiées',
            contenu:
              d.missions.length > 0 ? (
                <MissionsConfiees missions={d.missions} />
              ) : (
                <p className="muted">Aucune mission confiée en ce moment.</p>
              ),
          },
          mandat: {
            titre: 'Mandat du jour',
            contenu: (
              <MandatDuJour
                d={d}
                slug={slug}
                nomEspace={nomEspace}
                onChoisir={(v) =>
                  void agir('mandat', () => choisirMandatDuJour(slug, jour, v || null))
                }
              />
            ),
          },
        }
      : {}),
  };
  const ouverte = fenetre ? contenus[fenetre] : undefined;
  const entree = (id: string) => {
    const c = contenus[id];
    return c ? [{ titre: c.titre, agir: () => setFenetre(id) }] : [];
  };
  const menu = [
    { titre: 'Planifier la semaine', agir: () => setSemaine('') },
    ...['relances', 'commercial', 'activite', 'temps', 'prospection', 'missions'].flatMap(entree),
    ...['enregistrements', 'mandat'].flatMap(entree),
  ];

  const menuPlus = <MenuPlus entrees={menu} />;
  const entete = off ? (
    <EnTete
      jour={dateLongue(jour)}
      titre="Vous êtes en congé aujourd'hui"
      sous={
        taches.length === 0
          ? s?.enCours
            ? null
            : 'Rien ne vous est demandé.'
          : taches.length === 1
            ? 'Une tâche attend votre retour.'
            : `${taches.length} tâches attendent votre retour.`
      }
      repere={titre}
    >
      {taches.length > 0 && (
        <button
          type="button"
          className="btn go aj-grand"
          aria-busy={!!attente.off}
          onClick={() => reporter('off', taches)}
        >
          {taches.length > 1 ? `Reporter les ${taches.length} tâches` : 'Reporter la tâche'}{' '}
          {report.quand}
        </button>
      )}
      <button type="button" className="btn" onClick={travailler}>
        Travailler quand même
      </button>
      {menuPlus}
    </EnTete>
  ) : (
    <EnTete
      jour={dateLongue(jour)}
      titre={ditPar?.titre ?? "Votre journée n'a pas pu s'afficher"}
      sous={ditPar?.sous}
      repere={titre}
    >
      {ditPar?.bouton && <BoutonPhrase bouton={ditPar.bouton} onGeste={geste} />}
      {menuPlus}
    </EnTete>
  );

  return (
    <section className="aj" aria-label="Aujourd'hui">
      {deconnecte && routinesBloquees && <AlerteRouge a={routinesBloquees} />}
      <Alertes alertes={alertes} />
      {erreurAction && (
        <p className="alert amber" role="alert">
          {erreurAction}
        </p>
      )}
      {s?.enCours && (
        <EnCours
          carte={s.enCours}
          espace={nomEspace(s.enCours.espace)}
          occupe={!!attente[s.enCours.id]}
          lien={lienDe(s.enCours)}
          onReprendre={surPlace(s.enCours)}
          onFini={() => s.enCours && finir(s.enCours)}
          onPause={() => s.enCours && remettre(s.enCours)}
        />
      )}

      {!s && !erreur ? (
        <div className="aj-attente">
          <p className="sr-only" role="status">
            Chargement du programme du jour
          </p>
          <div aria-hidden="true" className="aj-attente-tete" />
          <div aria-hidden="true" className="aj-duo">
            <div />
            <div />
          </div>
        </div>
      ) : (
        entete
      )}

      {d && !off && (
        <div className="aj-duo">
          <div>
            <AValider lots={aValider} finis={finis} onLot={(l) => ouvrirMails(l.taches)}>
              {preparations.map((p) => (
                <Preparation
                  key={p.espace}
                  prep={p}
                  blocage={bilan?.blocage?.type ?? null}
                  espace={nomEspace(p.espace)}
                  occupe={!!attente[`preparer:${p.espace}`]}
                  onPreparer={() =>
                    void agir(
                      `preparer:${p.espace}`,
                      () => lancerRoutine(p.espace, 'quotidienne'),
                      {
                        dire: () => ({
                          texte: 'Claude prépare les relances. Elles arriveront ici.',
                        }),
                      },
                    )
                  }
                >
                  {candidats
                    .filter((c) => c.mail === 'attendue' && c.espace === p.espace)
                    .map((c) => carte(c, true))}
                </Preparation>
              ))}
            </AValider>

            <section className="aj-bloc" aria-labelledby="aj-a-faire">
              <header>
                <h3 id="aj-a-faire" ref={titreAFaire} tabIndex={-1}>
                  À faire vous-même
                </h3>
                <button type="button" className="aj-lien" onClick={() => setSemaine('')}>
                  Planifier la semaine
                </button>
              </header>
              <div className="aj-panneau">
                {priorites.length > 0 && <ul>{priorites.map((l) => ligne(l))}</ul>}
                <form
                  className="aj-ajout"
                  onSubmit={(e) => {
                    e.preventDefault();
                    ajouter();
                  }}
                >
                  <Icon name="plus" />
                  <input
                    value={ajout}
                    maxLength={300}
                    aria-label="Ajouter une tâche pour aujourd'hui"
                    placeholder="Ajouter une tâche"
                    onChange={(e) => setAjout(e.target.value)}
                  />
                  {ajout.trim() && (
                    <button type="submit" className="btn sm" aria-busy={!!attente.ajout}>
                      Ajouter
                    </button>
                  )}
                </form>
              </div>
              {plusTard.length > 0 && (
                <Depliant titre={`Plus tard (${plusTard.length})`}>
                  {plusTard.map((l) => ligne(l, true))}
                </Depliant>
              )}
              {s && s.faits.length > 0 && (
                <Depliant titre={`Fait aujourd'hui (${s.faits.length})`}>
                  {s.faits.map((f) => (
                    <li key={f.id} className="aj-faite">
                      <Icon name="check" />
                      <span>{f.titre}</span>
                      <span className="aj-discret">
                        {nomEspace(f.espace)}, {heureLisible(f.faitAt)}
                      </span>
                    </li>
                  ))}
                </Depliant>
              )}
            </section>

            {ditPar?.termine && s && <JourSuivant slug={slug} jour={s.reporterAu} />}
          </div>
          <div>
            <MaJournee d={d} maintenant={maintenant} />
            <Cap d={d.ouJenSuis} onOuvrir={() => setFenetre('cap')} />
          </div>
        </div>
      )}

      {/* Toujours présente, pour que le lecteur d'écran annonce le texte qui y arrive. */}
      <div
        className={`aj-message${message ? ' visible' : ''}`}
        onMouseEnter={() => setMessageTenu(true)}
        onMouseLeave={() => setMessageTenu(false)}
        onFocus={() => setMessageTenu(true)}
        onBlur={() => setMessageTenu(false)}
      >
        <span role="status">{message?.texte}</span>
        {message?.annuler && (
          <button
            type="button"
            onClick={() => {
              const { annuler } = message;
              setMessageTenu(false);
              if (annuler) void agir('annuler', annuler);
            }}
          >
            Annuler
          </button>
        )}
      </div>

      {ouverte && (
        <Fenetre titre={ouverte.titre} large={ouverte.large ?? false} onFermer={fermerFenetre}>
          {ouverte.contenu}
        </Fenetre>
      )}
      {semaine !== null && (
        <Semaine
          slug={slug}
          {...(semaine ? { lundi: semaine } : {})}
          onValide={() => void relire().catch(() => undefined)}
          onFermer={() => setSemaine(null)}
        />
      )}
      {relances && (
        <RelancesGroupees slug={slug} jour={jour} taches={relances} onFermer={fermerRelances} />
      )}
      {mission && (
        <ConfierMission
          slug={slug}
          espace={mission.espace}
          tacheId={mission.sourceId}
          onConfiee={() => {
            setMission(null);
            relire().catch(() => undefined);
          }}
          onFermer={() => setMission(null)}
        />
      )}
    </section>
  );
}

function Depliant({ titre, children }: { titre: string; children: ReactNode }) {
  const [ouvert, setOuvert] = useState(false);
  return (
    <>
      <button
        type="button"
        className="aj-deplier"
        aria-expanded={ouvert}
        onClick={() => setOuvert(!ouvert)}
      >
        <Icon name="down" />
        {titre}
      </button>
      {ouvert && <ul className="aj-panneau">{children}</ul>}
    </>
  );
}

// La journée finie : ce qui attend au prochain jour travaillé, pour partir tranquille.
function JourSuivant({ slug, jour }: { slug: string; jour: string }) {
  const [lu, setLu] = useState<JourCockpit | null>(null);
  useEffect(() => {
    let actif = true;
    // Un aperçu qui manque ne retire rien à l'écran.
    fetchJourCockpit(slug, jour).then(
      (r) => actif && setLu(r),
      () => undefined,
    );
    return () => {
      actif = false;
    };
  }, [slug, jour]);
  if (!lu) return null;
  const premier = lu.selection.agenda.find((a) => !a.reserve);
  const n = lu.selection.candidats.filter((c) => c.genre === 'tache').length;
  return (
    <section className="aj-bloc" aria-labelledby="aj-suivant">
      <header>
        <h3 id="aj-suivant">{dateLongue(jour)}</h3>
      </header>
      <ul className="aj-panneau aj-suivant">
        {/* Un agenda illisible n'est pas une journée sans rendez-vous. */}
        {(premier || lu.agenda === 'ok') && (
          <li>
            <Icon name="cal" />
            {premier
              ? `${nomCourt(premier.titre).nom} à ${heureLisible(premier.debut)}`
              : 'Aucun rendez-vous'}
          </li>
        )}
        <li>
          <Icon name="check" />
          {n === 0
            ? 'Aucune tâche prévue'
            : `${n} tâche${n > 1 ? 's' : ''} prévue${n > 1 ? 's' : ''}`}
        </li>
      </ul>
    </section>
  );
}

function MandatDuJour({
  d,
  slug,
  nomEspace,
  onChoisir,
}: {
  d: JourCockpit;
  slug: string;
  nomEspace: (espace: string) => string;
  onChoisir: (mandat: string) => void;
}) {
  const { espaceDuJour } = d.programme;
  return (
    <div className="aj-mandat">
      <label className="field">
        <span>Ses tâches passent devant celles des autres espaces</span>
        <select
          value={espaceDuJour === slug ? MON_ACTIVITE : espaceDuJour}
          onChange={(e) => onChoisir(e.target.value)}
        >
          <option value={SELON_AGENDA}>Selon l&apos;agenda</option>
          <option value={MON_ACTIVITE}>Mon activité</option>
          {d.mandats.map((m) => (
            <option key={m.slug} value={m.slug}>
              {m.nom}
            </option>
          ))}
        </select>
      </label>
      <p className="muted small">
        {d.mandatChoisi !== null
          ? 'Choisi par vous.'
          : d.presence.slug === espaceDuJour
            ? `${nomEspace(espaceDuJour)}, d'après l'agenda.`
            : ''}
      </p>
    </div>
  );
}
