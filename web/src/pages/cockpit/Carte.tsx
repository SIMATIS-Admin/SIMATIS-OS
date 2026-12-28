import { useId, useRef, useState, type ReactNode } from 'react';
import type { CandidatCockpit } from '../../api.js';
import { htmlEnTexte } from '../../aideRelance.js';
import { Icon } from '../../icons.js';
import { UNITES, duree, estCleSeance, heureLisible } from './outils.js';
import type { Mails } from './temps.js';

const MIN = 5;
const MAX = 480;

// La durée se corrige sur place : le champ occupe la même case que le texte, rien ne bouge autour.
function Duree({ carte, onChange }: { carte: CandidatCockpit; onChange: (m: number) => void }) {
  const [saisie, setSaisie] = useState<string | null>(null);
  const bouton = useRef<HTMLButtonElement>(null);
  const texte = `${carte.estimee ? 'environ ' : ''}${duree(carte.minutes)}`;
  // Les sujets et les séances ont une durée d'usage, sans champ où l'enregistrer.
  if (carte.genre !== 'tache') return <span className="aj-duree">{texte}</span>;

  const fermer = (enregistrer: boolean, auClavier: boolean) => {
    if (saisie === null) return;
    const minutes = Number(saisie);
    setSaisie(null);
    if (auClavier) setTimeout(() => bouton.current?.focus(), 0);
    if (enregistrer && Number.isInteger(minutes) && minutes >= MIN && minutes <= MAX)
      if (minutes !== carte.minutes || carte.estimee) onChange(minutes);
  };
  return (
    <span className="aj-duree modifiable">
      <button
        ref={bouton}
        type="button"
        hidden={saisie !== null}
        aria-label={`Durée : ${texte}. Modifier pour ${carte.titre}`}
        onClick={() => setSaisie(String(carte.minutes))}
      >
        {texte}
      </button>
      {saisie !== null && (
        <span className="aj-duree-saisie">
          <input
            type="number"
            min={MIN}
            max={MAX}
            step={5}
            autoFocus
            value={saisie}
            aria-label={`Durée en minutes : ${carte.titre}`}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setSaisie(e.target.value)}
            onBlur={() => fermer(true, false)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') fermer(true, true);
              if (e.key === 'Escape') fermer(false, true);
            }}
          />{' '}
          min
        </span>
      )}
    </span>
  );
}

const heureFixee = (echeance: string | null) =>
  echeance ? `à ${heureLisible(echeance)}` : "aujourd'hui";

const OUVRIR = {
  mails: 'Ouvrir la prospection',
  salesnav: 'Ouvrir le Radar',
  marketing: 'Ouvrir les publications',
} as const;
const OUVRIR_CAMPAGNE = 'Ouvrir la campagne';

export type ActionsCarte = {
  onCommencer: (c: CandidatCockpit) => void;
  onConfier: (c: CandidatCockpit) => void;
  onFait: (c: CandidatCockpit) => void;
  onReporter: (c: CandidatCockpit) => void;
  onDuree: (c: CandidatCockpit, minutes: number) => void;
};

// Une chose à faire : d'où elle vient, ce que c'est, combien de temps, et les gestes possibles.
export function Carte({
  carte,
  espace,
  reporterAu,
  attente,
  premiere = false,
  secondaire = false,
  ...actions
}: {
  carte: CandidatCockpit;
  espace: string;
  // Le jour où part un report, en toutes lettres (« à jeudi »).
  reporterAu: string;
  // Une action est en route sur cette carte : « fait » garde la case cochée en attendant.
  attente: 'fait' | 'autre' | null;
  // La carte proposée d'abord : la seule dont le bouton est plein.
  premiere?: boolean;
  // Ligne de « Plus tard » : mêmes gestes, moins de place.
  secondaire?: boolean;
} & ActionsCarte) {
  const cle = carte.genre === 'seance' && estCleSeance(carte.sourceId) ? carte.sourceId : null;
  const principal = carte.mission
    ? { texte: 'Confier la mission', agir: actions.onConfier }
    : {
        texte: cle
          ? OUVRIR[cle]
          : carte.campagne
            ? OUVRIR_CAMPAGNE
            : carte.mail === 'prete'
              ? 'Relire'
              : 'Commencer',
        agir: actions.onCommencer,
      };
  return (
    <li className={`aj-carte${secondaire ? ' secondaire' : ''}`} aria-busy={attente !== null}>
      <input
        type="checkbox"
        aria-label={`Fait : ${carte.titre}`}
        checked={attente === 'fait'}
        onChange={() => actions.onFait(carte)}
      />
      <div className="aj-carte-texte">
        <p className="aj-espace">{espace}</p>
        <p className="aj-titre">{carte.titre}</p>
        <Note texte={carte.note} />
        <div className="aj-meta">
          <Duree carte={carte} onChange={(m) => actions.onDuree(carte, m)} />
          {cle && carte.objectif !== undefined && (
            <span>
              {carte.objectif} {UNITES[cle][carte.objectif > 1 ? 1 : 0]}
            </span>
          )}
          {carte.urgence && (
            <span className="badge amber">
              {carte.urgence === 'retard' ? 'en retard' : heureFixee(carte.echeance)}
            </span>
          )}
          {carte.genre === 'tache' && (
            <button
              type="button"
              className="aj-reporter"
              aria-label={`Reporter ${reporterAu} : ${carte.titre}`}
              onClick={() => actions.onReporter(carte)}
            >
              Reporter {reporterAu}
            </button>
          )}
        </div>
      </div>
      <button
        type="button"
        className={`btn sm${premiere ? ' primary' : ''}`}
        aria-label={`${principal.texte} : ${carte.titre}`}
        onClick={() => principal.agir(carte)}
      >
        {principal.texte}
      </button>
    </li>
  );
}

export const titreMails = ({ mail, personnes, suite }: Mails) => {
  const s = personnes > 1 ? 's' : '';
  const n = `${personnes} ${suite ? `autre${s} ` : ''}`;
  if (mail === 'campagne') return `Relire ${n}relance${s} de campagne`;
  if (mail === 'prete') return `Relire ${n}relance${s} préparée${s}`;
  if (mail === 'attendue') return `${n}relance${s} à préparer`;
  return mail === 'relance' ? `Relancer ${n}contact${s}` : `Traiter ${n}mail${s}`;
};

// Les notes viennent du CRM (HTML) ou de l'OS (texte brut) : une adresse entre chevrons n'est pas une
// balise, l'adresse d'un lien doit rester lisible, et le serveur a pu couper au milieu d'une balise.
export const noteEnTexte = (note: string) =>
  htmlEnTexte(
    note
      .replace(/<([^<>\s@]+@[^<>\s@]+)>/g, '&lt;$1&gt;')
      .replace(
        /<a\b[^>]*?href="(https?:[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi,
        (_, lien: string, texte: string) => (texte.includes(lien) ? texte : `${texte} (${lien})`),
      )
      .replace(/<\/?[a-z][^<>]*$/i, ''),
  );

// Ce que la note d'une tâche dit de faire ; rien si elle est vide, même avec des balises.
const NOTE_VISIBLE = 400;
export function Note({ texte }: { texte: string | undefined }) {
  const [entiere, setEntiere] = useState(false);
  const note = noteEnTexte(texte ?? '');
  if (!note) return null;
  const longue = note.length > NOTE_VISIBLE;
  return (
    <>
      <p className="aj-note">{longue && !entiere ? `${note.slice(0, NOTE_VISIBLE)}…` : note}</p>
      {longue && (
        <button
          type="button"
          className="aj-reporter"
          aria-expanded={entiere}
          onClick={() => setEntiere(!entiere)}
        >
          {entiere ? 'Réduire la note' : 'Lire toute la note'}
        </button>
      )}
    </>
  );
}

// Les mails d'un espace : on déroule les relances une par une, on reporte le tout, ou on ouvre le
// détail pour en traiter un à part. Sans personne liée, il n'y a pas de séquence : le détail, avec la
// note de chaque tâche, est le geste principal. Pas de case « fait » : elle en cocherait plusieurs d'un coup.
export function CarteMails({
  mails,
  espace,
  reporterAu,
  attente,
  premiere,
  secondaire,
  preparation,
  onLancer,
  onReporter,
  children,
}: {
  mails: Mails;
  espace: string;
  reporterAu: string;
  attente: boolean;
  premiere: boolean;
  secondaire: boolean;
  // Relances que Claude préparera : où il en est, et s'il peut commencer tout de suite.
  preparation?: { etat: string; possible: boolean } | undefined;
  onLancer: () => void;
  onReporter: () => void;
  // Les cartes des mails, montrées à la demande.
  children: ReactNode;
}) {
  const [detail, setDetail] = useState(false);
  const liste = useId();
  const titre = titreMails(mails);
  // « Commencer » et « Ouvrir la campagne » mènent ailleurs ; sinon le détail est le geste principal.
  const lancer =
    mails.mail === 'relance'
      ? 'Commencer'
      : mails.mail === 'prete'
        ? 'Relire'
        : preparation?.possible
          ? 'Préparer maintenant'
          : mails.campagne
            ? OUVRIR_CAMPAGNE
            : undefined;
  const bascule = {
    'aria-expanded': detail,
    'aria-controls': liste,
    'aria-label': `${detail ? 'Masquer' : 'Voir'} ${lancer || preparation ? 'le détail' : 'les mails'} : ${titre}, ${espace}`,
    onClick: () => setDetail(!detail),
  };
  return (
    <li className={`aj-carte${secondaire ? ' secondaire' : ''}`} aria-busy={attente}>
      <span className="aj-carte-icone" aria-hidden="true">
        <Icon name="mail" />
      </span>
      <div className="aj-carte-texte">
        <p className="aj-espace">{espace}</p>
        <p className="aj-titre">{titre}</p>
        <div className="aj-meta">
          <span className="aj-duree">{preparation?.etat ?? `environ ${duree(mails.minutes)}`}</span>
          {(lancer || preparation) && (
            <button type="button" className="aj-reporter" {...bascule}>
              {detail ? 'Masquer le détail' : 'Voir le détail'}
            </button>
          )}
          <button
            type="button"
            className="aj-reporter"
            aria-label={`Reporter ${reporterAu} : ${titre}, ${espace}`}
            onClick={onReporter}
          >
            Reporter {reporterAu}
          </button>
        </div>
      </div>
      {(lancer || !preparation) && (
        <button
          type="button"
          className={`btn sm${premiere ? ' primary' : ''}`}
          {...(lancer
            ? { 'aria-label': `${lancer} : ${titre}, ${espace}`, onClick: onLancer }
            : bascule)}
        >
          {lancer ?? (detail ? 'Masquer les mails' : 'Voir les mails')}
        </button>
      )}
      <ul id={liste} className="aj-liste aj-detail" hidden={!detail}>
        {detail && children}
      </ul>
    </li>
  );
}
