import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../../api.js';
import { Icon } from '../../icons.js';
import { fermerVisio, ouvrirVisio } from '../../visio/onglet.js';
import {
  adresseVolet,
  fetchVolet,
  quitterVisio,
  revenirEnVisio,
  type Sortie,
  type Volet,
} from '../../visio/volet.js';
import { Fenetre } from '../Fenetre.js';
import type { Fait } from '../messages/Annonce.js';
import { jourParis } from '../taches/creneaux.js';
import { Autis, surMac } from './Autis.js';
import { plage } from './evenements.js';
import { useDirect } from './useDirect.js';
import { useNotes, type EtatNotes } from './useNotes.js';
import { raison } from './useRelu.js';
import '../messages/messages.css';
import './agenda.css';

const CONTINUE = 'arrêtez-le depuis Autis, dans la barre de menus.';

// Ce que Marc a sous les yeux pendant une visio, qui se tient dans son propre onglet : ce qu'il
// reste à demander, ses notes, et le texte qui s'écrit.
export function Visio({
  slug,
  rdvId,
  lancer,
  onQuitter,
}: {
  slug: string;
  rdvId: string;
  lancer: (adresse: string) => void;
  onQuitter: (fait: Fait) => void;
}) {
  const [volet, setVolet] = useState<Volet | null>(null);
  const [echec, setEchec] = useState<{ texte: string; absent: boolean } | null>(null);
  const lire = useCallback(
    () =>
      fetchVolet(slug, rdvId).then(
        (v) => {
          setVolet(v);
          setEchec(null);
        },
        (e: unknown) =>
          setEchec({ texte: raison(e), absent: e instanceof ApiError && e.status === 404 }),
      ),
    [slug, rdvId],
  );
  useEffect(() => {
    void lire();
    const visible = () => {
      if (document.visibilityState === 'visible') void lire();
    };
    document.addEventListener('visibilitychange', visible);
    return () => document.removeEventListener('visibilitychange', visible);
  }, [lire]);

  if (volet)
    return (
      <Contenu key={volet.id} slug={slug} volet={volet} lancer={lancer} onQuitter={onQuitter} />
    );
  return (
    <section className="visio">
      {echec ? (
        <div className="visio-vide">
          <p role="alert">{echec.texte}</p>
          {echec.absent ? (
            <a className="btn" href={`#/${slug}/agenda`}>
              Revenir à l’agenda
            </a>
          ) : (
            <button type="button" className="btn" onClick={() => void lire()}>
              Réessayer
            </button>
          )}
        </div>
      ) : (
        <p className="muted" aria-busy="true">
          Chargement…
        </p>
      )}
    </section>
  );
}

function Contenu({
  slug,
  volet,
  lancer,
  onQuitter,
}: {
  slug: string;
  volet: Volet;
  lancer: (adresse: string) => void;
  onQuitter: (fait: Fait) => void;
}) {
  const { id, client, motif, lien } = volet;
  const { notes, points, etat, ecrire, cocher, garder, reprendre } = useNotes(slug, volet);
  const suivi = useDirect(slug, id);
  const { direct, tourne } = suivi;
  const [question, setQuestion] = useState(false);
  const [sortie, setSortie] = useState<'part' | { erreur: string } | null>(null);
  useEffect(() => reprendre(volet), [volet, reprendre]);

  const quitter = async () => {
    if (sortie === 'part') return;
    setQuestion(false);
    setSortie('part');
    try {
      await garder();
      const s = await quitterVisio(slug, id);
      const ferme = await fermerVisio();
      onQuitter(
        annonceDe(s, { notes: notes.trim() !== '', ferme: ferme || !lien }, () => {
          // D'abord l'onglet : le navigateur ne le laisse s'ouvrir que dans le geste lui-même.
          if (ferme && lien) ouvrirVisio(lien);
          location.hash = adresseVolet(slug, id);
          return revenirEnVisio(slug, id).then(() => undefined);
        }),
      );
      const jour = jourParis(volet.debut);
      location.hash =
        jour === jourParis(new Date().toISOString())
          ? `#/${slug}/agenda`
          : `#/${slug}/agenda/ouvrir/jour-${jour}`;
    } catch (e) {
      setSortie({ erreur: raison(e) });
    }
  };

  return (
    <section className="visio" aria-label="Pendant la visio">
      <header className="visio-tete">
        <div>
          <h2>{client ?? volet.titre}</h2>
          <p className="muted">
            {client && motif && `${motif} · `}
            {plage({ ...volet, journee: false })}
            {' · '}
            <a href={`#/${slug}/fiche/rdv/${encodeURIComponent(id)}`}>Ouvrir la fiche</a>
          </p>
        </div>
        <Autis rdvId={id} accord={volet.accord} suivi={suivi} lancer={lancer} />
        <div className="visio-sortie">
          {lien && (
            <a
              className="btn"
              href={lien}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => ouvrirVisio(lien) && e.preventDefault()}
            >
              <Icon name="camera" />
              Rouvrir la visio
            </a>
          )}
          <button
            type="button"
            className="btn visio-quitter"
            aria-disabled={sortie === 'part'}
            onClick={() => (tourne ? setQuestion(true) : void quitter())}
          >
            {sortie === 'part' ? 'Fermeture…' : 'Quitter'}
          </button>
        </div>
      </header>
      {sortie && sortie !== 'part' && (
        <p role="alert" className="visio-alerte">
          {sortie.erreur}
        </p>
      )}
      <p className="visio-seul">
        <Icon name="lock" />
        Vous seul voyez cette page. Pour montrer quelque chose, partagez une fenêtre : tout l’écran
        la montrerait aussi.
      </p>
      <div className="visio-corps">
        <section className="visio-aborder">
          <h3>À aborder</h3>
          {volet.aborder.length === 0 ? (
            <p className="muted">
              {client
                ? 'Rien de particulier à demander.'
                : 'Aucun client n’est relié à cette visio.'}
            </p>
          ) : (
            <ul>
              {volet.aborder.map((p) => (
                <li key={p.id}>
                  <label className={points.includes(p.id) ? 'fait' : undefined}>
                    <input
                      type="checkbox"
                      checked={points.includes(p.id)}
                      onChange={() => cocher(p.id)}
                    />
                    <span>{p.texte}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="visio-notes">
          <div className="visio-notes-t">
            <h3>
              <label htmlFor="visio-notes">Mes notes</label>
            </h3>
            {etat === 'garde' && <small className="muted">Notes gardées</small>}
          </div>
          <NotesEnPeine etat={etat} />
          <textarea
            id="visio-notes"
            className="input"
            value={notes}
            placeholder="Elles serviront au compte rendu et ne partent jamais au client."
            onChange={(e) => ecrire(e.target.value)}
          />
        </section>
        <section className="visio-direct">
          <h3>Texte en direct</h3>
          <TexteEnDirect texte={direct?.texte ?? null} tourne={tourne} />
        </section>
      </div>
      {question && (
        <Fenetre
          titre="Quitter la visio ?"
          onFermer={() => setQuestion(false)}
          pied={
            <div className="visio-sortie">
              <button type="button" className="btn" onClick={() => setQuestion(false)}>
                Rester
              </button>
              <button type="button" className="btn primary" onClick={() => void quitter()}>
                {direct?.pilotable ? 'Quitter et rédiger' : 'Quitter'}
              </button>
            </div>
          }
        >
          <p>
            {direct?.pilotable
              ? `L’enregistrement s’arrête. Claude écrit le compte rendu${client ? ` de votre échange avec ${client}` : ''}.`
              : `L’enregistrement continue : ${CONTINUE}`}
          </p>
        </Fenetre>
      )}
    </section>
  );
}

// Une réussite se lit à côté du titre, sans s'annoncer : dite à chaque pause, elle couvrirait la voix
// de l'invité.
function NotesEnPeine({ etat }: { etat: EtatNotes }) {
  if (typeof etat === 'object')
    return (
      <p role="alert" className="visio-alerte">
        {etat.refus} Elles restent sur cet appareil.
      </p>
    );
  if (etat === 'echec')
    return (
      <p role="alert" className="visio-alerte">
        L’OS ne répond pas. Vos notes sont gardées sur cet appareil et partiront toutes seules.
      </p>
    );
  return null;
}

function TexteEnDirect({ texte, tourne }: { texte: string | null; tourne: boolean }) {
  const zone = useRef<HTMLDivElement>(null);
  const suivre = useRef(true);
  // Remonté pour relire, il ne redescend pas tout seul.
  useEffect(() => {
    const z = zone.current;
    if (z && suivre.current) z.scrollTop = z.scrollHeight;
  }, [texte]);
  if (!texte)
    return (
      <p className="muted">
        {tourne
          ? 'Le texte arrive par morceaux, avec un peu de retard.'
          : surMac()
            ? 'Lancez l’enregistrement pour voir le texte s’écrire.'
            : 'Le texte s’écrit quand Autis enregistre sur votre Mac.'}
      </p>
    );
  return (
    <div
      ref={zone}
      className="visio-texte"
      role="log"
      aria-live="off"
      aria-label="Texte en direct"
      tabIndex={0}
      onScroll={(e) => {
        const z = e.currentTarget;
        suivre.current = z.scrollHeight - z.scrollTop - z.clientHeight < 40;
      }}
    >
      {texte.split('\n').map((ligne, i) => {
        const [, qui, dit] = /^(Moi|Autres) : (.*)$/.exec(ligne) ?? [];
        return (
          <p key={i}>
            {qui && <b>{qui}</b>} {dit ?? ligne}
          </p>
        );
      })}
    </div>
  );
}

function annonceDe(
  { aRediger, enregistrement }: Sortie,
  { notes, ferme }: { notes: boolean; ferme: boolean },
  revenir: () => Promise<Fait | void>,
): Fait {
  const suite =
    enregistrement === 'arrete'
      ? 'Claude écrit le compte rendu.'
      : aRediger
        ? `Compte rendu à écrire${notes ? ', vos notes sont gardées' : ''}.`
        : '';
  const texte = [
    ferme && 'Vous avez quitté la visio.',
    suite,
    !ferme && 'Fermez aussi l’onglet de la visio.',
  ];
  return {
    texte: texte.filter(Boolean).join(' '),
    ...(enregistrement === 'continue' ? { refus: `L’enregistrement continue : ${CONTINUE}` } : {}),
    annuler: revenir,
    mot: 'Revenir',
  };
}
