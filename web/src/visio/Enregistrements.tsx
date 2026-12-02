import { useCallback, useEffect, useState } from 'react';
import {
  creerRdvOs,
  fetchEnregistrements,
  fetchVisiosCandidates,
  fusionnerEnregistrement,
  marquerEnregistrementVu,
  rattacherEnregistrement,
  supprimerEnregistrement,
  type EnregistrementListe,
  type VisioCandidate,
} from '../api.js';
import { Icon } from '../icons.js';
import { Fenetre } from '../pages/Fenetre.js';
import { EnregistrementVisio } from './EnregistrementVisio.js';

const etat = (e: EnregistrementListe) =>
  e.aResume
    ? 'Résumé prêt'
    : e.statut === 'en_cours'
      ? 'En cours'
      : e.statut === 'clos'
        ? 'Transcription en cours'
        : e.statut === 'transcrit'
          ? 'Transcrit'
          : 'Échec';

const quand = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Paris',
  });

const erreurDe = (err: unknown) => (err instanceof Error ? err.message : String(err));

// Valeur d'un champ datetime-local (heure locale du poste) pour un instant donné.
const versSaisie = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

const CONFIRMER_FUSION =
  'Fusionner avec cette visio ? Le transcript et le résumé y sont repris, puis l’enregistrement disparaît de la liste.';

// Relier un enregistrement libre à la visio qui a eu lieu : les visios de l'agenda proches de son
// début sont proposées, la plus proche d'abord. Une visio absente de l'agenda se crée sur place.
// Transcrit, l'enregistrement est fusionné ; avant, il est rattaché et suit la visio.
function RelierVisio({
  slug,
  enregistrement: e,
  onFait,
  onAnnuler,
}: {
  slug: string;
  enregistrement: EnregistrementListe;
  onFait: () => void;
  onAnnuler: () => void;
}) {
  const [candidates, setCandidates] = useState<VisioCandidate[] | null>(null);
  const [choix, setChoix] = useState('');
  const [nouvelle, setNouvelle] = useState(false);
  const [titre, setTitre] = useState('');
  const [debut, setDebut] = useState(() => versSaisie(e.debutAt));
  const [busy, setBusy] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const transcrit = e.statut === 'transcrit';

  useEffect(() => {
    fetchVisiosCandidates(slug, e.id).then(
      (liste) => {
        setCandidates(liste);
        setChoix(
          liste.find((c) => c.rdvId === e.suggestion?.rdvId)?.rdvId ?? liste[0]?.rdvId ?? '',
        );
        if (liste.length === 0) setNouvelle(true);
      },
      (err: unknown) => {
        setCandidates([]);
        setNouvelle(true);
        setErreur(erreurDe(err));
      },
    );
  }, [slug, e.id, e.suggestion?.rdvId]);

  const lancer = (cible: () => Promise<string>) => {
    if (transcrit && !confirm(CONFIRMER_FUSION)) return;
    setBusy(true);
    setErreur(null);
    cible()
      .then((rdvId): Promise<unknown> =>
        transcrit
          ? fusionnerEnregistrement(slug, e.id, rdvId)
          : rattacherEnregistrement(slug, e.id, rdvId),
      )
      .then(onFait, (err: unknown) => {
        setBusy(false);
        setErreur(erreurDe(err));
      });
  };
  const verbe = transcrit ? 'Fusionner' : 'Relier';

  return (
    <section className="visio-rattacher" aria-label="Relier à une visio">
      <h3>Relier à la visio qui a eu lieu</h3>
      <p className="small muted">
        La visio reprend le transcript et le résumé, avec son organisation, son contact et son
        affaire. Un compte rendu déjà écrit n’est jamais écrasé.
      </p>
      {!nouvelle ? (
        <>
          <label>
            Visio de l’agenda
            <select
              className="input"
              value={choix}
              onChange={(ev) => setChoix(ev.target.value)}
              disabled={!candidates}
            >
              {!candidates && <option value="">Chargement…</option>}
              {(candidates ?? []).map((c) => (
                <option key={c.rdvId} value={c.rdvId}>
                  {c.debut ? `${quand(c.debut)} · ` : ''}
                  {c.titre || 'Sans titre'}
                  {c.aCompteRendu ? ' · compte rendu déjà écrit' : ''}
                </option>
              ))}
            </select>
          </label>
          <div className="row">
            <button
              className="btn primary"
              disabled={!choix || busy}
              onClick={() => lancer(() => Promise.resolve(choix))}
            >
              {verbe}
            </button>
            <button className="btn" onClick={() => setNouvelle(true)}>
              Elle n’est pas dans l’agenda
            </button>
            <button className="btn" onClick={onAnnuler}>
              Annuler
            </button>
          </div>
        </>
      ) : (
        <>
          {candidates?.length === 0 && (
            <p className="small">
              Aucune visio de l’agenda autour du {quand(e.debutAt)}. Créez-la ici : elle reçoit
              l’enregistrement.
            </p>
          )}
          <label>
            Titre de la visio
            <input className="input" value={titre} onChange={(ev) => setTitre(ev.target.value)} />
          </label>
          <label>
            Date et heure
            <input
              className="input"
              type="datetime-local"
              value={debut}
              onChange={(ev) => setDebut(ev.target.value)}
            />
          </label>
          <div className="row">
            <button
              className="btn primary"
              disabled={!titre.trim() || !debut || busy}
              onClick={() =>
                lancer(() =>
                  creerRdvOs(slug, {
                    titre: titre.trim(),
                    debut: new Date(debut).toISOString(),
                    dureeMinutes: 60,
                    lieu: null,
                  }).then((r) => r.id),
                )
              }
            >
              Créer et {verbe.toLowerCase()}
            </button>
            {(candidates?.length ?? 0) > 0 && (
              <button className="btn" onClick={() => setNouvelle(false)}>
                Choisir dans l’agenda
              </button>
            )}
            <button className="btn" onClick={onAnnuler}>
              Annuler
            </button>
          </div>
        </>
      )}
      {erreur && (
        <p className="enregistrements-erreur" role="alert">
          {erreur}
        </p>
      )}
    </section>
  );
}

// L'enregistrement se lance dans l'appli Mac « Visio SIMATIS », qui capte tout le son du Mac : le
// bouton l'ouvre par son adresse (visio-simatis://).
const ouvrirAppliMac = () => {
  location.href = 'visio-simatis://enregistrer';
};

// Dans le cockpit, une barre discrète ; la fenêtre ne montre que ce qui mérite d'être revu
// (enregistrement en cours, libre à relier à sa visio, en échec). Ce qui est relié à l'agenda ou
// déjà vu part dans l'archive, ouverte par un bouton discret.
export function Enregistrements({
  slug,
  onEnregistrer = ouvrirAppliMac,
}: {
  slug: string;
  onEnregistrer?: () => void;
}) {
  const [liste, setListe] = useState<EnregistrementListe[]>([]);
  const [ouvert, setOuvert] = useState(false);
  const [detail, setDetail] = useState<string | null>(null);
  const [relier, setRelier] = useState<string | null>(null);
  const [archive, setArchive] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const lire = useCallback(() => {
    fetchEnregistrements(slug).then(setListe, () => undefined);
  }, [slug]);
  useEffect(() => {
    lire();
    // Un enregistrement en cours passe à « résumé prêt » sans que l'écran bouge.
    const t = setInterval(lire, 15_000);
    return () => clearInterval(t);
  }, [lire]);

  const supprimer = (e: EnregistrementListe) => {
    if (!confirm(`Supprimer « ${e.titre} » ? Son texte et son résumé seront perdus.`)) return;
    supprimerEnregistrement(slug, e.id).then(
      () => {
        setDetail(null);
        lire();
      },
      (err: unknown) => setErreur(err instanceof Error ? err.message : String(err)),
    );
  };

  const vu = (e: EnregistrementListe) => {
    marquerEnregistrementVu(slug, e.id).then(
      () => {
        setDetail(null);
        lire();
      },
      (err: unknown) => setErreur(erreurDe(err)),
    );
  };

  const fusionner = (e: EnregistrementListe) => {
    const cible = e.suggestion;
    if (!cible) return;
    if (
      !confirm(
        `Fusionner avec « ${cible.titre} » ? Le transcript et le résumé y sont repris, puis l’enregistrement disparaît de la liste.`,
      )
    ) {
      return;
    }
    fusionnerEnregistrement(slug, e.id, cible.rdvId).then(
      () => {
        setDetail(null);
        lire();
      },
      (err: unknown) => setErreur(err instanceof Error ? err.message : String(err)),
    );
  };

  const actifs = liste.filter((e) => e.statut === 'en_cours').length;
  // Un serveur qui ne trie pas encore laisse tout à revoir.
  const aRevoir = liste.filter((e) => e.aRevoir !== false);
  const archives = liste.filter((e) => e.aRevoir === false);

  const item = (e: EnregistrementListe, enArchive: boolean) => (
    <li key={e.id} className="enregistrement-item">
      <div className="enregistrement-resume">
        <span className="enregistrement-icone">
          <Icon name="clock" />
        </span>
        <div className="enregistrement-identite">
          <strong>{e.titre}</strong>
          <div className="enregistrement-meta">
            <span>{quand(e.debutAt)}</span>
            <span
              className={`enregistrement-etat ${e.statut === 'erreur' ? 'erreur' : ''} ${e.aResume ? 'pret' : ''}`}
            >
              {etat(e)}
            </span>
          </div>
        </div>
        <div className="enregistrement-actions">
          <button className="btn sm" onClick={() => setDetail(detail === e.id ? null : e.id)}>
            <Icon name={detail === e.id ? 'down' : 'file'} />
            {detail === e.id ? 'Masquer' : 'Voir'}
          </button>
          {!enArchive && e.libre && e.statut !== 'en_cours' ? (
            <button
              className="btn sm"
              aria-expanded={relier === e.id}
              onClick={() => setRelier(relier === e.id ? null : e.id)}
            >
              <Icon name="cal" />
              Relier à une visio
            </button>
          ) : (
            <a className="btn sm" href={`#/${slug}/fiche/rdv/${encodeURIComponent(e.rdvId)}`}>
              <Icon name="cal" />
              Ouvrir la fiche
            </a>
          )}
          {!enArchive && e.statut !== 'en_cours' && (
            <button className="btn sm" title="Ranger dans l’archive" onClick={() => vu(e)}>
              <Icon name="check" />
              Vu
            </button>
          )}
          <button className="btn sm danger" onClick={() => supprimer(e)}>
            <Icon name="trash" />
            Supprimer
          </button>
        </div>
      </div>
      {!enArchive && e.suggestion && relier !== e.id && (
        <div className="enregistrement-suggestion">
          <span>
            Probablement la réunion <strong>{e.suggestion.titre}</strong>
          </span>
          {e.statut === 'transcrit' ? (
            <button className="btn sm go" onClick={() => fusionner(e)}>
              Fusionner
            </button>
          ) : (
            <span className="muted">Fusion possible une fois transcrit</span>
          )}
        </div>
      )}
      {relier === e.id && (
        <div className="enregistrement-detail">
          <RelierVisio
            slug={slug}
            enregistrement={e}
            onFait={() => {
              setRelier(null);
              setDetail(null);
              lire();
            }}
            onAnnuler={() => setRelier(null)}
          />
        </div>
      )}
      {detail === e.id && (
        <div className="enregistrement-detail">
          <EnregistrementVisio
            slug={slug}
            rdvId={e.rdvId}
            titre={e.titre}
            onSupprime={() => {
              setDetail(null);
              lire();
            }}
            onRattache={() => {
              setDetail(null);
              lire();
            }}
          />
        </div>
      )}
    </li>
  );

  return (
    <>
      <section
        className={`cockpit-bandeau ${aRevoir.length === 0 ? 'vide' : ''}`}
        aria-label="Enregistrements"
      >
        <span className="cockpit-bandeau-icone">
          <Icon name="pulse" />
        </span>
        <span className="cockpit-bandeau-texte">
          <strong>Enregistrements</strong>
          <span>
            {actifs > 0
              ? `${actifs} en cours`
              : aRevoir.length > 0
                ? `${aRevoir.length} à revoir`
                : 'Rien à revoir'}
          </span>
        </span>
        <button className="btn sm" onClick={() => setOuvert(true)}>
          Ouvrir
        </button>
      </section>
      {ouvert && (
        <Fenetre
          titre="Enregistrements"
          sousTitre="Les réunions enregistrées qui méritent d’être revues."
          large
          onFermer={() => setOuvert(false)}
        >
          <div className="enregistrements-fenetre">
            <div className="enregistrements-lancement">
              <span className="enregistrements-lancement-icone">
                <Icon name="pulse" />
              </span>
              <div>
                <strong>Démarrer un nouvel enregistrement</strong>
                <p>Visio SIMATIS enregistrera le micro et le son du Mac.</p>
              </div>
              <button className="btn primary" onClick={onEnregistrer}>
                <Icon name="play" />
                Enregistrer
              </button>
            </div>
            {erreur && (
              <p className="enregistrements-erreur" role="alert">
                {erreur}
              </p>
            )}
            {liste.length === 0 ? (
              <div className="enregistrements-vide">
                <Icon name="clock" />
                <strong>Aucun enregistrement pour l’instant</strong>
                <span>Les prochaines réunions enregistrées apparaîtront ici.</span>
              </div>
            ) : (
              aRevoir.length === 0 && (
                <div className="enregistrements-vide">
                  <Icon name="check" />
                  <strong>Rien à revoir</strong>
                  <span>
                    Les visios reliées à un rendez-vous et celles déjà vues sont archivées.
                  </span>
                </div>
              )
            )}
            <ul className="enregistrements-liste">{aRevoir.map((e) => item(e, false))}</ul>
            {archives.length > 0 && (
              <div className="enregistrements-archive">
                <button
                  className="btn ghost sm"
                  aria-expanded={archive}
                  onClick={() => setArchive(!archive)}
                >
                  <Icon name={archive ? 'down' : 'right'} />
                  Archive ({archives.length})
                </button>
                {archive && (
                  <ul className="enregistrements-liste">{archives.map((e) => item(e, true))}</ul>
                )}
              </div>
            )}
          </div>
        </Fenetre>
      )}
    </>
  );
}
