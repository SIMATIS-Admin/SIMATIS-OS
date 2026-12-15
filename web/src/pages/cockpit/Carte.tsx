import { useRef, useState } from 'react';
import type { CandidatCockpit } from '../../api.js';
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
  // Le jour où part un report, en toutes lettres (« jeudi »).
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
    : { texte: cle ? OUVRIR[cle] : 'Commencer', agir: actions.onCommencer };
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
              aria-label={`Reporter à ${reporterAu} : ${carte.titre}`}
              onClick={() => actions.onReporter(carte)}
            >
              Reporter à {reporterAu}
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
