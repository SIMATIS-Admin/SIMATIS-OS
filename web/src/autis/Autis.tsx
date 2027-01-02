import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { appliConnait, prevenirAppli, suivreAppli, type OrdreAppli } from './appli.js';
import { BibliothequeAutis } from './bibliotheque.js';
import { ChoisirDossier } from './ChoisirDossier.js';
import { ChoisirFiche } from './ChoisirFiche.js';
import {
  ACCUEIL,
  ARCHIVES,
  contexteNote,
  dureeNote,
  enTraitement,
  estEnregistrement,
  nomAffiche,
  notesDu,
  sansAccents,
  TOUS,
  type Lieu,
} from './classement.js';
import { CreerTache } from './CreerTache.js';
import { DockCapture } from './DockCapture.js';
import { cheminsDossiers } from './dossiers.js';
import { Fenetre, type Ancre } from './Fenetre.js';
import {
  DialogueSession,
  disponible,
  LecteurSession,
  PartiesSession,
  type ModeSession,
} from './GestionSessions.js';
import { Icone } from './Icone.js';
import { ListeEnregistrements } from './ListeEnregistrements.js';
import { MicrophoneAutis } from './microphone.js';
import { archiverNotes, rangerNotes, retablir, type Bilan, type Etat } from './rangement.js';
import { FenetreDossier, PucesDossiers, RangementNotes } from './RangementNotes.js';
import { ReglagesRelecture } from './ReglagesRelecture.js';
import { Rubriques, rubriqueDemandee, type Rubrique } from './Rubriques.js';
import { ConversationScribe } from './scribe/conversation.js';
import { ReglagesScribe } from './scribe/ReglagesScribe.js';
import { Scribe } from './scribe/Scribe.js';
import { StockageLocal } from './stockage.js';
import { SyntheseSession, exporterSession } from './SyntheseSession.js';
import { TexteNote } from './TexteNote.js';
import { TriSuite } from './TriSuite.js';
import { TitreNote } from './TitreNote.js';
import type { Brouillon, DossierAutis } from './types.js';
import { VeilleAutis, type ProtectionVeille } from './veille.js';
import './autis.css';

type FenetreOuverte =
  | { type: 'ranger'; ids: string[]; ancre?: Ancre }
  | { type: 'menu'; id: string; ancre?: Ancre }
  | { type: 'fiche'; id: string; ancre?: Ancre }
  | { type: 'tache'; id: string; action: string; repere: string; ancre?: Ancre }
  | { type: 'dossier'; edition?: DossierAutis; ancre?: Ancre }
  | { type: 'session'; note: Brouillon; mode: ModeSession };

const VISIO_EN_COURS = 'Terminez la visio en cours pour enregistrer dans le carnet.';
const TITRE_LISTE = '#autis-titre-liste';
const NOTE_OUVERTE = '.autis-editeur';
const ligne = (id: string) =>
  `[data-ligne="${id}"] .autis-ouvrir, [data-ligne="${id}"] input[type="checkbox"]`;

export function Autis({ bibliotheque }: { bibliotheque?: BibliothequeAutis }) {
  const [, actualiser] = useState(0);
  const [b] = useState(
    () =>
      bibliotheque ?? new BibliothequeAutis(new StockageLocal(), () => actualiser((v) => v + 1)),
  );
  const [charge, setCharge] = useState(false);
  const [id, setId] = useState<string | null>(() => {
    const note = new URLSearchParams(window.location.search).get('note');
    return note && /^[0-9a-f-]{36}$/i.test(note) ? note : null;
  });
  const [recherche, setRecherche] = useState('');
  const [rubrique, setRubrique] = useState<Rubrique>(() =>
    rubriqueDemandee(new URLSearchParams(window.location.search).get('rubrique')),
  );
  const [scribe] = useState(() => new ConversationScribe(() => actualiser((v) => v + 1)));
  const [dossierClasseur, setLieu] = useState<Lieu>(ACCUEIL);
  // Les enregistrements se montrent tous ensemble ; seul le Classeur suit les dossiers.
  const enregistrements = rubrique === 'enregistrements';
  const lieu = enregistrements ? TOUS : dossierClasseur;
  const [tri, setTri] = useState('recent');
  const [renomme, setRenomme] = useState<string | null>(null);
  const [nomRefuse, setNomRefuse] = useState<{ id: string; nom: string } | null>(null);
  const [choix, setChoix] = useState<Set<string> | null>(null);
  const [suite, setSuite] = useState<string[] | null>(null);
  const [fenetre, setFenetre] = useState<FenetreOuverte | null>(null);
  const [annulation, setAnnulation] = useState<{ texte: string; avant: Etat[] } | null>(null);
  const parametres = new URLSearchParams(window.location.search);
  const cadreMac = parametres.get('cadre') === 'mac';
  const reglagesAppli = parametres.get('reglages') === 'appli';
  const rubriquesAppli = cadreMac && parametres.get('rubriques') === 'appli';
  const protectionNative = cadreMac && appliConnait('autisCapture');
  const [reglages, setReglages] = useState(false);
  const [aide, setAide] = useState(false);
  const [message, setMessage] = useState('');
  const [ecoute, setEcoute] = useState<string | null>(null);
  const [preparation, setPreparation] = useState(false);
  const [attente, setAttente] = useState(false);
  const [secondes, setSecondes] = useState(0);
  const [protection, setProtection] = useState<ProtectionVeille>('active');
  const [pause, setPause] = useState<string | null>(null);
  /** L’appli Mac enregistre une visio : le micro lui appartient. */
  const [visio, setVisio] = useState(false);
  /** Moment où le raccourci du Mac a demandé à parler au scribe. */
  const [demande, setDemande] = useState<number | null>(null);
  const contenu = useRef<HTMLDivElement>(null);
  const position = useRef(0);
  const viser = useRef<string[]>([]);
  const origine = useRef<Element | null>(null);
  const voisinesOuverture = useRef<string[]>([]);
  const micro = useRef<MicrophoneAutis | null>(null);
  const lireNiveau = useCallback(() => micro.current?.niveau() ?? null, []);
  // Temps déjà enregistré avant la prise en cours : une pause ou une reprise ne le perd pas.
  const acquis = useRef(0);
  const fin = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    prevenirAppli('autisCapture', !!ecoute || preparation);
    return () => prevenirAppli('autisCapture', false);
  }, [ecoute, preparation]);
  useEffect(() => {
    if (ecoute) prevenirAppli('autisDuree', secondes);
  }, [ecoute, secondes]);
  const scribeActif = scribe.etat !== 'repos';
  useEffect(() => {
    prevenirAppli('autisScribe', scribeActif);
    return () => prevenirAppli('autisScribe', false);
  }, [scribeActif]);
  useEffect(() => {
    void b
      .charger()
      .then(() => setCharge(true))
      .catch(() => {
        setMessage(
          'Le stockage de cet appareil ne peut pas être ouvert. Vérifiez l’espace disponible puis rechargez Autis.',
        );
        setCharge(true);
      });
    const timer = setInterval(() => {
      void b.synchroniser();
    }, 3000);
    const ligne = () => {
      void b.synchroniser();
    };
    window.addEventListener('online', ligne);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', ligne);
      void micro.current?.arreter();
    };
  }, [b]);
  useEffect(() => {
    if (!ecoute) return;
    const veille = new VeilleAutis(setProtection);
    void veille.activer();
    const prevenir = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', prevenir);
    return () => {
      void veille.relacher();
      window.removeEventListener('beforeunload', prevenir);
    };
  }, [ecoute]);
  useEffect(() => {
    if (!ecoute) return;
    const debut = Date.now();
    setSecondes(acquis.current);
    const timer = setInterval(() => {
      setSecondes(acquis.current + Math.floor((Date.now() - debut) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [ecoute]);
  useEffect(() => {
    // Un autre appareil peut supprimer le dossier affiché.
    if (
      b.connecte &&
      ![ACCUEIL, TOUS, ARCHIVES].includes(dossierClasseur) &&
      !b.dossiers.dossiers.some((d) => d.id === dossierClasseur)
    )
      setLieu(TOUS);
  }, [b.connecte, b.dossiers, dossierClasseur]);
  const note = id ? b.notes.get(id) : undefined;
  const captee = ecoute ?? pause;
  const microPris = !!captee || preparation || visio;
  const aRacine = !reglages && !aide && !note && !suite;
  const surScribe = aRacine && rubrique === 'scribe';
  const surListe = aRacine && !surScribe;
  useLayoutEffect(() => {
    if (contenu.current) contenu.current.scrollTop = surListe ? position.current : 0;
  }, [surListe, id]);
  // Le focus attend la fin de l’action : pendant celle-ci, les commandes sont désactivées.
  useEffect(() => {
    if (attente || !viser.current.length) return;
    const cible = viser.current
      .map((s) => document.querySelector<HTMLElement>(s))
      .find((e) => e && !e.hasAttribute('disabled'));
    viser.current = [];
    // Pendant l’attente, on a pu commencer autre chose : ne reprendre qu’un focus sans usage.
    const actuel = document.activeElement;
    const libre =
      !actuel ||
      actuel === document.body ||
      actuel.hasAttribute('disabled') ||
      // Safari ne donne pas le focus au bouton cliqué : il reste là où il était au départ.
      (actuel === origine.current && !actuel.matches('input, textarea'));
    if (!libre) return;
    cible?.focus({ preventScroll: cible.matches(TITRE_LISTE) });
  });
  // Une autre session peut supprimer l’enregistrement pendant que sa fenêtre est ouverte.
  const fenetreVide =
    (fenetre?.type === 'ranger' && !fenetre.ids.some((i) => b.notes.has(i))) ||
    ((fenetre?.type === 'menu' || fenetre?.type === 'fiche' || fenetre?.type === 'tache') &&
      !b.notes.has(fenetre.id));
  useEffect(() => {
    if (fenetreVide) setFenetre(null);
  }, [fenetreVide]);
  const chemins = new Map(cheminsDossiers(b.dossiers.dossiers).map((d) => [d.id, d.chemin]));
  const nomLieu = (l: Lieu) =>
    l === ACCUEIL
      ? b.nomAccueil
      : l === TOUS
        ? 'Tous les enregistrements'
        : l === ARCHIVES
          ? 'Archives'
          : (chemins.get(l) ?? 'Dossier');
  const nomRubrique = enregistrements
    ? 'Enregistrements'
    : rubrique === 'scribe'
      ? 'Le scribe'
      : nomLieu(lieu);
  const filtre = sansAccents(recherche.trim());
  // On cherche ce dont on a oublié la place : toute recherche sort du dossier ouvert.
  const portee = filtre && lieu !== ARCHIVES ? TOUS : lieu;
  const trouvees = (l: Lieu) =>
    notesDu(b.notes.values(), l).filter(
      (n) =>
        (!enregistrements || estEnregistrement(n)) &&
        sansAccents(`${n.titre} ${nomAffiche(n)} ${n.texte}`).includes(filtre),
    );
  const visibles = trouvees(portee).sort((a, c) =>
    tri === 'nom'
      ? nomAffiche(a).localeCompare(nomAffiche(c), 'fr', { numeric: true })
      : tri === 'ancien'
        ? a.creeLe.localeCompare(c.creeLe)
        : c.creeLe.localeCompare(a.creeLe),
  );
  const archivees = filtre && portee !== ARCHIVES ? trouvees(ARCHIVES).length : 0;
  const titreListe = !filtre
    ? nomRubrique
    : `Résultats dans ${enregistrements ? 'les enregistrements' : portee === ARCHIVES ? 'les archives' : 'tous les dossiers'}`;
  const bloquee = ecoute === note?.id || preparation || (!!note && enTraitement(note));
  // Revenir à la liste ou ouvrir une note pendant l’attente a déjà choisi où aller.
  const viserSiLibre = (cibles: string[]) => {
    if (!viser.current.length) viser.current = cibles;
  };
  const garde = async (action: () => Promise<void>) => {
    origine.current = document.activeElement;
    setAttente(true);
    setMessage('');
    setAnnulation(null);
    try {
      await action();
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : 'La demande n’a pas abouti. Votre note reste disponible.',
      );
    } finally {
      setAttente(false);
    }
  };
  // Sur la liste, on retient la position pour la retrouver au retour.
  const quitterListe = () => {
    if (surListe) position.current = contenu.current?.scrollTop ?? 0;
    setRenomme(null);
    setChoix(null);
    setSuite(null);
    setAide(false);
    setReglages(false);
  };
  const ouvrir = (cible: string | null) => {
    if (cible && surListe) voisinesOuverture.current = voisines([cible]);
    if (cible) viser.current = [NOTE_OUVERTE];
    quitterListe();
    setAnnulation(null);
    setId(cible);
  };
  const ouvrirReglages = useRef(() => {});
  ouvrirReglages.current = () => {
    quitterListe();
    setReglages(true);
  };
  useEffect(() => {
    const ouvrirDepuisAppli = () => ouvrirReglages.current();
    window.addEventListener('autis-reglages', ouvrirDepuisAppli);
    return () => window.removeEventListener('autis-reglages', ouvrirDepuisAppli);
  }, []);
  const suivre = useRef<(ordre: OrdreAppli) => void>(() => {});
  suivre.current = (o) => {
    if (o.ordre === 'visio') {
      if (o.valeur) scribe.arreter();
      setVisio(o.valeur);
    } else if (o.ordre === 'taire') {
      scribe.arreter();
      setDemande(null);
    }
    // Le micro s’ouvre pour une prise : l’appli garde la rubrique où elle commence.
    else if (preparation) prevenirAppli('autisRubrique', rubrique);
    else {
      // Un clic dans l’appli ne retire pas le focus : sans cela, le nom en cours de saisie se perdrait.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      changerRubrique(o.ordre === 'rubrique' ? o.valeur : 'scribe');
      setDemande(o.ordre === 'parler' ? Date.now() : null);
    }
  };
  useEffect(() => {
    const cesser = suivreAppli((o) => suivre.current(o));
    prevenirAppli('autisPret', true);
    return cesser;
  }, []);
  const affichee = reglages ? 'reglages' : rubrique;
  const annoncee = useRef(affichee);
  useEffect(() => {
    if (annoncee.current === affichee) return;
    annoncee.current = affichee;
    prevenirAppli('autisRubrique', affichee);
  }, [affichee]);
  const retour = () => {
    setReglages(false);
    setAide(false);
    if (reglages || aide) return;
    if (id) viser.current = [ligne(id), ...voisinesOuverture.current, TITRE_LISTE];
    setId(null);
    setAnnulation(null);
  };
  const changerRubrique = (destination: Rubrique) => {
    position.current = 0;
    if (contenu.current) contenu.current.scrollTop = 0;
    setRubrique(destination);
    setRecherche('');
    setRenomme(null);
    setChoix(null);
    setSuite(null);
    setAide(false);
    setReglages(false);
    setId(null);
    setAnnulation(null);
    setFenetre(null);
  };
  const allerA = (destination: Lieu) => {
    changerRubrique('classeur');
    setLieu(destination);
  };
  const ouvrirNouvelle = (nouveau: string, enregistree: boolean) => {
    // Le retour doit montrer la note neuve : une prise parmi les enregistrements, un écrit à trier.
    if (enregistree) changerRubrique('enregistrements');
    else allerA(ACCUEIL);
    voisinesOuverture.current = [];
    viser.current = [NOTE_OUVERTE];
    setId(nouveau);
  };
  const nouvelle = async () => ouvrirNouvelle(await b.nouvelle(), false);
  const voisines = (ids: string[]) => {
    const rang = visibles.findIndex((n) => ids.includes(n.id));
    const autres = visibles.filter((n) => !ids.includes(n.id));
    const suivantes = autres.filter((n) => visibles.indexOf(n) > rang);
    return [...ids, ...suivantes.map((n) => n.id), ...autres.reverse().map((n) => n.id)].map(ligne);
  };
  const conclure = (bilan: Bilan, texte: (nombre: number) => string, refus: string) => {
    if (bilan.avant.length) setAnnulation({ texte: texte(bilan.avant.length), avant: bilan.avant });
    if (bilan.echecs.length)
      setMessage(
        bilan.echecs.length > 1 || bilan.avant.length
          ? `${bilan.echecs.length} non ${refus}. ${bilan.erreur}`
          : bilan.erreur,
      );
  };
  // Restent cochés les échecs, et les lignes masquées par la recherche, jamais concernées.
  const garderCochees = (ids: string[], bilan: Bilan) =>
    setChoix(
      (c) => c && new Set([...c].filter((i) => !ids.includes(i) || bilan.echecs.includes(i))),
    );
  const ranger = (ids: string[], dossierId: string | null) => {
    const focus = note ? ['[data-geste="ranger-note"]'] : [...voisines(ids), TITRE_LISTE];
    return garde(async () => {
      const bilan = await rangerNotes(b, ids, dossierId);
      const ou = dossierId
        ? (cheminsDossiers(b.dossiers.dossiers).find((d) => d.id === dossierId)?.chemin ?? '')
        : b.nomAccueil;
      conclure(
        bilan,
        (n) => (n > 1 ? `${n} enregistrements rangés dans ${ou}` : `Rangé dans ${ou}`),
        bilan.echecs.length > 1 ? 'rangés' : 'rangé',
      );
      garderCochees(ids, bilan);
      viserSiLibre(focus);
    });
  };
  const archiver = (ids: string[], archive: boolean) => {
    const focus = [...voisines(ids), TITRE_LISTE];
    const mot = archive ? 'archivé' : 'restauré';
    return garde(async () => {
      // Archiver une prise en cours de transcription la retirerait de la vue avant son texte.
      const occupees = archive
        ? ids.filter((i) => {
            const n = b.notes.get(i);
            return n && enTraitement(n);
          })
        : [];
      const bilan = await archiverNotes(
        b,
        ids.filter((i) => !occupees.includes(i)),
        archive,
      );
      if (occupees.length) {
        bilan.echecs.push(...occupees);
        bilan.erreur ||= 'Attendez la fin de la transcription.';
      }
      conclure(
        bilan,
        (n) => (n > 1 ? `${n} enregistrements ${mot}s` : `${mot[0]!.toUpperCase()}${mot.slice(1)}`),
        bilan.echecs.length > 1 ? `${mot}s` : mot,
      );
      garderCochees(ids, bilan);
      // La note restaurée reste ouverte ; une autre a pu être ouverte pendant l’attente.
      if (archive && bilan.avant.length)
        setId((actuel) => (actuel && ids.includes(actuel) ? null : actuel));
      viserSiLibre(focus);
    });
  };
  const annuler = () => {
    if (!annulation) return;
    const { texte, avant } = annulation;
    void garde(async () => {
      const { restants, erreur } = await retablir(b, avant);
      if (restants.length) {
        setAnnulation({ texte, avant: restants });
        setMessage(erreur);
      }
      viserSiLibre(
        note ? ['[data-geste="ranger-note"]'] : [...avant.map((e) => ligne(e.id)), TITRE_LISTE],
      );
    });
  };
  const terminer = async (mettreEnPause = false) => {
    const actif = micro.current;
    if (!actif || !ecoute) return;
    micro.current = null;
    setAttente(true);
    try {
      await actif.arreter();
      if (mettreEnPause) setPause(ecoute);
      else {
        await b.fin(ecoute);
        setPause(null);
      }
    } catch {
      setMessage(
        'L’enregistrement a été interrompu. Les morceaux déjà sauvegardés sont conservés.',
      );
    } finally {
      setEcoute(null);
      setAttente(false);
    }
  };
  fin.current = () => terminer();
  const enregistrer = async (reprendre?: string) => {
    if (visio) return setMessage(VISIO_EN_COURS);
    const reprise = reprendre ? b.notes.get(reprendre) : undefined;
    acquis.current = reprendre === pause ? secondes : ((reprise && dureeNote(reprise)) ?? 0);
    // Le micro ne se partage pas : la prise l’emporte sur la conversation.
    scribe.arreter();
    setPreparation(true);
    setMessage('');
    let nouveau: string | null = null;
    try {
      nouveau =
        reprendre ??
        (cadreMac && note && !note.texte && !note.morceaux.length && !note.archive
          ? note.id
          : await b.nouvelle('session'));
      if (nouveau === note?.id) {
        setAide(false);
        setReglages(false);
      } else ouvrirNouvelle(nouveau, true);
      await b.debut(nouveau, !!reprendre);
      const appareil = new MicrophoneAutis();
      let interrompu = false;
      micro.current = appareil;
      await appareil.demarrer(
        (son) => b.piece(nouveau!, son),
        (texte) => {
          interrompu = true;
          setMessage(texte);
          void fin.current();
        },
      );
      if (interrompu) {
        await appareil.arreter();
        await b.fin(nouveau);
        micro.current = null;
        return;
      }
      setEcoute(nouveau);
      setPause(null);
    } catch (e) {
      micro.current = null;
      // Une prise en pause le reste : on pourra la reprendre ou la terminer.
      if (nouveau && nouveau !== pause) await b.fin(nouveau).catch(() => undefined);
      const nom = e instanceof DOMException ? e.name : '';
      setMessage(
        nom === 'NotAllowedError'
          ? 'Autorisez Autis à utiliser le microphone, puis touchez de nouveau « Enregistrer ».'
          : e instanceof Error
            ? e.message
            : 'Le microphone est indisponible. Réessayez.',
      );
    } finally {
      setPreparation(false);
    }
  };
  const copier = async () => {
    if (note) {
      await navigator.clipboard.writeText(note.texte);
      setMessage('Texte copié.');
    }
  };
  const modeEnvoi = note?.envoi?.etat;
  const modifieeDepuisEnvoi =
    modeEnvoi === 'envoye' && (note?.local || note?.envoi?.revision !== note?.revision);
  const motEnvoi =
    modeEnvoi === 'envoye'
      ? modifieeDepuisEnvoi
        ? 'Modifiée depuis le dernier envoi'
        : 'Envoyée au second cerveau'
      : modeEnvoi === 'attente' || modeEnvoi === 'en_cours'
        ? 'Envoi au second cerveau…'
        : modeEnvoi === 'echec'
          ? 'Envoi à reprendre'
          : '';
  // La seconde partie s’efface sur téléphone, où la barre tient sur une ligne.
  const motBouton =
    modeEnvoi === 'echec'
      ? ['Réessayer', ' l’envoi']
      : modeEnvoi === 'attente' || modeEnvoi === 'en_cours'
        ? ['Envoi en cours…']
        : modeEnvoi === 'envoye'
          ? modifieeDepuisEnvoi
            ? ['Envoyer', ' la mise à jour']
            : ['Déjà envoyée']
          : ['Envoyer', ' au second cerveau'];
  const sauvegarde = note?.conflit
    ? 'Brouillon à récupérer'
    : note?.local
      ? 'Sauvegardée sur cet appareil'
      : note?.capture
        ? 'Sauvegarde progressive'
        : b.connecte
          ? 'Sauvegardée sur le Mac mini'
          : 'Copie disponible sur cet appareil';
  const deposer = (cible: string, destination: Lieu) => {
    if (attente || preparation || !b.notes.has(cible)) return;
    if (destination === ARCHIVES) void archiver([cible], true);
    else void ranger([cible], destination || null);
  };
  const noteMenu = fenetre?.type === 'menu' ? b.notes.get(fenetre.id) : undefined;
  const noteFiche =
    fenetre?.type === 'fiche' || fenetre?.type === 'tache' ? b.notes.get(fenetre.id) : undefined;
  const fermerFenetre = () => setFenetre(null);
  const occupe = attente || preparation;
  const dossierOuvert: DossierAutis | undefined =
    portee === ACCUEIL
      ? { id: 'accueil', nom: b.nomAccueil, parentId: null }
      : b.dossiers.dossiers.find((d) => d.id === portee);
  // Une recherche affinée après coup ne doit pas agir sur des lignes devenues invisibles.
  const choisis = choix ? visibles.filter((n) => choix.has(n.id)).map((n) => n.id) : [];
  const triables = visibles.filter((n) => !n.capture && !n.conflit).map((n) => n.id);
  const liste = (
    <section className="autis-carnet" aria-labelledby="autis-titre-liste">
      <div className="autis-liste-titre">
        <h1 id="autis-titre-liste" tabIndex={-1}>
          {titreListe}
        </h1>
        {dossierOuvert && (
          <button
            className="autis-nu autis-carre"
            aria-label={`Modifier le dossier ${dossierOuvert.nom}`}
            title="Modifier le dossier"
            disabled={occupe || !b.connecte}
            onClick={(e) =>
              setFenetre({
                type: 'dossier',
                edition: dossierOuvert,
                ancre: e.currentTarget.getBoundingClientRect(),
              })
            }
          >
            <Icone nom="crayon" />
          </button>
        )}
        <span
          className="autis-compte"
          aria-label={`${visibles.length} enregistrement(s) affiché(s)`}
        >
          {visibles.length}
        </span>
        <div className="autis-titre-actions">
          {choix ? (
            <>
              {!!triables.length && (
                <button
                  className="autis-nu"
                  disabled={occupe}
                  onClick={() =>
                    setChoix(new Set(choisis.length === triables.length ? [] : triables))
                  }
                >
                  {choisis.length === triables.length ? 'Tout décocher' : 'Tout sélectionner'}
                </button>
              )}
              <button
                disabled={occupe}
                onClick={() => {
                  setChoix(null);
                  viser.current = ['[data-geste="choisir"]', TITRE_LISTE];
                }}
              >
                Terminer
              </button>
            </>
          ) : (
            !!triables.length && (
              <>
                {portee === ACCUEIL && (
                  <button
                    disabled={occupe || !b.connecte || !!ecoute || !!pause}
                    onClick={() => {
                      quitterListe();
                      setAnnulation(null);
                      setSuite(triables);
                    }}
                  >
                    Trier à la suite
                  </button>
                )}
                <button
                  className="autis-nu"
                  data-geste="choisir"
                  disabled={occupe || !b.connecte}
                  onClick={() => {
                    setRenomme(null);
                    setAnnulation(null);
                    setChoix(new Set());
                    viser.current = [ligne(triables[0]!)];
                  }}
                >
                  Sélectionner
                </button>
              </>
            )
          )}
        </div>
      </div>
      <div className="autis-filtres">
        <label className="autis-recherche">
          <Icone nom="chercher" />
          <input
            type="search"
            placeholder="Rechercher"
            aria-label="Rechercher un enregistrement"
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
          />
        </label>
        <select aria-label="Trier par" value={tri} onChange={(e) => setTri(e.target.value)}>
          <option value="recent">Plus récents</option>
          <option value="ancien">Plus anciens</option>
          <option value="nom">Nom de A à Z</option>
        </select>
      </div>
      {charge && !b.connecte && (
        <p className="autis-hors-ligne" role="status">
          Mac mini injoignable. Vous pouvez relire et enregistrer ; renommer et ranger reviendront
          avec la connexion.
        </p>
      )}
      {!charge ? (
        <p className="autis-discret" role="status">
          Ouverture de vos notes…
        </p>
      ) : visibles.length ? (
        <ListeEnregistrements
          b={b}
          notes={visibles}
          cheminDe={
            portee === TOUS || portee === ARCHIVES
              ? (n) => nomLieu(n.dossierId ?? ACCUEIL)
              : undefined
          }
          occupe={occupe}
          glissable={cadreMac}
          renomme={renomme}
          setRenomme={(cible, ouvert, clavier) => {
            if (ouvert) setAnnulation(null);
            else if (clavier) viser.current = [`[data-ligne="${cible}"] [data-geste="renommer"]`];
            if (!ouvert) setNomRefuse((refuse) => (refuse?.id === cible ? null : refuse));
            // Un autre nom peut s’être ouvert pendant l’enregistrement de celui-ci.
            setRenomme((actuel) => (ouvert ? cible : actuel === cible ? null : actuel));
          }}
          nomRefuse={nomRefuse}
          setNomRefuse={(cible, nom, erreur) => {
            setNomRefuse({ id: cible, nom });
            setMessage(`Le nom «\u00a0${nom}\u00a0» n’a pas été enregistré. ${erreur}`);
          }}
          choix={choix}
          cocher={(cible) =>
            setChoix((c) => {
              const suivant = new Set(c);
              if (!suivant.delete(cible)) suivant.add(cible);
              return suivant;
            })
          }
          ouvrir={ouvrir}
          ranger={(n, ancre) => setFenetre({ type: 'ranger', ids: [n.id], ancre })}
          menu={(n, ancre) => setFenetre({ type: 'menu', id: n.id, ancre })}
        />
      ) : (
        <div className="autis-vide">
          {filtre ? (
            <h2>Aucun résultat pour «&nbsp;{recherche.trim()}&nbsp;»</h2>
          ) : enregistrements ? (
            <>
              <h2>Qu’avez-vous en tête ?</h2>
              <p>
                Touchez « Enregistrer » et parlez. Le microphone capte aussi les voix autour de
                vous.
              </p>
            </>
          ) : !b.notes.size ? (
            <>
              <h2>Rien à classer pour l’instant</h2>
              <p>Vos enregistrements et les notes gardées du scribe arriveront ici.</p>
            </>
          ) : lieu === ACCUEIL ? (
            <>
              <h2>Tout est rangé</h2>
              <p>Vos prochains enregistrements arriveront ici.</p>
              <button
                onClick={() => {
                  allerA(TOUS);
                  viser.current = [TITRE_LISTE];
                }}
              >
                Voir tous les enregistrements
              </button>
            </>
          ) : lieu === ARCHIVES ? (
            <>
              <h2>Aucune archive</h2>
              <p>Les enregistrements archivés se retrouvent ici.</p>
            </>
          ) : lieu === TOUS ? (
            <h2>Aucun enregistrement en cours</h2>
          ) : (
            <>
              <h2>Ce dossier est vide</h2>
              <p>Choisissez « Ranger » sur un enregistrement pour le placer ici.</p>
            </>
          )}
        </div>
      )}
      {!!archivees && (
        <button
          className="autis-vers-archives"
          onClick={() => {
            setRubrique('classeur');
            setLieu(ARCHIVES);
            viser.current = [TITRE_LISTE];
          }}
        >
          <Icone nom="archive" />
          Voir {archivees} résultat{archivees > 1 ? 's' : ''} dans les archives
        </button>
      )}
    </section>
  );
  return (
    <div className={`autis ${cadreMac ? 'autis-mac' : 'autis-simple'}`}>
      {cadreMac && !(rubriquesAppli && surScribe) && (
        <aside className="autis-sidebar" aria-label="Notes Autis">
          <button
            className="autis-principal autis-enregistrer"
            disabled={!charge || !!ecoute || !!pause || occupe || visio}
            title={visio ? VISIO_EN_COURS : undefined}
            onClick={() => void enregistrer()}
          >
            <Icone nom="micro" />
            Enregistrer
          </button>
          <button
            className="autis-nouvelle"
            onClick={() => void garde(nouvelle)}
            disabled={!charge || preparation}
          >
            <Icone nom="plus" />
            Écrire une note
          </button>
          {!rubriquesAppli && (
            <Rubriques
              active={reglages || aide ? null : rubrique}
              fige={preparation}
              choisir={changerRubrique}
            />
          )}
          <RangementNotes
            b={b}
            lieu={rubrique === 'classeur' ? portee : null}
            choisir={allerA}
            occupe={occupe}
            executer={garde}
            deposer={deposer}
            nouveau={(ancre) => setFenetre({ type: 'dossier', ancre })}
          />
          <div className="autis-nav-bas">
            <button
              onClick={() => {
                quitterListe();
                setAide(!aide);
              }}
              disabled={preparation}
            >
              <Icone nom="aide" />
              Mode d’emploi
            </button>
          </div>
        </aside>
      )}
      <main className="autis-main">
        {suite ? (
          <TriSuite
            b={b}
            ids={suite}
            quitter={() => {
              setSuite(null);
              viser.current = [TITRE_LISTE];
            }}
            annulable={setAnnulation}
            signaler={setMessage}
          />
        ) : (
          <>
            <header className="autis-entete">
              {!aRacine && (
                <button className="autis-retour" onClick={retour} disabled={preparation}>
                  <Icone nom="retour" />
                  <span>
                    {note && (reglages || aide)
                      ? 'Retour à la note'
                      : filtre
                        ? 'Résultats'
                        : nomRubrique}
                  </span>
                </button>
              )}
              <span className={aRacine ? 'autis-nom-accueil' : undefined}>
                {reglages ? (
                  'Réglages'
                ) : !cadreMac ? (
                  <span className="autis-simple-marque autis-marque-app">
                    <img src="/autis/icone-ios-v2-180.png" alt="Autis" width="36" height="36" />
                    <span aria-hidden="true">autis</span>
                  </span>
                ) : aide ? (
                  'Mode d’emploi'
                ) : (
                  'Autis'
                )}
              </span>
              <span className={`autis-reseau ${b.connecte ? '' : 'hors-ligne'}`} role="status">
                {b.connecte ? 'Mac mini connecté' : 'Connexion au Mac mini…'}
              </span>
              {!reglagesAppli && (
                <button
                  className="autis-reglages-bouton"
                  aria-label="Réglages"
                  disabled={preparation}
                  onClick={() => {
                    quitterListe();
                    setReglages(!reglages);
                  }}
                >
                  <Icone nom="reglages" />
                </button>
              )}
            </header>
            {surScribe && (
              <Scribe
                conversation={scribe}
                connecte={b.connecte}
                microPris={microPris}
                demande={demande}
                demandeVue={() => setDemande(null)}
                noteExiste={(gardee) => b.notes.has(gardee)}
                garder={async ({ titre, texte }) => {
                  const gardee = await b.nouvelle();
                  b.modifier(gardee, { titre, texte });
                  void b.sauver();
                  return gardee;
                }}
                ouvrir={ouvrir}
                ouvrirReglages={() => ouvrirReglages.current()}
              />
            )}
            <div className="autis-contenu" ref={contenu} hidden={surScribe}>
              {surScribe ? null : reglages ? (
                <>
                  <ReglagesRelecture />
                  <ReglagesScribe conversation={scribe} microPris={microPris} />
                </>
              ) : aide ? (
                <section className="autis-aide">
                  <h2>Autis, à votre rythme.</h2>
                  <p>
                    Touchez « Enregistrer » et parlez : une idée, une note ou une réunion entière.
                    Relisez le texte, puis choisissez ce que vous souhaitez conserver dans le second
                    cerveau.
                  </p>
                  <h3>Sur votre iPhone</h3>
                  <p>
                    Dans Safari, ouvrez le menu de partage, choisissez « Sur l’écran d’accueil »,
                    puis ajoutez Autis. Gardez Tailscale connecté pour joindre votre Mac mini.
                  </p>
                  <h3>Pendant l’enregistrement</h3>
                  <p>
                    Les barres bougent quand Autis vous entend. Le temps continue après une pause.
                    Vous pouvez ouvrir une autre note pendant ce temps. Sur le web mobile, gardez
                    Autis au premier plan : le navigateur peut suspendre le microphone si vous
                    verrouillez l’écran ou changez d’application.
                  </p>
                  <h3>Votre second cerveau</h3>
                  <p>
                    Le bouton « Envoyer » dépose votre texte relu dans l’Inbox du second cerveau.
                    Aucun envoi ne se fait sans votre demande. Une note archivée reste récupérable
                    dans Archives.
                  </p>
                  <h3>Le scribe</h3>
                  <p>
                    Posez-lui une question à voix haute : il cherche dans votre second cerveau,
                    répond par écrit et à voix haute, puis vous écoute de nouveau. Un silence envoie
                    votre question, « Interrompre » lui coupe la parole. « Garder en note » conserve
                    l’échange dans le Classeur. Sa voix se choisit dans les réglages.
                  </p>
                  <h3>De la note à l’action</h3>
                  <p>
                    La synthèse liste les prochaines actions : « Tâche » envoie celle que vous
                    choisissez dans l’OS. Le menu « … » rattache la note à une entreprise ou à un
                    contact. Dans les réglages, vous pouvez demander un titre et une synthèse
                    automatiques.
                  </p>
                  <h3>Le Classeur</h3>
                  <p>
                    « Enregistrements » montre tout ce que vous avez enregistré, visios comprises.
                    Le Classeur range ces enregistrements et vos notes dans des dossiers ; les
                    nouveautés y arrivent dans « {b.nomAccueil} ». Depuis la liste, « Renommer »
                    change le nom sur place et « Ranger » choisit un dossier. « Trier à la suite »
                    les présente un par un, « Sélectionner » en range plusieurs d’un coup. Sur Mac,
                    vous pouvez aussi glisser une ligne vers un dossier. Un rangement ou un
                    archivage s’annule juste après.
                  </p>
                  <h3>Retrouver un enregistrement</h3>
                  <p>
                    La recherche porte sur le nom et le texte, dans tous les dossiers. « Écouter »
                    relit l’enregistrement entier.
                  </p>
                  <h3>En cas de coupure</h3>
                  <p>
                    Les morceaux et brouillons sauvegardés sur cet appareil attendent le retour de
                    la connexion. Conservez les données du site tant que leur sauvegarde sur le Mac
                    mini n’est pas confirmée.
                  </p>
                </section>
              ) : note ? (
                <article className="autis-editeur" aria-label="Note ouverte" tabIndex={-1}>
                  <TitreNote
                    key={note.id}
                    titre={note.titre}
                    desactive={
                      preparation ||
                      ecoute === note.id ||
                      (!b.connecte && (bloquee || note.archive))
                    }
                    enregistrer={async (titre) => {
                      // Pendant un traitement ou en archive, seul le nom peut changer, côté serveur.
                      if (bloquee || note.archive) return b.renommer(note.id, titre);
                      b.modifier(note.id, {
                        titre,
                        texte: b.notes.get(note.id)?.texte ?? note.texte,
                      });
                    }}
                  />
                  <p className="autis-sauvegarde" role="status">
                    <Icone nom={note.local || note.conflit ? 'reprise' : 'check'} />
                    {contexteNote(note)} · {sauvegarde}
                  </p>
                  {note.fiche && b.serveur?.os && (
                    <p className="autis-fiche">
                      <Icone nom={note.fiche.type} />
                      <a
                        href={`/#/${b.serveur.os}/fiche/${note.fiche.type}/${note.fiche.id}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {note.fiche.nom}
                      </a>
                    </p>
                  )}
                  <div className="autis-gestion">
                    <button
                      data-geste="ranger-note"
                      aria-label={`Ranger, actuellement dans ${nomLieu(note.dossierId ?? ACCUEIL)}`}
                      disabled={occupe || !b.connecte || !!note.capture || !!note.conflit}
                      onClick={(e) =>
                        setFenetre({
                          type: 'ranger',
                          ids: [note.id],
                          ancre: e.currentTarget.getBoundingClientRect(),
                        })
                      }
                    >
                      <Icone nom="dossier" />
                      <span>{nomLieu(note.dossierId ?? ACCUEIL)}</span>
                    </button>
                    <button
                      className="autis-copier"
                      title="Copier le texte"
                      onClick={() => void garde(copier)}
                      disabled={!note.texte || bloquee}
                    >
                      <Icone nom="copier" />
                      <span>Copier</span>
                    </button>
                    {!note.archive &&
                      (cadreMac || (note.nature !== 'reunion' && !note.sourceVisio)) && (
                        <button
                          className="autis-envoyer"
                          onClick={() => void garde(() => b.envoyer(note.id))}
                          disabled={
                            bloquee ||
                            attente ||
                            !note.texte.trim() ||
                            note.relecture?.etat === 'echec' ||
                            !!note.conflit ||
                            !b.serveur?.cerveau ||
                            modeEnvoi === 'attente' ||
                            modeEnvoi === 'en_cours' ||
                            (modeEnvoi === 'envoye' && !modifieeDepuisEnvoi)
                          }
                          aria-label={
                            modeEnvoi === 'envoye' && !modifieeDepuisEnvoi
                              ? 'Note déjà envoyée au second cerveau'
                              : motBouton.join('')
                          }
                        >
                          <Icone nom="inbox" />
                          <span>
                            {motBouton[0]}
                            <span className="autis-precision">{motBouton[1]}</span>
                          </span>
                        </button>
                      )}
                    <button
                      className="autis-carre"
                      aria-label="Autres actions pour cet enregistrement"
                      title="Autres actions"
                      disabled={occupe || !b.connecte || ecoute === note.id}
                      onClick={(e) =>
                        setFenetre({
                          type: 'menu',
                          id: note.id,
                          ancre: e.currentTarget.getBoundingClientRect(),
                        })
                      }
                    >
                      <Icone nom="menu" />
                    </button>
                  </div>
                  {!note.archive && b.serveur && !b.serveur.cerveau && (
                    <p className="autis-disponibilite">
                      L’envoi au second cerveau attend sa configuration. Votre note reste dans
                      Autis.
                    </p>
                  )}
                  {motEnvoi && (
                    <div
                      className={`autis-envoi ${modeEnvoi === 'echec' ? 'echec' : ''}`}
                      role="status"
                    >
                      <Icone
                        nom={
                          modeEnvoi === 'envoye'
                            ? 'check'
                            : modeEnvoi === 'echec'
                              ? 'reprise'
                              : 'inbox'
                        }
                      />
                      <div>
                        <span>{motEnvoi}</span>
                        {note.envoi?.chemin && (
                          <a
                            href={`/api/autis/notes/${note.id}/second-cerveau`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Ouvrir la note dans l’Inbox
                          </a>
                        )}
                        {note.envoi?.erreur && <p>{note.envoi.erreur}</p>}
                      </div>
                    </div>
                  )}
                  {note.archive && (
                    <div className="autis-archive-info">
                      <p>Note archivée. Restaurez-la pour la modifier ou l’envoyer.</p>
                      <button
                        disabled={bloquee || occupe || !b.connecte}
                        onClick={() => void archiver([note.id], false)}
                      >
                        <Icone nom="reprise" /> Restaurer
                      </button>
                    </div>
                  )}
                  {enTraitement(note) && (
                    <div className="autis-traitement" role="status">
                      <span className="autis-spinner" />
                      {note.termine &&
                      note.morceaux.every((m) => m.etat === 'pret') &&
                      (note.relecture?.etat === 'attente' || note.relecture?.etat === 'en_cours')
                        ? 'Relecture IA avec votre vocabulaire…'
                        : ecoute === note.id
                          ? cadreMac
                            ? 'La transcription suit votre voix.'
                            : 'La transcription suit votre voix. Gardez Autis ouvert jusqu’à la fin.'
                          : !note.termine && !note.capture
                            ? 'Enregistrement interrompu : les morceaux déjà reçus sont conservés.'
                            : 'Votre texte arrive. Vous pouvez ouvrir une autre note.'}
                      {!note.termine && !note.capture && (
                        <button
                          onClick={() =>
                            void garde(async () => {
                              await fetch(`/api/autis/notes/${note.id}/terminer`, {
                                ...jsonFin(note.morceaux.length),
                              });
                              await b.synchroniser();
                            })
                          }
                        >
                          Terminer la récupération
                        </button>
                      )}
                    </div>
                  )}
                  {note.morceaux.some((m) => m.etat === 'echec') && (
                    <div className="autis-erreur">
                      <p>Une partie du son n’a pas pu être transcrite. Il est conservé.</p>
                      <button
                        onClick={() => void garde(() => b.action(note.id, 'reprendre'))}
                        disabled={attente}
                      >
                        Réessayer la transcription
                      </button>
                    </div>
                  )}
                  {note.conflit && (
                    <div className="autis-erreur">
                      <p>
                        Cette note a changé sur un autre appareil. Votre brouillon est conservé ici.
                      </p>
                      <button
                        onClick={() =>
                          void garde(async () => {
                            setId(await b.dupliquer(note.id));
                          })
                        }
                      >
                        Conserver en nouvelle note
                      </button>
                    </div>
                  )}
                  {note.relecture?.etat === 'echec' && (
                    <div className="autis-erreur" role="alert">
                      <p>
                        {note.relecture.erreur} Vous pouvez réessayer ou corriger le texte
                        vous-même.
                      </p>
                      <button
                        disabled={attente}
                        onClick={() => void garde(() => b.action(note.id, 'reprendre'))}
                      >
                        Réessayer la relecture
                      </button>
                    </div>
                  )}
                  {ecoute !== note.id && (
                    <div className="autis-replis">
                      {!!note.morceaux.length && <LecteurSession key={note.id} note={note} />}
                      <details className="autis-outils">
                        <summary>Reprendre, relire, exporter</summary>
                        <div>
                          {!note.archive && !enTraitement(note) && (
                            <button
                              disabled={!!ecoute || !!pause || occupe}
                              onClick={() => void enregistrer(note.id)}
                            >
                              <Icone nom="micro" /> Reprendre l’enregistrement
                            </button>
                          )}
                          {b.serveur?.relecture && !note.archive && (
                            <button
                              disabled={bloquee || attente || !note.texte.trim()}
                              onClick={() =>
                                void garde(async () => {
                                  await b.sauver();
                                  await b.action(note.id, 'relecture');
                                })
                              }
                            >
                              Relire avec l’IA
                            </button>
                          )}
                          <button
                            disabled={bloquee || !note.texte}
                            onClick={() => exporterSession(note)}
                          >
                            Exporter en Markdown
                          </button>
                          {typeof navigator.share === 'function' && (
                            <button
                              onClick={() =>
                                void garde(async () => {
                                  await navigator.share({
                                    title: nomAffiche(note),
                                    text: note.texte,
                                  });
                                })
                              }
                              disabled={!note.texte || bloquee}
                            >
                              <Icone nom="partager" />
                              Partager
                            </button>
                          )}
                        </div>
                        {note.relecture?.brut && (
                          <details>
                            <summary>Voir le texte avant relecture</summary>
                            {note.relecture.etat === 'corrige' && (
                              <p role="status">Texte relu par l’IA avec votre vocabulaire.</p>
                            )}
                            <p className="autis-brut">{note.relecture.brut}</p>
                          </details>
                        )}
                      </details>
                      <PartiesSession
                        bibliotheque={b}
                        note={note}
                        occupe={occupe}
                        ouvrir={ouvrir}
                        executer={garde}
                      />
                    </div>
                  )}
                  {(!!note.morceaux.length ||
                    note.nature === 'session' ||
                    note.nature === 'reunion' ||
                    note.sourceVisio) &&
                    (!!note.synthese || !bloquee) && (
                      <SyntheseSession
                        note={note}
                        bibliotheque={b}
                        occupe={bloquee || attente || !!note.archive}
                        executer={garde}
                        creerTache={(action, ancre, repere) =>
                          setFenetre({ type: 'tache', id: note.id, action, repere, ancre })
                        }
                      />
                    )}
                  <TexteNote
                    texte={note.texte}
                    indication={
                      ecoute === note.id
                        ? 'Parlez naturellement. Votre texte apparaîtra au fil de la transcription.'
                        : 'Écrivez ici, ou laissez venir les mots à voix haute…'
                    }
                    desactive={bloquee || note.archive}
                    modifier={(texte) => b.modifier(note.id, { titre: note.titre, texte })}
                  />
                </article>
              ) : !cadreMac ? (
                <>
                  {!enregistrements && (
                    <PucesDossiers b={b} lieu={portee} choisir={allerA} occupe={occupe} />
                  )}
                  {liste}
                </>
              ) : !enregistrements || !charge || filtre || visibles.length ? (
                liste
              ) : (
                <section className="autis-accueil">
                  <div className="autis-symbole">
                    <img src="/autis/symbole.svg" width="52" height="52" alt="" />
                  </div>
                  <span className="autis-surtitre">Votre carnet vocal</span>
                  <h2>Une idée en tête ?</h2>
                  <p>
                    Cliquez sur « Enregistrer » et dites-la.
                    <br />
                    Relisez, puis gardez ce qui compte.
                  </p>
                  <div className="autis-parcours">
                    <Icone nom="note" />
                    <span>Vos notes restent dans Autis.</span>
                    <Icone nom="inbox" />
                    <span>Vous choisissez celles à envoyer au second cerveau.</span>
                  </div>
                </section>
              )}
            </div>
            <div className="autis-bas" role="status">
              {(message || b.message) && (
                <div className="autis-message">
                  <p>{message || b.message}</p>
                  <button
                    className="autis-nu autis-carre"
                    aria-label="Fermer le message"
                    onClick={() => {
                      setMessage('');
                      b.message = '';
                      actualiser((v) => v + 1);
                    }}
                  >
                    <Icone nom="fermer" />
                  </button>
                </div>
              )}
              {annulation && (
                <div className="autis-message autis-annulation">
                  <p>{annulation.texte}</p>
                  {!!annulation.avant.length && (
                    <button className="autis-nu" disabled={occupe || !b.connecte} onClick={annuler}>
                      Annuler
                    </button>
                  )}
                  <button
                    className="autis-nu autis-carre"
                    aria-label="Fermer ce message"
                    onClick={() => {
                      setAnnulation(null);
                      viser.current = [TITRE_LISTE];
                    }}
                  >
                    <Icone nom="fermer" />
                  </button>
                </div>
              )}
            </div>
            {choix && surListe && (
              <div className="autis-lot" role="group" aria-label="Actions sur la sélection">
                <p role="status">
                  {choisis.length} sélectionné{choisis.length > 1 ? 's' : ''}
                </p>
                <button
                  className="autis-principal"
                  disabled={occupe || !b.connecte || !choisis.length}
                  onClick={(e) =>
                    setFenetre({
                      type: 'ranger',
                      ids: choisis,
                      ancre: e.currentTarget.getBoundingClientRect(),
                    })
                  }
                >
                  Ranger
                </button>
                <button
                  disabled={occupe || !b.connecte || !choisis.length}
                  onClick={() => void archiver(choisis, lieu !== ARCHIVES)}
                >
                  {lieu === ARCHIVES ? 'Restaurer' : 'Archiver'}
                </button>
              </div>
            )}
            {(ecoute ||
              preparation ||
              pause ||
              (!cadreMac && surListe && enregistrements && !choix)) && (
              <div className="autis-dock">
                <DockCapture
                  etat={preparation ? 'preparation' : ecoute ? 'ecoute' : pause ? 'pause' : 'repos'}
                  secondes={secondes}
                  alerte={
                    protectionNative || protection === 'active'
                      ? ''
                      : protection === 'arriere-plan'
                        ? 'Capture en arrière-plan, à vérifier au retour'
                        : 'L’écran peut s’éteindre : gardez-le actif'
                  }
                  niveau={lireNiveau}
                  fige={!charge || occupe}
                  enregistrer={() => void enregistrer()}
                  ouvrir={
                    captee && (id !== captee || reglages || aide) ? () => ouvrir(captee) : undefined
                  }
                  suspendre={() => void terminer(true)}
                  reprendre={() => pause && void enregistrer(pause)}
                  terminer={() =>
                    ecoute
                      ? void terminer()
                      : pause &&
                        void garde(async () => {
                          await b.fin(pause);
                          setPause(null);
                        })
                  }
                />
                {b.serveur && !b.serveur.transcription && (
                  <p className="autis-moteur" role="status">
                    La transcription attend la configuration du serveur. Le son est conservé.
                  </p>
                )}
              </div>
            )}
            {!cadreMac && aRacine && !choix && (
              <Rubriques active={rubrique} fige={preparation} choisir={changerRubrique} />
            )}
          </>
        )}
      </main>
      {fenetre?.type === 'ranger' && !fenetreVide && (
        <ChoisirDossier
          b={b}
          titre={
            fenetre.ids.length > 1
              ? `Ranger ${fenetre.ids.length} enregistrements`
              : `Ranger «\u00a0${nomAffiche(b.notes.get(fenetre.ids[0]!)!)}\u00a0»`
          }
          actuel={
            fenetre.ids.length === 1 ? (b.notes.get(fenetre.ids[0]!)?.dossierId ?? null) : undefined
          }
          ancre={fenetre.ancre}
          fermer={fermerFenetre}
          choisir={(destination) => {
            fermerFenetre();
            void ranger(fenetre.ids, destination);
          }}
        />
      )}
      {noteMenu && fenetre?.type === 'menu' && (
        <Fenetre titre={nomAffiche(noteMenu)} ancre={fenetre.ancre} fermer={fermerFenetre}>
          {note && !note.archive && (
            <button
              className="autis-nu autis-entree"
              data-premier=""
              disabled={!disponible(note)}
              onClick={() => setFenetre({ type: 'session', note, mode: 'fusion' })}
            >
              <Icone nom="plus" />
              <span>Fusionner…</span>
            </button>
          )}
          {b.serveur?.os && (
            <button
              className="autis-nu autis-entree"
              disabled={!!noteMenu.conflit}
              onClick={() => setFenetre({ type: 'fiche', id: noteMenu.id, ancre: fenetre.ancre })}
            >
              <Icone nom="entreprise" />
              <span>{noteMenu.fiche ? 'Changer de fiche…' : 'Rattacher à une fiche…'}</span>
            </button>
          )}
          <button
            className="autis-nu autis-entree"
            data-premier=""
            disabled={enTraitement(noteMenu) || !!noteMenu.conflit}
            onClick={() => {
              fermerFenetre();
              void archiver([noteMenu.id], !noteMenu.archive);
            }}
          >
            <Icone nom={noteMenu.archive ? 'reprise' : 'archive'} />
            <span>{noteMenu.archive ? 'Restaurer' : 'Archiver'}</span>
          </button>
          <button
            className="autis-nu autis-entree autis-supprimer"
            disabled={!noteMenu.termine || !!noteMenu.capture}
            onClick={() => setFenetre({ type: 'session', note: noteMenu, mode: 'suppression' })}
          >
            <Icone nom="fermer" />
            <span>Supprimer…</span>
          </button>
        </Fenetre>
      )}
      {noteFiche && fenetre?.type === 'fiche' && (
        <ChoisirFiche b={b} note={noteFiche} ancre={fenetre.ancre} fermer={fermerFenetre} />
      )}
      {noteFiche && fenetre?.type === 'tache' && (
        <CreerTache
          b={b}
          note={noteFiche}
          action={fenetre.action}
          ancre={fenetre.ancre}
          fermer={() => {
            fermerFenetre();
            viser.current = [`${fenetre.repere} a, ${fenetre.repere} button`];
          }}
        />
      )}
      {fenetre?.type === 'dossier' && (
        <FenetreDossier
          b={b}
          edition={fenetre.edition}
          parentInitial={chemins.has(lieu) ? lieu : null}
          ancre={fenetre.ancre}
          fermer={fermerFenetre}
          fait={(destination) => {
            fermerFenetre();
            allerA(destination);
            viser.current = [TITRE_LISTE];
          }}
        />
      )}
      {fenetre?.type === 'session' && (
        <DialogueSession
          bibliotheque={b}
          note={fenetre.note}
          mode={fenetre.mode}
          fermer={fermerFenetre}
          fait={(cible) => {
            const focus = voisines([fenetre.note.id]);
            fermerFenetre();
            ouvrir(cible);
            if (cible) return;
            setAnnulation({ texte: 'Enregistrement supprimé', avant: [] });
            viser.current = [...focus, TITRE_LISTE];
          }}
        />
      )}
    </div>
  );
}
function jsonFin(nombre: number): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nombre }),
  };
}
