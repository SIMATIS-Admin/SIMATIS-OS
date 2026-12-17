import { RangementNotes, DeplacerNote } from './RangementNotes.js';
import { TYPE_NOTE, cheminsDossiers } from './dossiers.js';
import { ReglagesRelecture } from './ReglagesRelecture.js';
import { useEffect, useRef, useState } from 'react';
import { BibliothequeAutis } from './bibliotheque.js';
import { StockageLocal } from './stockage.js';
import { MicrophoneAutis } from './microphone.js';
import { VeilleAutis, type ProtectionVeille } from './veille.js';
import { GestionSessions, LecteurSession } from './GestionSessions.js';
import { SyntheseSession, exporterSession } from './SyntheseSession.js';
import type { Brouillon } from './types.js';
import './autis.css';

type IconeNom =
  | 'micro'
  | 'stop'
  | 'plus'
  | 'chercher'
  | 'copier'
  | 'partager'
  | 'inbox'
  | 'archive'
  | 'retour'
  | 'note'
  | 'aide'
  | 'fermer'
  | 'reprise'
  | 'reglages'
  | 'reunion'
  | 'check';
function Icone({ nom }: { nom: IconeNom }) {
  const traits: Record<IconeNom, React.ReactNode> = {
    micro: (
      <>
        <rect x="9" y="2" width="6" height="12" rx="3" />
        <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8" />
      </>
    ),
    stop: <rect x="6" y="6" width="12" height="12" rx="2" />,
    plus: <path d="M12 5v14M5 12h14" />,
    chercher: (
      <>
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="m16 16 5 5" />
      </>
    ),
    copier: (
      <>
        <rect x="8" y="8" width="12" height="13" rx="2" />
        <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3" />
      </>
    ),
    partager: (
      <>
        <path d="M12 15V3m-4 4 4-4 4 4M7 10H5v11h14V10h-2" />
      </>
    ),
    inbox: (
      <>
        <path d="m4 4-2 10v6h20v-6L20 4H4ZM2 14h6l2 3h4l2-3h6" />
      </>
    ),
    archive: (
      <>
        <rect x="3" y="3" width="18" height="4" rx="1" />
        <path d="M5 7v14h14V7M9 11h6" />
      </>
    ),
    retour: <path d="m14 5-7 7 7 7" />,
    note: (
      <>
        <path d="M14 3H5v18h14V8l-5-5v5h5M8 12h8M8 16h6" />
      </>
    ),
    aide: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M9.5 9a2.5 2.5 0 1 1 4.2 1.8c-1.2.7-1.7 1.2-1.7 2.7M12 17v.1" />
      </>
    ),
    fermer: <path d="m6 6 12 12M18 6 6 18" />,
    reprise: (
      <>
        <path d="M3 9a9 9 0 1 1 1 9M3 3v6h6" />
      </>
    ),
    reglages: (
      <>
        <path d="m9 3-1 3-3 1v4l3 1 1 3h4l1-3 3-1V7l-3-1-1-3Z" />
        <circle cx="11" cy="9" r="2" />
      </>
    ),
    reunion: (
      <>
        <circle cx="9" cy="7" r="3" />
        <path d="M3 21v-3a6 6 0 0 1 12 0v3M17 4a3 3 0 0 1 0 6M21 21v-3a6 6 0 0 0-3-5" />
      </>
    ),
    check: <path d="m5 12 4 4L19 6" />,
  };
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {traits[nom]}
    </svg>
  );
}
const dateNote = (s: string) =>
  new Date(s).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
const enTraitement = (n: Brouillon) =>
  n.relecture?.etat === 'attente' ||
  n.relecture?.etat === 'en_cours' ||
  !!n.capture ||
  !n.termine ||
  n.morceaux.some((m) => m.etat === 'attente' || m.etat === 'en_cours');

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
  const [archives, setArchives] = useState(false);
  const [dossier, setDossier] = useState<string | null>(null);
  const [tri, setTri] = useState('recent');
  const [mobileEdition, setMobileEdition] = useState(() =>
    new URLSearchParams(window.location.search).has('note'),
  );
  const cadreMac = new URLSearchParams(window.location.search).get('cadre') === 'mac';
  const protectionNative =
    cadreMac &&
    !!(window as Window & { webkit?: { messageHandlers?: { autisCapture?: unknown } } }).webkit
      ?.messageHandlers?.autisCapture;
  const [reglages, setReglages] = useState(false);
  const [historique, setHistorique] = useState(false);
  const [aide, setAide] = useState(false);
  const [message, setMessage] = useState('');
  const [ecoute, setEcoute] = useState<string | null>(null);
  const [preparation, setPreparation] = useState(false);
  const [attente, setAttente] = useState(false);
  const [secondes, setSecondes] = useState(0);
  const [protection, setProtection] = useState<ProtectionVeille>('indisponible');
  const [pause, setPause] = useState<string | null>(null);
  const micro = useRef<MicrophoneAutis | null>(null);
  const fin = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    const capture = (
      window as Window & {
        webkit?: { messageHandlers?: { autisCapture?: { postMessage: (actif: boolean) => void } } };
      }
    ).webkit?.messageHandlers?.autisCapture;
    capture?.postMessage(!!ecoute || preparation);
    return () => capture?.postMessage(false);
  }, [ecoute, preparation]);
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
    setSecondes(0);
    const timer = setInterval(() => {
      const s = Math.floor((Date.now() - debut) / 1000);
      setSecondes(s);
    }, 1000);
    return () => clearInterval(timer);
  }, [ecoute, b]);
  useEffect(() => {
    if (b.connecte && dossier && !b.dossiers.dossiers.some((d) => d.id === dossier))
      setDossier(null);
  }, [b.connecte, b.dossiers, dossier]);
  const note = id ? b.notes.get(id) : undefined;
  const enregistrement = ecoute ? b.notes.get(ecoute) : undefined;
  const sourcesFusionnees = new Set(
    [...b.notes.values()]
      .filter((n) => !n.archive)
      .flatMap((n) => n.parties?.map((p) => p.id) ?? []),
  );
  const notes = [...b.notes.values()]
    .filter(
      (n) =>
        n.archive === archives &&
        !sourcesFusionnees.has(n.id) &&
        (dossier === null || (n.dossierId ?? '') === dossier),
    )
    .sort((a, c) =>
      tri === 'nom'
        ? a.titre.localeCompare(c.titre, 'fr', { numeric: true })
        : tri === 'ancien'
          ? a.creeLe.localeCompare(c.creeLe)
          : c.creeLe.localeCompare(a.creeLe),
    );
  const filtre = recherche
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase();
  const visibles = notes.filter((n) =>
    `${n.titre} ${n.texte}`
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLocaleLowerCase()
      .includes(filtre),
  );
  const bloquee = ecoute === note?.id || preparation || (!!note && enTraitement(note));
  const garde = async (action: () => Promise<void>) => {
    setAttente(true);
    setMessage('');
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
  const nouvelle = async () => {
    const nouveau = await b.nouvelle();
    setId(nouveau);
    setArchives(false);
    setMobileEdition(true);
    setAide(false);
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
      setMessage('La dictée a été interrompue. Les morceaux déjà sauvegardés sont conservés.');
    } finally {
      setEcoute(null);
      setAttente(false);
    }
  };
  fin.current = () => terminer();
  const dicter = async (nature: 'idee' | 'reunion' | 'session' = 'idee', reprendre?: string) => {
    if (ecoute) {
      await terminer();
      return;
    }
    setPreparation(true);
    setMessage('');
    let nouveau: string | null = null;
    try {
      nouveau =
        reprendre ??
        (cadreMac && note && !note.texte && !note.morceaux.length && !note.archive
          ? note.id
          : await b.nouvelle(nature));
      setId(nouveau);
      setArchives(false);
      setMobileEdition(true);
      setAide(false);
      setReglages(false);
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
      if (nouveau) await b.fin(nouveau).catch(() => undefined);
      const nom = e instanceof DOMException ? e.name : '';
      setMessage(
        nom === 'NotAllowedError'
          ? 'Autorisez le microphone dans Safari pour commencer une dictée. Votre enregistrement pourra commencer après cette autorisation.'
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
  const titre = note?.titre || 'Sans titre';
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
  const sauvegarde = note?.conflit
    ? 'Brouillon à récupérer'
    : note?.local
      ? 'Sauvegardée sur cet appareil'
      : note?.capture
        ? 'Sauvegarde progressive'
        : b.connecte
          ? 'Sauvegardée sur le Mac mini'
          : 'Copie disponible sur cet appareil';
  const changerDossier = (archive: boolean) => {
    setArchives(archive);
    setDossier(null);
    setId(null);
    setRecherche('');
    setMobileEdition(false);
    setAide(false);
  };
  const choisirDossier = (destination: string | null) => {
    setDossier(destination);
    setId(null);
    setMobileEdition(false);
    setAide(false);
  };
  const depotArchive = {
    onDragEnter: (e: React.DragEvent) => {
      if (attente || preparation || !b.connecte || !e.dataTransfer.types.includes(TYPE_NOTE))
        return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    },
    onDragOver: (e: React.DragEvent) => {
      if (attente || preparation || !b.connecte || !e.dataTransfer.types.includes(TYPE_NOTE))
        return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      const cible = e.dataTransfer.getData(TYPE_NOTE);
      if (cible && !attente && !preparation) void garde(() => b.archiver(cible, true));
    },
  };
  const nomDossier =
    dossier === ''
      ? 'Sans dossier'
      : cheminsDossiers(b.dossiers.dossiers).find((d) => d.id === dossier)?.chemin;
  const rangement = (
    <RangementNotes
      b={b}
      selection={dossier}
      choisir={choisirDossier}
      archives={archives}
      occupe={attente || preparation}
      executer={garde}
    />
  );
  const rechercheEtTri = (
    <div className="autis-filtres">
      <label className="autis-recherche">
        <Icone nom="chercher" />
        <input
          type="search"
          placeholder="Rechercher un enregistrement"
          aria-label="Rechercher une note"
          value={recherche}
          onChange={(e) => setRecherche(e.target.value)}
        />
      </label>
      <label className="autis-tri">
        Trier par
        <select value={tri} onChange={(e) => setTri(e.target.value)}>
          <option value="recent">Plus récents</option>
          <option value="ancien">Plus anciens</option>
          <option value="nom">Nom de A à Z</option>
        </select>
      </label>
    </div>
  );
  return (
    <div
      className={`autis ${mobileEdition ? 'autis-edition' : ''} ${cadreMac ? 'autis-mac' : 'autis-simple'}`}
    >
      {cadreMac && (
        <aside className="autis-sidebar" aria-label="Notes Autis">
          <div className="autis-marque">
            <span className="autis-marque-app">
              <img src="/autis/icone-ios-v2-180.png" alt="Autis" width="36" height="36" />
              <span aria-hidden="true">autis</span>
            </span>
            <span className="autis-prive">Espace privé</span>
          </div>
          <button
            className="autis-nouvelle"
            onClick={() => void garde(nouvelle)}
            disabled={!charge || preparation}
          >
            <Icone nom="plus" />
            Nouvelle note
          </button>
          <button
            className="autis-nouvelle"
            disabled={!charge || !!ecoute || !!pause || preparation || attente}
            onClick={() => void dicter('session')}
          >
            <Icone nom="reunion" /> Nouvelle session
          </button>
          <nav className="autis-dossiers" aria-label="Bibliothèque">
            <button
              aria-pressed={!archives && dossier === null}
              onClick={() => changerDossier(false)}
              disabled={preparation}
            >
              <Icone nom="note" /> Mes notes
            </button>
            <button
              {...depotArchive}
              aria-pressed={archives && dossier === null}
              onClick={() => changerDossier(true)}
              disabled={preparation}
            >
              <Icone nom="archive" /> Archives
            </button>
          </nav>
          {rangement}
          <div className="autis-liste-titre">
            <h1>
              {nomDossier || (archives ? 'Archives' : 'Mes notes')}
              {nomDossier && archives ? ' · Archives' : ''}
            </h1>
            <span aria-label={`${visibles.length} note(s) affichée(s)`}>{visibles.length}</span>
          </div>
          {rechercheEtTri}
          <nav className="autis-notes" aria-label="Choisir une note">
            {!charge ? (
              <p className="autis-discret" role="status">
                Ouverture de vos notes…
              </p>
            ) : visibles.length === 0 ? (
              <p className="autis-discret">
                {recherche
                  ? 'Aucune note ne correspond à cette recherche.'
                  : archives
                    ? 'Aucune note archivée.'
                    : 'Vos idées trouveront leur place ici.'}
              </p>
            ) : (
              visibles.map((n) => (
                <button
                  key={n.id}
                  draggable={!attente && !preparation && !n.capture && b.connecte}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(TYPE_NOTE, n.id);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  className={`autis-note ${n.id === id ? 'selectionnee' : ''}`}
                  aria-current={n.id === id ? 'page' : undefined}
                  disabled={preparation}
                  onClick={() => {
                    setId(n.id);
                    setMobileEdition(true);
                    setAide(false);
                  }}
                >
                  <span className="autis-note-titre" title={n.titre || 'Sans titre'}>
                    {n.titre || 'Sans titre'}
                  </span>
                  <span className="autis-extrait">
                    {n.texte ||
                      (enTraitement(n)
                        ? 'Dictée en cours de récupération…'
                        : 'Une note à écrire ou à dicter.')}
                  </span>
                  <span className="autis-note-bas">
                    <time dateTime={n.creeLe}>{dateNote(n.creeLe)}</time>
                    {n.envoi?.etat === 'envoye' ? (
                      <span className="autis-note-envoi">
                        {!n.local && n.envoi.revision === n.revision ? (
                          <>
                            <Icone nom="check" /> Envoyée
                          </>
                        ) : (
                          'À renvoyer'
                        )}
                      </span>
                    ) : enTraitement(n) ? (
                      <span>
                        {n.termine &&
                        (n.relecture?.etat === 'attente' || n.relecture?.etat === 'en_cours')
                          ? 'Relecture IA'
                          : 'Transcription'}
                      </span>
                    ) : n.local ? (
                      <span>Sur l’appareil</span>
                    ) : null}
                  </span>
                </button>
              ))
            )}
          </nav>
          <div className="autis-nav-bas">
            <button
              onClick={() => {
                setAide((v) => !v);
                setMobileEdition(true);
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
        <header className="autis-entete">
          <button
            className={`autis-retour ${!cadreMac && !note && !reglages ? 'autis-retour-absent' : ''}`}
            onClick={() => {
              setMobileEdition(false);
              setReglages(false);
              if (!cadreMac) {
                setId(null);
                setHistorique(false);
              }
            }}
            disabled={preparation}
          >
            <Icone nom="retour" />
            {cadreMac ? 'Notes' : 'Accueil'}
          </button>
          <span className={!cadreMac && !note && !reglages ? 'autis-nom-accueil' : undefined}>
            {reglages ? (
              'Réglages'
            ) : !cadreMac ? (
              <span className="autis-simple-marque autis-marque-app">
                <img src="/autis/icone-ios-v2-180.png" alt="Autis" width="36" height="36" />
                <span aria-hidden="true">autis</span>
              </span>
            ) : aide ? (
              'Mode d’emploi'
            ) : archives ? (
              'Archives'
            ) : (
              'Mes notes'
            )}
            {note && <span className="autis-entete-date"> / {dateNote(note.creeLe)}</span>}
          </span>
          <span className={`autis-reseau ${b.connecte ? '' : 'hors-ligne'}`} role="status">
            {b.connecte ? 'Mac mini connecté' : 'Connexion au Mac mini…'}
          </span>
          <button
            className="autis-reglages-bouton"
            aria-label="Réglages de relecture"
            disabled={preparation}
            onClick={() => {
              setReglages((v) => !v);
              setMobileEdition(true);
            }}
          >
            <Icone nom="reglages" />
          </button>
        </header>
        <div className="autis-contenu">
          {reglages ? (
            <ReglagesRelecture />
          ) : aide ? (
            <section className="autis-aide">
              <h2>Autis, à votre rythme.</h2>
              <p>
                Dictez une idée, relisez le texte, puis choisissez ce que vous souhaitez conserver
                dans le second cerveau.
              </p>
              <h3>Sur votre iPhone</h3>
              <p>
                Dans Safari, ouvrez le menu de partage, choisissez « Sur l’écran d’accueil », puis
                ajoutez Autis. Gardez Tailscale connecté pour joindre votre Mac mini.
              </p>
              <h3>Pendant la dictée</h3>
              <p>
                Vous pouvez naviguer dans Autis pendant l’enregistrement. L’écran est maintenu
                allumé lorsque le système l’autorise. Sur le web mobile, gardez Autis au premier
                plan : le navigateur peut suspendre le microphone si vous verrouillez l’écran ou
                changez d’application.
              </p>
              <h3>Votre second cerveau</h3>
              <p>
                Le bouton « Envoyer au second cerveau » dépose votre texte relu dans son Inbox.
                Aucun envoi ne se fait sans votre demande. Une note archivée reste récupérable dans
                Archives.
              </p>
              <h3>En cas de coupure</h3>
              <p>
                Les morceaux et brouillons sauvegardés sur cet appareil attendent le retour de la
                connexion. Conservez les données du site tant que leur sauvegarde sur le Mac mini
                n’est pas confirmée.
              </p>
            </section>
          ) : note ? (
            <article className="autis-editeur" aria-label="Note ouverte">
              <label className="autis-titre-label">
                <span className="sr-only">Titre de la note</span>
                <input
                  className="autis-titre"
                  placeholder="Sans titre"
                  value={note.titre}
                  maxLength={200}
                  disabled={bloquee || note.archive}
                  onChange={(e) =>
                    b.modifier(note.id, { titre: e.target.value, texte: note.texte })
                  }
                />
              </label>
              {!cadreMac && (
                <p className="autis-type-note">
                  {note.sourceVisio
                    ? 'Visio'
                    : note.nature === 'session'
                      ? 'Session · Brainstorming ou échange'
                      : note.nature === 'reunion'
                        ? 'Réunion'
                        : 'Idée'}
                </p>
              )}
              <p className="autis-sauvegarde" role="status">
                <Icone nom={note.local || note.conflit ? 'reprise' : 'check'} />
                {sauvegarde}
              </p>
              <DeplacerNote b={b} note={note} occupe={attente || preparation} executer={garde} />
              <GestionSessions
                bibliotheque={b}
                note={note}
                occupe={attente || preparation || ecoute === note.id}
                ouvrir={setId}
                executer={garde}
              />
              {!note.archive && !enTraitement(note) && ecoute !== note.id && (
                <button
                  disabled={!!ecoute || preparation || attente}
                  onClick={() => void dicter(note.nature ?? 'session', note.id)}
                >
                  <Icone nom="micro" /> Reprendre l’enregistrement
                </button>
              )}
              {!!note.morceaux.length && <LecteurSession key={note.id} note={note} />}
              {(note.nature === 'session' || note.nature === 'reunion' || note.sourceVisio) && (
                <SyntheseSession
                  note={note}
                  bibliotheque={b}
                  occupe={bloquee || attente || !!note.archive}
                  executer={garde}
                />
              )}
              {note.archive && (
                <p className="autis-archive-info">
                  Note archivée · Restaurez-la pour la modifier ou l’envoyer.
                </p>
              )}
              {enTraitement(note) && (
                <div className="autis-traitement" role="status">
                  <span className="autis-spinner" />
                  {note.termine &&
                  note.morceaux.every((m) => m.etat === 'pret') &&
                  (note.relecture?.etat === 'attente' || note.relecture?.etat === 'en_cours')
                    ? 'Relecture IA avec votre vocabulaire…'
                    : ecoute === note.id
                      ? 'La transcription suit votre dictée.'
                      : !note.termine && !note.capture
                        ? 'Dictée interrompue : les morceaux déjà reçus sont conservés.'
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
                  <p>Une partie de la dictée n’a pas pu être transcrite. Le son est conservé.</p>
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
                    {note.relecture.erreur} Vous pouvez réessayer ou corriger le texte vous-même.
                  </p>
                  <button
                    disabled={attente}
                    onClick={() => void garde(() => b.action(note.id, 'reprendre'))}
                  >
                    Réessayer la relecture
                  </button>
                </div>
              )}
              {note.relecture?.etat === 'corrige' && (
                <p role="status">Texte relu par l’IA avec votre vocabulaire.</p>
              )}
              {note.relecture?.brut && (
                <details>
                  <summary>Voir le texte avant relecture</summary>
                  <p style={{ whiteSpace: 'pre-wrap' }}>{note.relecture.brut}</p>
                </details>
              )}
              <label className="autis-texte-label">
                <span className="sr-only">Texte de la note</span>
                <textarea
                  placeholder={
                    ecoute === note.id
                      ? 'Parlez naturellement. Votre texte apparaîtra au fil de la transcription.'
                      : 'Écrivez ici, ou laissez venir les mots à voix haute…'
                  }
                  value={note.texte}
                  disabled={bloquee || note.archive}
                  onChange={(e) =>
                    b.modifier(note.id, { titre: note.titre, texte: e.target.value })
                  }
                />
              </label>
              <footer className="autis-actions">
                {!cadreMac && (
                  <button
                    className="autis-autres-actions"
                    onClick={() => setHistorique((v) => !v)}
                    aria-expanded={historique}
                  >
                    Autres actions
                  </button>
                )}
                <div
                  className={`autis-actions-texte ${!cadreMac && !historique ? 'autis-actions-cachees' : ''}`}
                >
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
                  <button onClick={() => void garde(copier)} disabled={!note.texte || bloquee}>
                    <Icone nom="copier" />
                    Copier
                  </button>
                  <button disabled={bloquee || !note.texte} onClick={() => exporterSession(note)}>
                    Exporter en Markdown
                  </button>
                  {typeof navigator.share === 'function' && (
                    <button
                      onClick={() =>
                        void garde(async () => {
                          await navigator.share({ title: titre, text: note.texte });
                        })
                      }
                      disabled={!note.texte || bloquee}
                    >
                      <Icone nom="partager" />
                      Partager
                    </button>
                  )}
                  <button
                    onClick={() =>
                      void garde(async () => {
                        await b.archiver(note.id, !note.archive);
                      })
                    }
                    disabled={bloquee || attente}
                  >
                    <Icone nom={note.archive ? 'reprise' : 'archive'} />
                    {note.archive ? 'Restaurer' : 'Archiver'}
                  </button>
                </div>
                {!note.archive &&
                  (cadreMac || (note.nature !== 'reunion' && !note.sourceVisio)) && (
                    <div className="autis-destination">
                      <div>
                        <span className="autis-destination-titre">Second cerveau</span>
                        <span className="autis-destination-detail">Inbox · Envoi sur demande</span>
                      </div>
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
                            : undefined
                        }
                      >
                        <Icone nom="inbox" />
                        {modeEnvoi === 'echec'
                          ? 'Réessayer l’envoi'
                          : modeEnvoi === 'attente' || modeEnvoi === 'en_cours'
                            ? 'Envoi en cours…'
                            : modifieeDepuisEnvoi
                              ? 'Envoyer la mise à jour'
                              : modeEnvoi === 'envoye'
                                ? 'Déjà envoyée'
                                : 'Envoyer au second cerveau'}
                      </button>
                    </div>
                  )}
              </footer>
              {!note.archive && b.serveur && !b.serveur.cerveau && (
                <p className="autis-disponibilite">
                  L’envoi au second cerveau attend sa configuration. Votre note reste dans Autis.
                </p>
              )}
              {motEnvoi && (
                <div
                  className={`autis-envoi ${modeEnvoi === 'echec' ? 'echec' : ''}`}
                  role="status"
                >
                  <Icone
                    nom={
                      modeEnvoi === 'envoye' ? 'check' : modeEnvoi === 'echec' ? 'reprise' : 'inbox'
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
            </article>
          ) : !cadreMac ? (
            <section className="autis-accueil-simple">
              <span className="autis-surtitre">Votre espace vocal</span>
              <h1>Qu’avez-vous en tête ?</h1>
              <div className="autis-deux-actions">
                <button
                  className="autis-action-voix"
                  onClick={() => void dicter('session')}
                  disabled={!charge || !!ecoute || !!pause || preparation || attente}
                >
                  <Icone nom="reunion" />
                  <strong>Enregistrer une session</strong>
                  <span>Brainstorming, réunion ou échange. Vous décidez quand terminer.</span>
                </button>
                <button
                  className="autis-action-voix"
                  onClick={() => void dicter('idee')}
                  disabled={!charge || !!ecoute || !!pause || preparation || attente}
                >
                  <Icone nom="micro" />
                  <strong>Dicter une idée</strong>
                  <span>La relire, puis l’envoyer au second cerveau.</span>
                </button>
              </div>
              <p className="autis-discret">
                Le microphone capte les voix audibles autour de vous. Gardez Autis ouvert pendant
                l’enregistrement.
              </p>
              <div className="autis-recents-entete">
                <h2>
                  {nomDossier || (archives ? 'Archives' : 'Vos enregistrements')}
                  {nomDossier && archives ? ' · Archives' : ''}
                </h2>
                <button
                  {...(!archives ? depotArchive : {})}
                  onClick={() => changerDossier(!archives)}
                >
                  {archives ? 'Revenir aux récents' : 'Archives'}
                </button>
              </div>
              {rangement}
              {dossier !== null && (
                <button onClick={() => choisirDossier(null)}>Tous les enregistrements</button>
              )}
              {rechercheEtTri}
              <div className="autis-recents">
                {(!charge ? [] : visibles).map((n) => (
                  <button
                    key={n.id}
                    draggable={!attente && !preparation && !n.capture && b.connecte}
                    onDragStart={(e) => {
                      e.dataTransfer.setData(TYPE_NOTE, n.id);
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                    onClick={() => {
                      setId(n.id);
                      setMobileEdition(true);
                      setHistorique(false);
                    }}
                  >
                    <Icone nom={n.nature === 'reunion' || n.sourceVisio ? 'reunion' : 'note'} />
                    <span>
                      <strong>{n.titre || 'Enregistrement sans titre'}</strong>
                      <small>
                        {dateNote(n.creeLe)} ·{' '}
                        {n.sourceVisio
                          ? 'Visio'
                          : n.nature === 'session'
                            ? 'Session'
                            : n.nature === 'reunion'
                              ? 'Réunion'
                              : 'Idée'}
                        {enTraitement(n) ? ' · Traitement en cours' : ''}
                      </small>
                    </span>
                    <Icone nom="retour" />
                  </button>
                ))}
                {charge && !visibles.length && (
                  <p className="autis-discret">
                    {recherche
                      ? 'Aucun enregistrement ne correspond à cette recherche.'
                      : dossier !== null
                        ? 'Aucun enregistrement dans ce dossier.'
                        : archives
                          ? 'Aucun enregistrement archivé.'
                          : 'Vos enregistrements apparaîtront ici.'}
                  </p>
                )}
              </div>
            </section>
          ) : (
            <section className="autis-accueil">
              <div className="autis-symbole">
                <img src="/autis/symbole.svg" width="52" height="52" alt="" />
              </div>
              <span className="autis-surtitre">Votre carnet vocal</span>
              <h2>Une idée en tête ?</h2>
              <p>
                Dictez-la. Relisez-la.
                <br />
                Gardez ce qui compte.
              </p>
              <button
                disabled={!charge || !!ecoute || !!pause || preparation || attente}
                onClick={() => void dicter('session')}
              >
                <Icone nom="reunion" /> Enregistrer une session
              </button>
              <button
                className="autis-lien"
                onClick={() => void garde(nouvelle)}
                disabled={!charge}
              >
                Ou commencer par écrire
              </button>
              <div className="autis-parcours">
                <Icone nom="note" />
                <span>Vos notes restent dans Autis.</span>
                <Icone nom="inbox" />
                <span>Vous choisissez celles à envoyer au second cerveau.</span>
              </div>
            </section>
          )}
          {(message || b.message) && (
            <div className="autis-message" role="status">
              <p>{message || b.message}</p>
              <button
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
        </div>
        {(cadreMac || ecoute || preparation || pause) && (
          <div className="autis-dock">
            <div className={`autis-capture ${ecoute ? 'ecoute' : ''}`}>
              <div>
                <span className="autis-capture-titre">
                  {preparation
                    ? 'Ouverture du micro…'
                    : ecoute
                      ? enregistrement?.nature === 'reunion' || enregistrement?.nature === 'session'
                        ? enregistrement.titre || 'Session en cours'
                        : 'À votre écoute'
                      : pause
                        ? 'Session en pause'
                        : 'Dictez, puis relisez.'}
                </span>
                <span className="autis-capture-detail">
                  {ecoute
                    ? `${Math.floor(secondes / 60)
                        .toString()
                        .padStart(
                          2,
                          '0',
                        )}:${(secondes % 60).toString().padStart(2, '0')} · ${protectionNative || protection === 'active' ? 'Écran maintenu allumé' : protection === 'arriere-plan' ? 'Capture en arrière-plan à vérifier au retour' : 'Maintien de l’écran indisponible'}`
                    : note?.texte
                      ? 'La dictée crée une nouvelle note'
                      : 'Transcription sur le Mac mini'}
                </span>
              </div>
              {ecoute && (
                <>
                  <button
                    onClick={() => {
                      setId(ecoute);
                      setReglages(false);
                      setAide(false);
                      setMobileEdition(true);
                    }}
                  >
                    Ouvrir
                  </button>
                  <button disabled={attente} onClick={() => void terminer(true)}>
                    Pause
                  </button>
                </>
              )}
              <button
                className="autis-dicter"
                onClick={() =>
                  pause && !ecoute
                    ? void dicter(b.notes.get(pause)?.nature ?? 'session', pause)
                    : void dicter()
                }
                disabled={!charge || preparation || attente}
              >
                <Icone nom={ecoute ? 'stop' : 'micro'} />
                {ecoute
                  ? enregistrement?.nature === 'reunion' || enregistrement?.nature === 'session'
                    ? 'Terminer la session'
                    : 'Terminer'
                  : pause
                    ? 'Reprendre la session'
                    : 'Dicter une note'}
              </button>
              {pause && !ecoute && (
                <button
                  disabled={attente}
                  onClick={() =>
                    void garde(async () => {
                      await b.fin(pause);
                      setPause(null);
                    })
                  }
                >
                  Terminer la session
                </button>
              )}
            </div>
            {b.serveur && !b.serveur.transcription && (
              <p className="autis-moteur" role="status">
                La transcription attend la configuration du serveur. Vous pouvez déjà écrire vos
                notes.
              </p>
            )}
          </div>
        )}
      </main>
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
