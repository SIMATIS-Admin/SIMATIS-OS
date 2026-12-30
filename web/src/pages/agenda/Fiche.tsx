import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  fetchEvenement,
  type EvenementVu,
  type FicheEvenement,
  type Portee,
} from '../../agenda.js';
import { trierRdv, type AgendaOs } from '../../api.js';
import { Icon } from '../../icons.js';
import { Choix, Menu } from '../messages/Menu.js';
import { quandDe, teinteDe } from './evenements.js';
import { Rejoindre } from './Rejoindre.js';
import { texteDe } from './saisie.js';
import { dureeDite, jourCourt } from './temps.js';
import { raison } from './useRelu.js';

const REPONSES = {
  oui: 'a accepté',
  non: 'a décliné',
  peut_etre: 'viendra peut-être',
  attente: 'sans réponse',
} as const;
const RYTHMES = {
  semaine: 'Chaque semaine',
  quinzaine: 'Tous les quinze jours',
  mois: 'Chaque mois',
};
const MARGE = 12;
// Un rendez-vous de l'OS sans agenda n'a jamais eu d'invitation ; un ancien se convertit d'abord.
const peutRenvoyer = (f: FicheEvenement) =>
  f.organise &&
  f.modifiable &&
  f.agenda !== null &&
  !f.aConvertir &&
  Date.parse(f.fin) > Date.now();

type Props = {
  slug: string;
  e: EvenementVu;
  agenda: AgendaOs | undefined;
  // Le pavé d'où la fiche s'ouvre.
  depuis: HTMLElement;
  onFermer: () => void;
  onModifier: (f: FicheEvenement) => void;
  onConvertir: (f: FicheEvenement) => void;
  onRenvoyer: (f: FicheEvenement) => void;
  onSupprimer: (e: EvenementVu, portee: Portee) => void;
  onTrie: () => void;
};

export function Fiche({ slug, e, agenda, depuis, ...p }: Props) {
  const [fiche, setFiche] = useState<FicheEvenement | null>(null);
  const [echec, setEchec] = useState<string | null>(null);
  const [supprimer, setSupprimer] = useState(false);
  const boite = useRef<HTMLDivElement>(null);
  const fermer = useRef(p.onFermer);
  fermer.current = p.onFermer;

  useEffect(() => {
    let actuel = true;
    fetchEvenement(slug, e.id).then(
      (f) => actuel && setFiche(f),
      (x: unknown) => actuel && setEchec(raison(x)),
    );
    return () => {
      actuel = false;
    };
  }, [slug, e.id, e.version]);

  // À côté du rendez-vous, sans le cacher ; en bas de l'écran sur un téléphone.
  useLayoutEffect(() => {
    const b = boite.current;
    if (!b) return;
    const r = depuis.getBoundingClientRect();
    const { offsetWidth: l, offsetHeight: h } = b;
    const droite = r.right + MARGE + l <= innerWidth;
    const gauche = r.left - MARGE - l >= 0;
    const x = droite ? r.right + MARGE : gauche ? r.left - MARGE - l : innerWidth - l - MARGE;
    const y = Math.min(Math.max(MARGE, r.top), Math.max(MARGE, innerHeight - h - MARGE));
    b.style.setProperty('--x', `${Math.max(MARGE, x)}px`);
    b.style.setProperty('--y', `${y}px`);
  }, [depuis, fiche, echec, supprimer]);

  useEffect(() => {
    boite.current?.focus();
    const dehors = (ev: PointerEvent) => {
      const la = ev.target;
      if (!(la instanceof Element) || boite.current?.contains(la)) return;
      if (la.closest('.mails-annonces, .mails-menu, .modal, .scrim')) return;
      fermer.current();
      // Un clic dans la grille ferme la fiche : il n'en crée pas une autre.
      if (!la.classList.contains('agenda-col')) return;
      const avaler = (clic: Event) => clic.stopPropagation();
      window.addEventListener('click', avaler, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener('click', avaler, true), 350);
    };
    document.addEventListener('pointerdown', dehors, true);
    return () => document.removeEventListener('pointerdown', dehors, true);
  }, []);
  const quitter = () => {
    p.onFermer();
    if (depuis.isConnected) depuis.focus();
  };

  const trier = async (statut: 'rdv' | 'ignore') => {
    try {
      await trierRdv(slug, fiche!.rdvId, statut);
      p.onTrie();
    } catch (x) {
      setEchec(raison(x));
    }
  };
  const vers = (kind: string, id: string) => `#/${slug}/fiche/${kind}/${encodeURIComponent(id)}`;
  const lien = (kind: string) => (r: { id: string; nom: string }) => (
    <a key={r.id} href={vers(kind, r.id)}>
      {r.nom}
    </a>
  );
  const ligne = (icone: string, contenu: ReactNode) => (
    <li>
      <Icon name={icone} />
      <div>{contenu}</div>
    </li>
  );
  const crm = fiche && [
    ...fiche.liens.entreprises.map(lien('entreprise')),
    ...fiche.liens.affaires.map(lien('affaire')),
    // Un invité connu mène déjà à sa fiche.
    ...fiche.liens.contacts
      .filter((c) => !fiche.participants.some((x) => x.contact?.id === c.id))
      .map(lien('contact')),
  ];
  const rappel =
    fiche?.rappelMin === 0
      ? 'Rappel à l’heure dite'
      : fiche?.rappelMin && `Rappel ${rappelDit(fiche.rappelMin)} avant`;

  return (
    <div
      ref={boite}
      className="agenda-fiche"
      role="dialog"
      aria-label={e.titre}
      tabIndex={-1}
      onKeyDown={(ev) => {
        if (ev.key !== 'Escape') return;
        ev.stopPropagation();
        quitter();
      }}
    >
      <header>
        <i className="agenda-client" style={{ background: teinteDe(e, agenda) }} />
        <h2>{e.titre}</h2>
        {fiche && (
          <Menu nom="Autres actions" icone="points" droite>
            {(fermerMenu) => (
              <>
                {fiche.statut === 'rdv' && (
                  <a className="mails-item" href={vers('rdv', fiche.rdvId)}>
                    <Icon name="file" />
                    <span>
                      {fiche.aRelire
                        ? 'Relire le compte rendu'
                        : fiche.compteRendu
                          ? 'Voir le compte rendu'
                          : 'Préparer, écrire le compte rendu'}
                    </span>
                  </a>
                )}
                {fiche.reserve && fiche.statut !== 'rdv' && (
                  <Choix
                    icone="users"
                    onClick={() => {
                      fermerMenu();
                      void trier('rdv');
                    }}
                  >
                    C’est un rendez-vous
                  </Choix>
                )}
                {fiche.lien && (
                  <a className="mails-item" href={fiche.lien} target="_blank" rel="noreferrer">
                    <Icon name="external" />
                    <span>Ouvrir dans l’agenda d’origine</span>
                  </a>
                )}
                {fiche.modifiable ? (
                  <Choix
                    icone="trash"
                    onClick={() => {
                      fermerMenu();
                      if (fiche.serie) setSupprimer(true);
                      else p.onSupprimer(fiche, 'une');
                    }}
                  >
                    Supprimer
                  </Choix>
                ) : (
                  <p className="mails-menu-t">Cet agenda se lit seulement.</p>
                )}
              </>
            )}
          </Menu>
        )}
        <button type="button" className="mails-bouton" aria-label="Fermer" onClick={quitter}>
          <Icon name="x" />
        </button>
      </header>
      {e.statut === 'a_trier' && fiche && (
        <div className="agenda-tri">
          <p>Est-ce un rendez-vous ?</p>
          <button type="button" className="btn" onClick={() => void trier('rdv')}>
            Oui
          </button>
          <button type="button" className="btn" onClick={() => void trier('ignore')}>
            Non, de l’organisation
          </button>
        </div>
      )}
      {fiche?.aConvertir && (
        <div className="agenda-tri">
          <p>
            {fiche.serie
              ? 'Cette série vient de Google Agenda.'
              : 'Ce rendez-vous vient de Google Agenda.'}
          </p>
          <button type="button" className="btn" onClick={() => p.onConvertir(fiche)}>
            Convertir en rendez-vous OS
          </button>
        </div>
      )}
      <ul>
        {ligne(
          'clock',
          <>
            {quandDe(e)}
            {fiche?.repetition && (
              <small>
                {RYTHMES[fiche.repetition.rythme]}
                {fiche.repetition.jusquau && ` jusqu’au ${jourCourt(fiche.repetition.jusquau)}`}
              </small>
            )}
            {e.serie && fiche && !fiche.repetition && <small>Fait partie d’une série</small>}
          </>,
        )}
        {e.lieu && ligne('map', e.lieu)}
        {fiche?.organisateur &&
          !fiche.organise &&
          ligne('personne', `Organisé par ${fiche.organisateur.nom ?? fiche.organisateur.adresse}`)}
        {fiche && fiche.participants.length > 0
          ? ligne(
              'users',
              <>
                {fiche.participants.map((x) => (
                  <span key={x.adresse} className="agenda-invite" title={x.adresse}>
                    {x.contact ? (
                      <a href={vers('contact', x.contact.id)}>{x.contact.nom}</a>
                    ) : (
                      (x.nom ?? x.adresse)
                    )}
                    <small className={`rep-${x.reponse}`}>{REPONSES[x.reponse]}</small>
                  </span>
                ))}
                {peutRenvoyer(fiche) && (
                  <button type="button" className="lien" onClick={() => p.onRenvoyer(fiche)}>
                    Renvoyer l’invitation
                  </button>
                )}
              </>,
            )
          : null}
        {crm && crm.length > 0 && ligne('building', <span className="agenda-liens">{crm}</span>)}
        {fiche?.description &&
          ligne('list', <p className="agenda-texte">{texteDe(fiche.description)}</p>)}
        {fiche?.agenda && !agenda?.principal && ligne('cal', fiche.agenda.nom)}
        {rappel && ligne('alerte', rappel)}
      </ul>
      {!fiche && !echec && (
        <p className="agenda-charge" aria-busy="true">
          Lecture…
        </p>
      )}
      {echec && (
        <p role="alert" className="agenda-refus">
          {echec}
        </p>
      )}
      {supprimer ? (
        <div className="agenda-tri">
          <p>Que supprimer ?</p>
          <button type="button" className="btn" onClick={() => p.onSupprimer(fiche!, 'une')}>
            Ce rendez-vous
          </button>
          <button type="button" className="btn" onClick={() => p.onSupprimer(fiche!, 'tout')}>
            Toute la série
          </button>
        </div>
      ) : (
        <footer>
          {e.lienVisio && <Rejoindre slug={slug} rdvId={e.rdvId} lien={e.lienVisio} />}
          {e.modifiable && (
            <button
              type="button"
              className="btn"
              disabled={!fiche}
              onClick={() => fiche && p.onModifier(fiche)}
            >
              <Icon name="edit" />
              Modifier
            </button>
          )}
        </footer>
      )}
    </div>
  );
}

export const rappelDit = (minutes: number) =>
  minutes % 1440 === 0 && minutes > 0
    ? minutes === 1440
      ? '1\u00a0jour'
      : `${minutes / 1440}\u00a0jours`
    : dureeDite(minutes);
