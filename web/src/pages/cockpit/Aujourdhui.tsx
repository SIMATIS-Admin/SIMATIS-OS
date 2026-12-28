import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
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
import { Fenetre } from '../Fenetre.js';
import { jourParis, parisVersIso } from '../taches/creneaux.js';
import { Alertes, type Alerte } from './Alertes.js';
import { Carte, CarteMails, Note } from './Carte.js';
import { ConfierMission, MissionsConfiees } from './ConfierMission.js';
import { MenuPlus } from './MenuPlus.js';
import { OuJenSuis, TempsParEspace } from './OuJenSuis.js';
import { duree, estCleSeance, heureLisible } from './outils.js';
import { RelancesGroupees } from './RelancesGroupees.js';
import { Semaine } from './Semaine.js';
import {
  choixParDefaut,
  choixPossibles,
  fenetreDeTemps,
  personneDe,
  remplir,
  resteEnCours,
  type ChoixDeTemps,
  type LigneCockpit,
} from './temps.js';

// Une information de second rang, ouverte depuis « Plus ». Son contenu ne se charge qu'à l'ouverture.
export type Rubrique = { id: string; titre: string; contenu: ReactNode };

// Valeur du sélecteur qui force Mon activité, quel que soit l'agenda (voir src/cockpit/service.ts).
const MON_ACTIVITE = 'mon-activite';
// Option qui annule un choix forcé : l'agenda redécide (`slug: null` côté serveur).
const SELON_AGENDA = '';
const RELECTURE = 5 * 60_000;
// Claude prépare des relances que Marc vient de demander : il les attend devant l'écran.
const RELECTURE_PREPARATION = 60_000;
const DUREE_MESSAGE = 8_000;
const FAITS_VISIBLES = 5;

const messageDe = (e: unknown) => (e instanceof Error ? e.message : String(e));
const jourEnLettres = (jour: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${jour}T12:00:00Z`)
    .toLocaleDateString('fr-FR', { timeZone: 'UTC', ...options })
    .replace(/(^| )1 /, '$11er ');

// Écriture HubSpot non autorisée. La case « fait » répond aussi `simulation: false`, d'où la valeur.
const simulee = (r: unknown): r is { message?: string } =>
  typeof r === 'object' && r !== null && 'simulation' in r && r.simulation === true;
// Modifier ou créer une tâche en simulation n'a rien changé : cela se signale comme un refus.
const verifier = (r: unknown) => {
  if (simulee(r)) throw new Error(r.message ?? "Simulation : rien n'a été modifié.");
};

type Message = { texte: string; annuler?: () => Promise<unknown> };

// Le cockpit de Mon activité : ce que le pilote peut faire maintenant, dans le temps qu'il a. Trois
// repères en tête, trois colonnes, et tout le reste derrière « Plus ».
export function Aujourdhui({
  slug,
  inbox,
  onInbox,
  onSujet,
  version = 0,
  aConfirmer,
  rubriques,
}: {
  slug: string;
  // Nom de la boîte (« Inbox » ou « À traiter ») et ce qu'elle contient (« 3 à traiter »).
  inbox: { nom: string; etat: string };
  onInbox: () => void;
  // Un sujet de l'Inbox a été coché ou rouvert ici : son compteur a changé.
  onSujet?: () => void;
  // Change quand l'Inbox a pu modifier le jour : l'écran se relit.
  version?: number;
  // Blocs de l'agenda que l'OS n'a pas su classer.
  aConfirmer: number;
  rubriques: Rubrique[];
}) {
  const [maintenant, setMaintenant] = useState(() => Date.now());
  // Le jour du cockpit est celui de Paris. Il suit l'horloge : un onglet resté ouvert la nuit
  // affiche le bon jour au matin.
  const jour = jourParis(new Date(maintenant).toISOString());
  // Le jour lu reste avec ses données : passé minuit, celles de la veille ne valent plus.
  const [lu, setLu] = useState<{ jour: string; donnees: JourCockpit } | null>(null);
  const donnees = lu?.jour === jour ? lu.donnees : null;
  const [erreur, setErreur] = useState<string | null>(null);
  const [erreurAction, setErreurAction] = useState<string | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [messageTenu, setMessageTenu] = useState(false);
  const [attente, setAttente] = useState<Record<string, 'fait' | 'autre'>>({});
  const [choix, setChoix] = useState<ChoixDeTemps | null>(null);
  const [plusTardOuvert, setPlusTardOuvert] = useState<boolean | null>(null);
  const [tousLesFaits, setTousLesFaits] = useState(false);
  const [travaillerQuandMeme, setTravaillerQuandMeme] = useState<string | null>(null);
  const [ajout, setAjout] = useState('');
  const [fenetre, setFenetre] = useState<string | null>(null);
  // Fenêtre de la semaine : le lundi à valider, ou '' pour la semaine suivante.
  const [semaine, setSemaine] = useState<string | null>(null);
  const [mission, setMission] = useState<CandidatCockpit | null>(null);
  const [relances, setRelances] = useState<CandidatCockpit[] | null>(null);
  const { bilan, alerte: routinesBloquees } = useBilanRoutines(slug);
  const titreAFaire = useRef<HTMLHeadingElement>(null);
  // Les écritures partent l'une après l'autre. Elles n'attendent jamais une lecture : celle-ci est
  // numérotée, et ignorée si une autre lecture ou une écriture a commencé depuis.
  const file = useRef<Promise<unknown>>(Promise.resolve());
  const lecture = useRef(0);
  const occupees = useRef(new Set<string>());

  const enFile = useCallback(<T,>(appel: () => Promise<T>): Promise<T> => {
    const suite = file.current.then(appel);
    file.current = suite.catch(() => undefined);
    return suite;
  }, []);
  const relire = useCallback(async () => {
    const numero = ++lecture.current;
    try {
      const recu = await fetchJourCockpit(slug, jour);
      if (numero !== lecture.current) return;
      setLu({ jour, donnees: recu });
      setErreur(null);
    } catch (e) {
      if (numero !== lecture.current) return;
      setErreur(messageDe(e));
      throw e;
    }
  }, [slug, jour]);
  const charger = useCallback(() => {
    setErreur(null);
    relire().catch(() => undefined);
  }, [relire]);
  useEffect(charger, [charger, version]);

  useEffect(() => {
    const minute = setInterval(() => setMaintenant(Date.now()), 30_000);
    // Une tâche faite ailleurs ou un rendez-vous ajouté : relus au retour sur l'onglet, et de temps
    // en temps. Un échec garde l'écran et se signale, la relecture suivante le rattrape.
    const rafraichir = () => {
      if (document.visibilityState !== 'visible') return;
      setMaintenant(Date.now());
      relire().catch(() => undefined);
    };
    const relecture = setInterval(rafraichir, RELECTURE);
    document.addEventListener('visibilitychange', rafraichir);
    return () => {
      clearInterval(minute);
      clearInterval(relecture);
      document.removeEventListener('visibilitychange', rafraichir);
    };
  }, [relire]);

  const enPreparation = Object.values(donnees?.selection.relances ?? {}).some((r) => r.preparation);
  useEffect(() => {
    if (!enPreparation) return;
    const id = setInterval(() => relire().catch(() => undefined), RELECTURE_PREPARATION);
    return () => clearInterval(id);
  }, [enPreparation, relire]);

  useEffect(() => {
    if (!message || messageTenu) return;
    const id = setTimeout(() => setMessage(null), DUREE_MESSAGE);
    return () => clearTimeout(id);
  }, [message, messageTenu]);

  // Une action sur une carte (ou sur `cle`) : un double clic n'en lance qu'une, et l'écran relit le
  // jour même après un échec pour ne jamais montrer un état supposé.
  const agir = async (
    cle: string,
    action: () => Promise<unknown>,
    {
      genre = 'autre',
      dire,
    }: { genre?: 'fait' | 'autre'; dire?: (reponse: unknown) => Message } = {},
  ): Promise<boolean> => {
    if (occupees.current.has(cle)) return false;
    occupees.current.add(cle);
    setAttente((a) => ({ ...a, [cle]: genre }));
    setErreurAction(null);
    setMessage(null);
    lecture.current += 1;
    const origine = document.activeElement;
    let reussi = false;
    try {
      const reponse = await enFile(action);
      reussi = true;
      if (dire) setMessage(dire(reponse));
    } catch (e) {
      setErreurAction(messageDe(e));
    }
    await relire().catch(() =>
      setErreurAction((e) => e ?? "C'est enregistré, mais l'écran n'a pas pu se recharger."),
    );
    occupees.current.delete(cle);
    setAttente((a) => Object.fromEntries(Object.entries(a).filter(([k]) => k !== cle)));
    // La carte a changé de colonne : le clavier repart de la liste, pas du haut de la page.
    setTimeout(() => {
      if (origine && !origine.isConnected && document.activeElement === document.body)
        titreAFaire.current?.focus();
    }, 0);
    return reussi;
  };

  const commencer = (c: CandidatCockpit) => {
    const avant = donnees?.selection.enCours;
    void agir(c.id, () => mettreEnCours(slug, jour, c.id), {
      ...(avant
        ? {
            dire: () => ({
              texte: `Remise à faire : ${avant.titre}`,
              annuler: () => mettreEnCours(slug, jour, avant.id),
            }),
          }
        : {}),
    }).then((reussi) => {
      if (reussi && c.ecran) location.hash = c.ecran;
    });
  };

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
    const cocher = async (fait: boolean) => {
      const r = await marquer(fait);
      if (genre === 'sujet') onSujet?.();
      return r;
    };
    void agir(c.id, () => cocher(true), {
      genre: 'fait',
      // En simulation, la tâche est bien faite dans l'OS, mais HubSpot la garde ouverte. La rouvrir
      // passerait par HubSpot, donc serait refusé : pas d'« Annuler ».
      dire: (r) =>
        simulee(r)
          ? { texte: `Terminé dans l'OS seulement, HubSpot n'a pas été modifié : ${c.titre}` }
          : { texte: `Terminé : ${c.titre}`, annuler: () => cocher(false) },
    });
  };

  const reporter = (cle: string, cartes: CandidatCockpit[], quand: string) => {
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
            ? `Reporté ${quand} : ${taches[0]?.titre}`
            : `${taches.length} tâches reportées ${quand}`,
        annuler: () => annulerReportDuJour(slug, jour, avant),
      }),
    });
  };

  const ajouter = () => {
    const titre = ajout.trim();
    if (!titre) return;
    void agir('ajout', async () => {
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
    }).then((reussi) => {
      if (reussi) setAjout('');
    });
  };

  const fermerFenetre = () => {
    setFenetre(null);
    relire().catch(() => undefined);
  };

  // Les cartes relancées ont quitté la liste : le clavier repart de son titre.
  const fermerRelances = (echecs: number) => {
    setRelances(null);
    setErreurAction(
      echecs > 0 ? `${echecs} tâche${echecs > 1 ? 's' : ''} à reporter de nouveau.` : null,
    );
    relire()
      .catch(() => undefined)
      .finally(() =>
        setTimeout(() => {
          if (document.activeElement === document.body) titreAFaire.current?.focus();
        }, 0),
      );
  };

  const d = donnees;
  const s = d?.selection;
  const nomEspace = (espace: string) =>
    espace === slug ? 'Mon activité' : (d?.mandats.find((m) => m.slug === espace)?.nom ?? espace);
  // « à jeudi », ou « au lundi 4 janvier » quand le nom du jour ne suffit plus.
  const quand = !s
    ? ''
    : Date.parse(s.reporterAu) - Date.parse(jour) < 7 * 86_400_000
      ? `à ${jourEnLettres(s.reporterAu, { weekday: 'long' })}`
      : `au ${jourEnLettres(s.reporterAu, { weekday: 'long', day: 'numeric', month: 'long' })}`;
  const lundi = d?.semaineAValider;
  const echecs = bilan?.echecs ?? [];
  const [echec] = echecs;

  const alertes: Alerte[] = [
    ...(erreur
      ? [
          {
            texte: d
              ? `L'écran n'a pas pu se mettre à jour : ${erreur}`
              : `Programme du jour indisponible : ${erreur}`,
            action: 'Réessayer',
            agir: charger,
          },
        ]
      : []),
    ...(routinesBloquees ? [routinesBloquees] : []),
    ...(d?.agenda === 'erreur'
      ? [
          {
            texte: 'Agenda indisponible : le temps libre affiché peut être faux.',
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
    ...(lundi
      ? [
          {
            texte: `Semaine du ${jourEnLettres(lundi, { day: 'numeric', month: 'long' })} à valider`,
            action: 'Valider la semaine',
            agir: () => setSemaine(lundi),
          },
        ]
      : []),
    ...(aConfirmer > 0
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

  const temps = s ? fenetreDeTemps(s, maintenant) : null;
  const off = !!s?.off && travaillerQuandMeme !== jour;
  const possibles = temps ? choixPossibles(temps) : [];
  // Un choix que l'heure a rendu impossible (30 min, à 20 min du rendez-vous) laisse la place à
  // celui par défaut.
  const choisi =
    temps && (choix !== null && possibles.includes(choix) ? choix : choixParDefaut(temps));
  const minutes = choisi === 'borne' ? (temps?.minutes ?? 0) : (choisi ?? 0);
  const pris = s ? resteEnCours(s.enCours, maintenant) : 0;
  const tri = remplir(s?.candidats ?? [], minutes - pris);
  const listeOuverte = plusTardOuvert ?? tri.cartes.length === 0;
  const faits = s ? (tousLesFaits ? s.faits : s.faits.slice(0, FAITS_VISIBLES)) : [];
  const nbTaches = s ? s.candidats.filter((c) => c.genre === 'tache').length : 0;

  // Un mail préparé répond à toutes les tâches de la personne, même ouvert depuis l'une d'elles.
  const memePersonne = (x: CandidatCockpit) =>
    (s?.candidats ?? []).filter(
      (c) => c.mail === 'prete' && c.espace === x.espace && personneDe(c) === personneDe(x),
    );

  const carte = (c: CandidatCockpit, rang: 'premiere' | 'suivante' | 'secondaire') => (
    <Carte
      key={c.id}
      carte={c}
      espace={nomEspace(c.espace)}
      reporterAu={quand}
      attente={attente[c.id] ?? null}
      premiere={rang === 'premiere'}
      secondaire={rang === 'secondaire'}
      onCommencer={(x) => (x.mail === 'prete' ? setRelances(memePersonne(x)) : commencer(x))}
      onConfier={setMission}
      onFait={finir}
      onReporter={(x) => reporter(x.id, [x], quand)}
      onDuree={(x, m) =>
        void agir(x.id, () => changerDureeTache(slug, jour, { slug: x.espace, id: x.sourceId }, m))
      }
    />
  );

  // Où en est la préparation des relances d'un espace, pour celles que Claude écrira.
  const preparation = (l: LigneCockpit) => {
    const routine = s?.relances[l.espace];
    if (l.genre !== 'mails' || l.mail !== 'attendue' || !routine) return undefined;
    if (routine.preparation === 'en_cours')
      return { etat: 'Claude les prépare en ce moment', possible: false };
    if (routine.preparation) return { etat: 'Claude va bientôt les préparer', possible: false };
    const pretes = new Set(
      s.candidats.filter((c) => c.mail === 'prete' && c.espace === l.espace).map(personneDe),
    );
    const possible = pretes.size < routine.max;
    const etat = `Claude en prépare ${routine.max} à la fois`;
    return {
      etat: possible ? etat : `${etat} : relisez d’abord celles qui sont prêtes`,
      possible,
    };
  };

  const ligne = (l: LigneCockpit, rang: 'premiere' | 'suivante' | 'secondaire') =>
    l.genre === 'mails' ? (
      <CarteMails
        key={l.id}
        mails={l}
        espace={nomEspace(l.espace)}
        reporterAu={quand}
        attente={!!attente[l.id]}
        premiere={rang === 'premiere'}
        secondaire={rang === 'secondaire'}
        preparation={preparation(l)}
        onLancer={() => {
          if (l.mail === 'attendue') {
            void agir(l.id, () => lancerRoutine(l.espace, 'quotidienne'), {
              dire: () => ({ texte: 'Claude prépare les relances. Elles arriveront ici.' }),
            });
            return;
          }
          const ecran = l.campagne && l.taches[0]?.ecran;
          if (ecran) location.hash = ecran;
          else setRelances(l.taches);
        }}
        onReporter={() => reporter(l.id, l.taches, quand)}
      >
        {l.taches.map((c) => carte(c, 'secondaire'))}
      </CarteMails>
    ) : (
      carte(l, rang)
    );

  const rendezVous = (() => {
    if (!s || !temps) return { nom: 'Prochain rendez-vous', valeur: erreur ? 'Indisponible' : '…' };
    if (s.off) return { nom: "Aujourd'hui", valeur: "Jour off, d'après l'agenda" };
    if (d?.agenda !== 'ok') return { nom: 'Rendez-vous', valeur: 'Agenda indisponible' };
    if (temps.enRdv)
      return {
        nom: `En ce moment, jusqu'à ${heureLisible(temps.enRdv.fin)}`,
        valeur: temps.enRdv.titre,
      };
    if (temps.prochain)
      return {
        nom: `Prochain rendez-vous à ${heureLisible(temps.prochain.debut)}`,
        valeur: temps.prochain.titre,
      };
    return { nom: 'Rendez-vous', valeur: "Plus aucun aujourd'hui" };
  })();
  const cap = (() => {
    if (!d) return erreur ? 'Indisponible' : '…';
    const { objectifMensuel, rythme, actifs } = d.ouJenSuis;
    if (objectifMensuel <= 0) return 'À définir';
    const n = `${actifs.nombre} mandat${actifs.nombre > 1 ? 's' : ''}`;
    return rythme ? `${n} sur ${rythme.mandatsNecessaires}` : n;
  })();

  const contenus: Record<string, { titre: string; contenu: ReactNode; large?: boolean }> = {
    ...Object.fromEntries(rubriques.map((r) => [r.id, { ...r, large: true }])),
    jour: {
      titre: 'Les rendez-vous du jour',
      contenu:
        s && s.agenda.length > 0 ? (
          <ul className="aj-agenda">
            {s.agenda.map((a) => (
              <li key={`${a.debut}${a.titre}`}>
                <span className="num">
                  {heureLisible(a.debut)} à {heureLisible(a.fin)}
                </span>
                <span>
                  {a.titre}
                  {a.reserve && <span className="aj-discret">créneau réservé, à remplir</span>}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">
            {d?.agenda === 'ok'
              ? "Aucun rendez-vous aujourd'hui."
              : "L'agenda n'a pas pu être lu : les rendez-vous manquent."}
          </p>
        ),
    },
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

  return (
    <section className="aj" aria-label="Aujourd'hui">
      <div className="aj-panneau">
        <header className="aj-tete">
          <div>
            <h2>Aujourd&apos;hui</h2>
            <p>{jourEnLettres(jour, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
          </div>
          <MenuPlus entrees={menu} />
        </header>

        <div className="aj-reperes">
          <button type="button" onClick={() => setFenetre('jour')} disabled={!d}>
            <span>{rendezVous.nom}</span>
            <strong>{rendezVous.valeur}</strong>
          </button>
          <button type="button" onClick={onInbox}>
            {/* Zone « status » atomique : le compte s'annonce avec son nom, sans déplacer le focus. */}
            <span role="status" aria-atomic="true">
              <span>{inbox.nom}</span> <strong>{inbox.etat}</strong>
            </span>
          </button>
          <button type="button" onClick={() => setFenetre('cap')} disabled={!d}>
            <span>Cap du mois</span>
            <strong>{cap}</strong>
          </button>
        </div>
      </div>

      <Alertes alertes={alertes} />
      {erreurAction && (
        <p className="alert amber" role="alert">
          {erreurAction}
        </p>
      )}

      {!s && !erreur && (
        <>
          <p className="sr-only" role="status">
            Chargement du programme du jour
          </p>
          <div className="aj-temps attente" aria-hidden="true" />
          <div className="aj-colonnes" aria-hidden="true">
            <div className="aj-colonne attente" />
            <div className="aj-colonne attente" />
            <div className="aj-colonne attente" />
          </div>
        </>
      )}

      {s && temps && !off && (
        <div className="aj-temps">
          <h3 id="aj-temps-titre">
            {temps.enRdv
              ? `Après le rendez-vous, à ${heureLisible(temps.depart)}`
              : "J'ai devant moi"}
          </h3>
          <div className="aj-choix" role="group" aria-labelledby="aj-temps-titre">
            {possibles.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={c === choisi}
                onClick={() => {
                  setChoix(c);
                  setPlusTardOuvert(null);
                }}
              >
                {c === 'borne' && temps.borne !== null
                  ? `Jusqu'à ${heureLisible(temps.borne)} (${duree(temps.minutes ?? 0)})`
                  : `${c} min`}
              </button>
            ))}
          </div>
        </div>
      )}

      {s && (
        <div className={`aj-colonnes${s.enCours ? ' occupee' : ''}`}>
          <section className="aj-colonne a-faire" aria-labelledby="aj-a-faire">
            <h3 id="aj-a-faire" ref={titreAFaire} tabIndex={-1}>
              À faire
              {!off && tri.minutes > 0 && <small>environ {duree(tri.minutes)}</small>}
            </h3>
            {off ? (
              <div className="aj-vide">
                <p>
                  Rien n&apos;est prévu aujourd&apos;hui.
                  {nbTaches > 0 &&
                    (nbTaches === 1 ? ' Une tâche attend.' : ` ${nbTaches} tâches attendent.`)}
                </p>
                <div className="aj-actions">
                  {nbTaches > 0 && (
                    <button
                      type="button"
                      className="btn primary"
                      aria-busy={!!attente.off}
                      onClick={() => reporter('off', s.candidats, quand)}
                    >
                      Reporter {quand}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setTravaillerQuandMeme(jour)}
                  >
                    Travailler quand même
                  </button>
                </div>
              </div>
            ) : (
              <>
                {tri.cartes.length > 0 ? (
                  <ul className="aj-liste">
                    {tri.cartes.map((c, i) =>
                      ligne(c, i === 0 && !s.enCours ? 'premiere' : 'suivante'),
                    )}
                  </ul>
                ) : (
                  <p className="aj-vide">
                    {s.candidats.length === 0
                      ? "Tout est fait pour aujourd'hui."
                      : s.candidats.every((c) => c.mail === 'attendue')
                        ? 'Il ne reste que des relances à préparer.'
                        : pris >= minutes
                          ? 'Ce temps est pris par la carte en cours.'
                          : 'Rien ne tient dans ce temps.'}
                  </p>
                )}
                {tri.urgentes.length > 0 && (
                  <p className="aj-urgence">
                    {tri.urgentes.length === 1
                      ? `Urgent, mais ne tient pas ici : ${tri.urgentes[0]?.titre} (${duree(tri.urgentes[0]?.minutes ?? 0)})`
                      : `${tri.urgentes.length} urgences ne tiennent pas ici. Elles sont en tête de « Plus tard ».`}
                  </p>
                )}
                <form
                  className="aj-ajout"
                  onSubmit={(e) => {
                    e.preventDefault();
                    ajouter();
                  }}
                >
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
                {tri.plusTard.length > 0 && (
                  <>
                    <button
                      type="button"
                      className="aj-deplier"
                      aria-expanded={listeOuverte}
                      onClick={() => setPlusTardOuvert(!listeOuverte)}
                    >
                      Plus tard ({tri.plusTard.length})
                    </button>
                    {listeOuverte && (
                      <ul className="aj-liste">
                        {tri.plusTard.map((c) => ligne(c, 'secondaire'))}
                      </ul>
                    )}
                  </>
                )}
              </>
            )}
          </section>

          <section className="aj-colonne en-cours" aria-labelledby="aj-en-cours">
            <h3 id="aj-en-cours">En cours</h3>
            {s.enCours ? (
              <EnCours
                carte={s.enCours}
                espace={nomEspace(s.enCours.espace)}
                nomInbox={inbox.nom}
                attente={!!attente[s.enCours.id]}
                onFini={finir}
                onPause={(c) => void agir(c.id, () => mettreEnCours(slug, jour, null))}
                onInbox={onInbox}
              />
            ) : (
              <p className="aj-vide">Rien en cours.</p>
            )}
          </section>

          <section className="aj-colonne fait" aria-labelledby="aj-fait">
            <h3 id="aj-fait">Fait {s.faits.length > 0 && <small>{s.faits.length}</small>}</h3>
            {faits.length > 0 ? (
              <ul className="aj-liste">
                {faits.map((f) => (
                  <li key={f.id} className="aj-carte faite">
                    <p className="aj-espace">{nomEspace(f.espace)}</p>
                    <p className="aj-titre">{f.titre}</p>
                    <p className="aj-meta">{heureLisible(f.faitAt)}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="aj-vide">Rien de terminé pour le moment.</p>
            )}
            {s.faits.length > FAITS_VISIBLES && (
              <button
                type="button"
                className="aj-deplier"
                aria-expanded={tousLesFaits}
                onClick={() => setTousLesFaits(!tousLesFaits)}
              >
                {tousLesFaits ? 'Voir les derniers' : `Tout voir (${s.faits.length})`}
              </button>
            )}
          </section>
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

function EnCours({
  carte,
  espace,
  nomInbox,
  attente,
  onFini,
  onPause,
  onInbox,
}: {
  carte: CandidatCockpit & { depuis: string };
  espace: string;
  nomInbox: string;
  attente: boolean;
  onFini: (c: CandidatCockpit) => void;
  onPause: (c: CandidatCockpit) => void;
  onInbox: () => void;
}) {
  const lien = carte.ecran ?? carte.fiche;
  return (
    <div className="aj-carte active" aria-busy={attente}>
      <p className="aj-espace">{espace}</p>
      <p className="aj-titre">{carte.titre}</p>
      <Note texte={carte.note} />
      <p className="aj-meta">
        Commencé à {heureLisible(carte.depuis)}, {duree(carte.minutes)} prévues
      </p>
      {lien && (
        <a className="aj-lien" href={lien}>
          {carte.campagne
            ? 'Revenir à la campagne'
            : carte.ecran
              ? 'Revenir à la séance'
              : 'Ouvrir la fiche'}
        </a>
      )}
      {carte.genre === 'sujet' && (
        <button type="button" className="aj-lien" onClick={onInbox}>
          Ouvrir « {nomInbox} »
        </button>
      )}
      <div className="aj-actions">
        <button type="button" className="btn go" onClick={() => onFini(carte)}>
          Terminé
        </button>
        <button type="button" className="btn ghost" onClick={() => onPause(carte)}>
          Remettre à faire
        </button>
      </div>
    </div>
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
