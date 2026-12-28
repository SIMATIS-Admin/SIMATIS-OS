import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  actualiserLinkedin,
  fetchInbox,
  fetchRoutines,
  lancerRoutine,
  lancerTri,
  type RoutineInfo,
} from '../../../api.js';
import { Icon } from '../../../icons.js';
import { useLibelles } from '../../../shell/essentiel.js';
import { Menu } from '../Menu.js';
import { enTete, pluriel, quandA, quandDe } from '../textes.js';
import { Claude } from './Rangement.js';
import { dire, useArret, useSuivi } from './useAssistant.js';

type Cle = 'inbox' | 'linkedin' | 'tri';
const CLES: Cle[] = ['inbox', 'linkedin', 'tri'];
type Suite = { texte: string } | { refus: string } | null;
type Lancer = (cle: Cle) => Promise<Suite>;

const PAS = 3_000;
const MINUTE = 60_000;
// Au-delà, le Mac dort ou Claude n'est pas joignable : la demande peut attendre longtemps.
const ATTENTE_NORMALE = 2 * MINUTE;

const ouverte = (r: RoutineInfo | undefined) =>
  r?.derniere?.statut === 'demandee' || r?.derniere?.statut === 'en_cours';

// Ce que chaque source a de propre ; tout le reste se dit pareil.
const MOTS: Record<Cle, { faite: string; jamais: string; acte: string; enCours: string }> = {
  inbox: {
    faite: 'Lus par Claude',
    jamais: 'Jamais lus',
    acte: 'la lecture',
    enCours: 'Lecture en cours…',
  },
  linkedin: {
    faite: 'Lu dans votre Chrome',
    jamais: 'Jamais lu',
    acte: 'la lecture',
    enCours: 'Lecture en cours…',
  },
  tri: {
    faite: 'Rangé',
    jamais: 'Après chaque lecture des mails',
    acte: 'le rangement',
    enCours: 'Rangement en cours…',
  },
};

function etatDe(cle: Cle, r: RoutineInfo | undefined): { texte: string; mal?: boolean } {
  const mots = MOTS[cle];
  if (r && !r.actif)
    return { texte: cle === 'linkedin' ? 'Aperçus seulement, lecture en pause' : 'En pause' };
  const e = r?.derniere;
  if (!e) return { texte: mots.jamais };
  const quand = e.fin ?? e.createdAt;
  if (e.statut === 'echouee')
    return { texte: `${enTete(mots.acte)} ${quandDe(quand)} n’a pas abouti`, mal: true };
  if (e.statut === 'terminee') return { texte: `${mots.faite} ${quandA(quand)}` };
  return e.statut === 'demandee' && Date.now() - Date.parse(e.createdAt) > ATTENTE_NORMALE
    ? { texte: 'Partira tout seul dès que possible' }
    : { texte: mots.enCours };
}

// À droite des onglets : de quand date l'Inbox, source par source, et de quoi la mettre à jour.
export function Sources({
  slug,
  propre,
  onReleve,
}: {
  slug: string;
  // Mon activité : LinkedIn ne se lit que là.
  propre: boolean;
  // De nouvelles entrées ont pu arriver.
  onReleve: () => void;
}) {
  const { deBoite } = useLibelles();
  const arret = useArret(slug);
  const [routines, setRoutines] = useState<RoutineInfo[] | null>(null);
  const [lancee, setLancee] = useState<Cle | null>(null);
  const [refus, setRefus] = useState<string | null>(null);
  const de = (cle: Cle) => routines?.find((r) => r.cle === cle);
  // L'heure affichée reste ce qu'elle est quand le serveur ne répond pas.
  const lire = useCallback(() => fetchRoutines(slug).then(setRoutines, () => undefined), [slug]);
  useEffect(() => void lire(), [lire]);
  useSuivi(true, () => void lire(), CLES.some((c) => ouverte(de(c))) ? PAS : MINUTE);

  const prevenir = useRef(onReleve);
  prevenir.current = onReleve;
  const suivies = useRef<string[]>([]);
  useEffect(() => {
    if (!routines) return;
    const encore = CLES.filter((c) => ouverte(routines.find((r) => r.cle === c)));
    const finie = suivies.current.some((c) => !encore.includes(c as Cle));
    suivies.current = encore;
    if (finie) prevenir.current();
  }, [routines]);

  const actes: Record<Cle, () => Promise<string>> = {
    inbox: async () => {
      await lancerRoutine(slug, 'inbox');
      return 'Claude lit vos mails et votre agenda.';
    },
    // Les notifications d'abord. LinkedIn ne s'ouvre que s'il reste un message à y lire.
    linkedin: async () => {
      await actualiserLinkedin(slug);
      prevenir.current();
      const n = (await fetchInbox(slug, 'ouvertes')).filter((s) => s.messageALire).length;
      if (n === 0) return 'Rien de nouveau sur LinkedIn.';
      if (!de('linkedin')?.actif)
        return `${pluriel(n, 'message', 'messages')} à lire sur LinkedIn : leur lecture est en pause dans les routines.`;
      await lancerRoutine(slug, 'linkedin');
      return `LinkedIn va s’ouvrir dans votre Chrome pour lire ${pluriel(n, 'message', 'messages')}.`;
    },
    tri: async () => {
      const { lances, refus: raison } = await lancerTri(slug);
      return lances > 0
        ? 'Claude relit la liste : sa proposition arrive dans quelques minutes.'
        : (raison ?? 'Rien à ranger : Claude a déjà tout relu.');
    },
  };
  const lancer: Lancer = async (cle) => {
    if (lancee) return null;
    setLancee(cle);
    setRefus(null);
    let suite: Suite;
    try {
      suite = { texte: await actes[cle]() };
    } catch (e) {
      suite = { refus: dire(e) };
    }
    await lire();
    setLancee(null);
    return suite;
  };

  const mails = de('inbox');
  const etat = etatDe('inbox', mails);
  const enCours = lancee === 'inbox' || ouverte(mails);
  const date = arret
    ? 'Claude est à l’arrêt'
    : mails?.actif && mails.derniere?.statut === 'terminee'
      ? `À jour ${quandA(mails.derniere.fin ?? mails.derniere.createdAt)}`
      : etat.texte;
  const nom = `Mettre à jour ${deBoite}`;
  return (
    <div className="mails-fraicheur">
      {refus && <p role="alert">{refus}</p>}
      {routines && (
        <Menu
          droite
          large
          nom={`Dernières mises à jour. ${date}`}
          classe={`mails-date${arret || etat.mal ? ' mal' : ''}`}
          contenu={
            <>
              <span>{date}</span>
              <Icon name="down" />
            </>
          }
        >
          {() => (
            <Detail
              slug={slug}
              arret={arret}
              lancer={lancer}
              sources={(['inbox', ...(propre ? ['linkedin' as const] : []), 'tri'] as Cle[]).map(
                (cle) => ({
                  cle,
                  ...etatDe(cle, de(cle)),
                  // Les aperçus de LinkedIn arrivent même quand la lecture des messages est en pause.
                  pause: cle !== 'linkedin' && de(cle)?.actif === false,
                  occupee: lancee !== null || ouverte(de(cle)),
                }),
              )}
            />
          )}
        </Menu>
      )}
      <button
        type="button"
        className="mails-bouton"
        aria-label={nom}
        title={nom}
        aria-busy={enCours}
        disabled={mails?.actif === false}
        onClick={() => {
          if (enCours) return;
          void lancer('inbox').then((s) => s && 'refus' in s && setRefus(s.refus));
        }}
      >
        <Icon name="refresh" />
      </button>
    </div>
  );
}

type Source = { cle: Cle; texte: string; mal?: boolean; pause: boolean; occupee: boolean };
const LIGNES: Record<Cle, { nom: string; icone: ReactNode; bouton: string; dit: string }> = {
  inbox: {
    nom: 'Mails et agenda',
    icone: <Icon name="mail" />,
    bouton: 'Lire',
    dit: 'Lire les mails et l’agenda',
  },
  linkedin: {
    nom: 'LinkedIn',
    icone: <Icon name="users" />,
    bouton: 'Lire',
    dit: 'Lire LinkedIn',
  },
  tri: {
    nom: 'Rangement par Claude',
    icone: <Claude />,
    bouton: 'Ranger',
    dit: 'Ranger maintenant',
  },
};
function Detail({
  slug,
  arret,
  sources,
  lancer,
}: {
  slug: string;
  arret: string | null;
  sources: Source[];
  lancer: Lancer;
}) {
  const [suite, setSuite] = useState<Suite>(null);
  const ligne = ({ cle, texte, mal, pause, occupee }: Source) => {
    const l = LIGNES[cle];
    return (
      <li key={cle}>
        <i>{l.icone}</i>
        <span>
          <b>{l.nom}</b>
          <small className={mal ? 'mal' : undefined}>{texte}</small>
        </span>
        {!pause && (
          <button
            type="button"
            className="btn sm"
            aria-label={l.dit}
            disabled={occupee}
            onClick={() => {
              setSuite(null);
              void lancer(cle).then(setSuite);
            }}
          >
            {l.bouton}
          </button>
        )}
      </li>
    );
  };
  const [mails, ...autres] = sources;
  return (
    <>
      {arret && (
        <p className="inbox-arret">
          Claude est à l’arrêt : {arret}.{' '}
          <a href={`#/${slug}/parametres/onglet/routines`}>Voir pourquoi</a>
        </p>
      )}
      <ul className="inbox-sources">
        {mails && ligne(mails)}
        <li>
          <i>
            <Icon name="globe" />
          </i>
          <span>
            <b>Site et partenaires</b>
            <small>Arrivent tout seuls, en quelques minutes</small>
          </span>
        </li>
        {autres.map(ligne)}
      </ul>
      <p role="status" className="inbox-suite">
        {suite && 'texte' in suite && suite.texte}
      </p>
      {suite && 'refus' in suite && (
        <p role="alert" className="inbox-suite mal">
          {suite.refus}
        </p>
      )}
    </>
  );
}
