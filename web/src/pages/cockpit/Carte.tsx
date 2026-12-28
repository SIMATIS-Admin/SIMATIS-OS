import { useId, useRef, useState, type ReactNode } from 'react';
import type { CandidatCockpit } from '../../api.js';
import { htmlEnTexte } from '../../aideRelance.js';
import { Icon } from '../../icons.js';
import { titreLigne, type Mails } from './lots.js';
import { UNITES, duree, estCleSeance, heureLisible } from './outils.js';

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

// Le jour où part un report : « à jeudi » dans une phrase, « jeudi » sur le bouton.
export type Report = { quand: string; court: string };

function Reporter({
  report: { quand, court },
  quoi,
  onReporter,
}: {
  report: Report;
  quoi: string;
  onReporter: () => void;
}) {
  return (
    <button
      type="button"
      className="aj-reporter"
      title={`Reporter ${quand}`}
      aria-label={`Reporter ${quand} : ${quoi}`}
      onClick={onReporter}
    >
      <Icon name="right" />
      <span>{court}</span>
    </button>
  );
}

export type ActionsCarte = {
  onCommencer: (c: CandidatCockpit) => void;
  onFait: (c: CandidatCockpit) => void;
  onReporter: (c: CandidatCockpit) => void;
  onDuree: (c: CandidatCockpit, minutes: number) => void;
};

// Une chose à faire : ce que c'est, d'où elle vient, combien de temps, et les gestes possibles.
export function Carte({
  carte,
  espace,
  report,
  attente,
  secondaire = false,
  ...actions
}: {
  carte: CandidatCockpit;
  espace: string;
  report: Report;
  // Une action est en route sur cette carte : « fait » garde la case cochée en attendant.
  attente: 'fait' | 'autre' | null;
  // Ligne d'une liste dépliée : mêmes gestes, moins de poids.
  secondaire?: boolean;
} & ActionsCarte) {
  const cle = carte.genre === 'seance' && estCleSeance(carte.sourceId) ? carte.sourceId : null;
  const texte = carte.mission ? 'Confier la mission' : cle ? OUVRIR[cle] : 'Commencer';
  return (
    <li className={`aj-carte${secondaire ? ' secondaire' : ''}`} aria-busy={attente !== null}>
      <input
        type="checkbox"
        aria-label={`Fait : ${carte.titre}`}
        checked={attente === 'fait'}
        onChange={() => actions.onFait(carte)}
      />
      <div className="aj-carte-texte">
        <p className="aj-titre">{carte.titre}</p>
        <Note texte={carte.note} />
        <div className="aj-meta">
          <span className="aj-espace">{espace}</span>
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
        </div>
      </div>
      {carte.genre === 'tache' && (
        <Reporter report={report} quoi={carte.titre} onReporter={() => actions.onReporter(carte)} />
      )}
      <button
        type="button"
        className="btn sm"
        aria-label={`${texte} : ${carte.titre}`}
        onClick={() => actions.onCommencer(carte)}
      >
        {texte}
      </button>
    </li>
  );
}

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
          className="aj-souligne"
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
// détail pour en traiter un à part. Sans personne liée, il n'y a pas de feuille à dérouler : le
// détail, avec la note de chaque tâche, est le geste principal. Pas de case « fait » : elle en
// cocherait plusieurs d'un coup.
export function CarteMails({
  mails,
  espace,
  report,
  attente,
  onLancer,
  onReporter,
  children,
}: {
  mails: Mails;
  espace: string;
  report: Report;
  attente: boolean;
  onLancer: () => void;
  onReporter: () => void;
  // Les cartes des mails, montrées à la demande.
  children: ReactNode;
}) {
  const [detail, setDetail] = useState(false);
  const liste = useId();
  const quoi = `${titreLigne(mails)}, ${espace}`;
  const relances = mails.mail === 'relance';
  const texte = `${detail ? 'Masquer' : 'Voir'} ${relances ? 'le détail' : 'les mails'}`;
  const bascule = (classe: string) => (
    <button
      type="button"
      className={classe}
      aria-expanded={detail}
      aria-controls={liste}
      aria-label={`${texte} : ${quoi}`}
      onClick={() => setDetail(!detail)}
    >
      {texte}
    </button>
  );
  return (
    <li className="aj-carte" aria-busy={attente}>
      <span className="aj-carte-icone" aria-hidden="true">
        <Icon name="mail" />
      </span>
      <div className="aj-carte-texte">
        <p className="aj-titre">{titreLigne(mails)}</p>
        <div className="aj-meta">
          <span className="aj-espace">{espace}</span>
          <span className="aj-duree">environ {duree(mails.minutes)}</span>
          {relances && bascule('aj-souligne')}
        </div>
      </div>
      <Reporter report={report} quoi={quoi} onReporter={onReporter} />
      {relances ? (
        <button
          type="button"
          className="btn sm"
          aria-label={`Commencer : ${quoi}`}
          onClick={onLancer}
        >
          Commencer
        </button>
      ) : (
        bascule('btn sm')
      )}
      <ul id={liste} className="aj-detail" hidden={!detail}>
        {detail && children}
      </ul>
    </li>
  );
}
