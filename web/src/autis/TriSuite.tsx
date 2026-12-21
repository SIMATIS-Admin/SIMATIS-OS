import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { BibliothequeAutis } from './bibliotheque.js';
import { ChoisirDossier } from './ChoisirDossier.js';
import {
  ACCUEIL,
  dossiersRecents,
  enTraitement,
  nomAffiche,
  notesDu,
  quand,
  typeNote,
} from './classement.js';
import { cheminsDossiers } from './dossiers.js';
import { petitEcran, type Ancre } from './Fenetre.js';
import { LecteurSession } from './GestionSessions.js';
import { Icone } from './Icone.js';
import { archiverNotes, rangerNotes, retablir, type Bilan, type Etat } from './rangement.js';

type Compteurs = { ranges: number; archives: number; passes: number };
type Dernier = { texte: string; avant: Etat[]; rang: number; compteur: keyof Compteurs };
const raison = (e: unknown) =>
  e instanceof Error ? e.message : 'La demande n’a pas abouti. Réessayez.';
const compte = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`;

/** Un enregistrement à la fois : nommer, choisir un dossier, passer au suivant. */
export function TriSuite({
  b,
  ids,
  quitter,
  annulable,
  signaler,
}: {
  b: BibliothequeAutis;
  /** File fixée au départ : une prise arrivée entre-temps ne décale pas le tri. */
  ids: string[];
  quitter: () => void;
  /** À la fermeture, la dernière action reste annulable depuis la liste. */
  annulable: (derniere: { texte: string; avant: Etat[] }) => void;
  /** Échec survenu après la fermeture : la liste doit le dire à la place de cet écran. */
  signaler: (message: string) => void;
}) {
  const [rang, setRang] = useState(0);
  const [compteurs, setCompteurs] = useState<Compteurs>({ ranges: 0, archives: 0, passes: 0 });
  const [dernier, setDernier] = useState<Dernier | null>(null);
  // Par enregistrement : un nom refusé attend le retour sur le sien, jamais sur un autre.
  const [saisies, setSaisies] = useState<ReadonlyMap<string, string>>(new Map());
  const [erreur, setErreur] = useState('');
  const [info, setInfo] = useState('');
  const [sansNom, setSansNom] = useState(false);
  const [attente, setAttente] = useState(false);
  const [autre, setAutre] = useState<Ancre | null>(null);
  // Les dossiers proposés gardent leur place d’un enregistrement à l’autre.
  const [proposes, setProposes] = useState(() =>
    [
      ...new Set([
        ...dossiersRecents(b.notes.values(), b.dossiers.dossiers),
        ...cheminsDossiers(b.dossiers.dossiers).map((d) => d.id),
      ]),
    ].slice(0, 6),
  );
  const champ = useRef<HTMLInputElement>(null);
  const titre = useRef<HTMLHeadingElement>(null);
  const contenu = useRef<HTMLDivElement>(null);
  const dossiers = useRef<HTMLDivElement>(null);
  const nommage = useRef<{ id: string; nom: string; envoi: Promise<void> } | null>(null);
  const saisiesActuelles = useRef(saisies);
  const present = useRef(true);
  const reprendre = useRef<Element | null>(null);
  const contexte = useId();
  const id = ids[rang];
  const n = id ? b.notes.get(id) : undefined;
  const saisie = id ? saisies.get(id) : undefined;
  const chemins = new Map(cheminsDossiers(b.dossiers.dossiers).map((d) => [d.id, d.chemin]));
  const fige = attente || !b.connecte;

  useEffect(() => {
    if (contenu.current) contenu.current.scrollTop = 0;
    // Au téléphone, ouvrir le clavier à chaque enregistrement masquerait les dossiers.
    if (champ.current && !petitEcran()) {
      champ.current.focus();
      champ.current.select();
    } else titre.current?.focus();
  }, [rang]);

  const noter = (cible: string, texte: string | null) => {
    const suivantes = new Map(saisiesActuelles.current);
    if (texte === null) suivantes.delete(cible);
    else suivantes.set(cible, texte);
    saisiesActuelles.current = suivantes;
    setSaisies(suivantes);
  };
  // La sortie du champ et le choix d’un dossier arrivent ensemble : un même nom ne part qu’une
  // fois, mais une correction tapée pendant l’envoi part à son tour.
  const garderNom = async (cible: string) => {
    const voulu = () => saisiesActuelles.current.get(cible)?.trim();
    while (nommage.current) {
      const { id: autreId, nom, envoi } = nommage.current;
      if (autreId === cible && nom === voulu()) return envoi;
      await envoi.catch(() => {});
    }
    const nom = voulu();
    if (!nom || nom === b.notes.get(cible)?.titre) return noter(cible, null);
    const envoi = b.renommer(cible, nom).finally(() => {
      nommage.current = null;
    });
    nommage.current = { id: cible, nom, envoi };
    await envoi;
    if (voulu() === nom) noter(cible, null);
    setErreur('');
  };
  const tenter = async (action: () => Promise<void>) => {
    reprendre.current = document.activeElement;
    setAttente(true);
    setErreur('');
    setSansNom(false);
    try {
      await action();
    } catch (e) {
      if (present.current) setErreur(raison(e));
      else signaler(raison(e));
    } finally {
      setAttente(false);
    }
  };
  useEffect(() => {
    // Un bouton désactivé pendant l’attente perd le focus : le rendre après un échec.
    if (attente) return;
    const origine = reprendre.current;
    reprendre.current = null;
    if (document.activeElement === document.body && origine instanceof HTMLElement) origine.focus();
  }, [attente]);
  useLayoutEffect(() => {
    // Supprimé, archivé ou rangé sur un autre appareil : il n’est plus à trier.
    if (!id || attente || notesDu(b.notes.values(), ACCUEIL).some((note) => note.id === id)) return;
    const nom = saisiesActuelles.current.get(id)?.trim();
    if (n) void garderNom(id).catch((e: unknown) => perdu(nom ?? '', e));
    noter(id, null);
    setAutre(null);
    setErreur('');
    setInfo(
      n
        ? `«\u00a0${nomAffiche(n)}\u00a0» a été traité sur un autre appareil.`
        : `L’enregistrement${nom ? ` «\u00a0${nom}\u00a0»` : ''} a été supprimé sur un autre appareil.`,
    );
    setRang(rang + 1);
  });
  const perdu = (nom: string, e: unknown) => {
    const texte = `Le nom «\u00a0${nom}\u00a0» n’a pas été enregistré. ${raison(e)}`;
    if (present.current) setErreur(texte);
    else signaler(texte);
  };
  // L’écran peut se fermer par la colonne, ou la page disparaître, sans quitter le champ.
  const partir = useRef(() => {});
  useLayoutEffect(() => {
    partir.current = () => {
      for (const [cible, nom] of saisiesActuelles.current)
        void garderNom(cible).catch((e: unknown) => perdu(nom.trim(), e));
      if (dernier && !present.current) annulable(dernier);
    };
  });
  useEffect(() => {
    present.current = true;
    const sauver = () => partir.current();
    window.addEventListener('pagehide', sauver);
    return () => {
      window.removeEventListener('pagehide', sauver);
      present.current = false;
      sauver();
    };
  }, []);
  const avancer = (compteur: keyof Compteurs, trace: Dernier | null) => {
    if (!present.current) {
      if (trace) annulable(trace);
      return;
    }
    reprendre.current = null;
    setCompteurs((c) => ({ ...c, [compteur]: c[compteur] + 1 }));
    setDernier(trace);
    setInfo('');
    setRang(rang + 1);
  };
  const appliquer = (
    action: (cible: string) => Promise<Bilan>,
    compteur: 'ranges' | 'archives',
    texte: () => string,
  ) => {
    if (!n) return;
    void tenter(async () => {
      await garderNom(n.id);
      const bilan = await action(n.id);
      if (bilan.echecs.length) throw new Error(bilan.erreur);
      avancer(compteur, { texte: texte(), avant: bilan.avant, rang, compteur });
    });
  };
  const ranger = (dossierId: string | null) => {
    if (dossierId && !proposes.includes(dossierId)) setProposes((p) => [...p, dossierId]);
    appliquer(
      (cible) => rangerNotes(b, [cible], dossierId),
      'ranges',
      () =>
        `Rangé dans ${dossierId ? (cheminsDossiers(b.dossiers.dossiers).find((d) => d.id === dossierId)?.chemin ?? '') : b.nomAccueil}`,
    );
  };
  const annuler = () => {
    if (!dernier) return;
    void tenter(async () => {
      const { restants, erreur } = await retablir(b, dernier.avant);
      if (restants.length) throw new Error(erreur);
      setCompteurs((c) => ({ ...c, [dernier.compteur]: c[dernier.compteur] - 1 }));
      reprendre.current = null;
      setRang(dernier.rang);
      setDernier(null);
    });
  };
  const sortir = () =>
    void tenter(async () => {
      try {
        for (const cible of saisiesActuelles.current.keys()) await garderNom(cible);
      } catch (e) {
        setSansNom(true);
        throw e;
      }
      quitter();
    });

  return (
    <>
      <header className="autis-entete autis-entete-suite">
        <strong>Tri à la suite{rang < ids.length && ` · ${rang + 1} sur ${ids.length}`}</strong>
        <button className="autis-nu" disabled={attente} onClick={sortir}>
          Quitter
        </button>
      </header>
      <div className="autis-contenu" ref={contenu}>
        {n ? (
          <article className="autis-suite" aria-label="Enregistrement à trier">
            <h1 id={contexte} ref={titre} tabIndex={-1}>
              <span className="sr-only">
                {rang + 1} sur {ids.length},{' '}
              </span>
              {typeNote(n)} · {quand(n.creeLe)}
            </h1>
            <label className="autis-etiquette">
              Nom
              <input
                ref={champ}
                className="autis-champ"
                aria-describedby={contexte}
                maxLength={200}
                enterKeyHint="done"
                value={saisie ?? n.titre}
                readOnly={attente}
                onChange={(e) => noter(n.id, e.target.value)}
                onBlur={() => {
                  if (attente) return;
                  void garderNom(n.id).catch((e: unknown) => {
                    if (present.current) setErreur(raison(e));
                  });
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                  // Sinon la même frappe activerait le bouton qui reçoit le focus.
                  e.preventDefault();
                  // Le nom est fait : la suite est le choix du dossier. Au doigt, replier le clavier.
                  if (petitEcran()) e.currentTarget.blur();
                  else dossiers.current?.querySelector('button')?.focus();
                }}
              />
            </label>
            <p className="autis-suite-texte">
              {n.texte || (enTraitement(n) ? 'Le texte arrive.' : 'Aucun texte pour le moment.')}
            </p>
            {!!n.morceaux.length && <LecteurSession key={n.id} note={n} />}
            <h2>Ranger dans</h2>
            <div className="autis-suite-dossiers" ref={dossiers}>
              {proposes
                .filter((d) => chemins.has(d))
                .map((d) => (
                  <button key={d} disabled={fige} onClick={() => ranger(d)}>
                    <Icone nom="dossier" />
                    <span>{chemins.get(d)}</span>
                  </button>
                ))}
              <button
                className="autis-nu"
                disabled={fige}
                onClick={(e) => setAutre(e.currentTarget.getBoundingClientRect())}
              >
                <Icone nom="chercher" />
                <span>Autre dossier…</span>
              </button>
            </div>
          </article>
        ) : (
          <div className="autis-vide">
            <h1 ref={titre} tabIndex={-1}>
              Tri terminé
            </h1>
            <p>
              {compte(compteurs.ranges, 'rangé')}, {compte(compteurs.archives, 'archivé')},{' '}
              {compte(compteurs.passes, 'passé')}.
            </p>
            <button onClick={quitter}>Revenir à la liste</button>
          </div>
        )}
      </div>
      <div className="autis-bas" role="status">
        {(erreur || !b.connecte) && (
          <div className="autis-message">
            <p>{erreur || 'Mac mini injoignable. Le tri reprendra avec la connexion.'}</p>
            {sansNom && (
              <button
                className="autis-nu"
                onClick={() => {
                  saisiesActuelles.current = new Map();
                  quitter();
                }}
              >
                Quitter sans enregistrer le nom
              </button>
            )}
          </div>
        )}
        {info && (
          <div className="autis-message">
            <p>{info}</p>
          </div>
        )}
        {dernier && (
          <div className="autis-message autis-annulation">
            <p>{dernier.texte}</p>
            <button className="autis-nu" disabled={fige} onClick={annuler}>
              Annuler
            </button>
          </div>
        )}
      </div>
      {n && (
        <div className="autis-suite-actions">
          <button
            disabled={fige || enTraitement(n)}
            onClick={() =>
              appliquer(
                (cible) => archiverNotes(b, [cible], true),
                'archives',
                () => 'Archivé',
              )
            }
          >
            <Icone nom="archive" />
            Archiver
          </button>
          <button
            disabled={attente}
            onClick={() =>
              void tenter(async () => {
                await garderNom(n.id);
                avancer('passes', null);
              })
            }
          >
            Passer
          </button>
        </div>
      )}
      {autre && n && (
        <ChoisirDossier
          b={b}
          titre={`Ranger «\u00a0${saisie?.trim() || nomAffiche(n)}\u00a0»`}
          actuel={n.dossierId ?? null}
          ancre={autre}
          fermer={() => setAutre(null)}
          choisir={(d) => {
            setAutre(null);
            ranger(d);
          }}
        />
      )}
    </>
  );
}
