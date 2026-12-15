import { useState } from 'react';
import type { PropositionItem } from '../api.js';
import { brouillonPour, type ActionRelance } from '../aideRelance.js';
import { VoletAction } from './AideRelanceVolet.js';
import { Fenetre } from './Fenetre.js';

// Les actions une par une, puis le bilan. L'écran qui l'ouvre garde ses propres effets (reports,
// relecture) : ici on ne fait qu'avancer.
export function SequenceRelance({
  slug,
  actions,
  brouillons,
  ecarter = true,
  onMasquer,
  onFait,
  onFermer,
}: {
  slug: string;
  actions: ActionRelance[];
  brouillons: PropositionItem[];
  // Offre « Pas pertinent », qui ne vaut que pour la liste de l'aide à la relance.
  ecarter?: boolean;
  onMasquer: (a: ActionRelance, jours: number, pourToujours: boolean) => void;
  onFait: (a: ActionRelance, jours: number) => void;
  onFermer: () => void;
}) {
  const [i, setI] = useState(0);
  const [bilan, setBilan] = useState({ faites: 0, reportees: 0, passees: 0 });
  const avancer = (cle: keyof typeof bilan) => {
    setBilan((b) => ({ ...b, [cle]: b[cle] + 1 }));
    setI((n) => n + 1);
  };
  const courante = actions[i];
  if (courante)
    return (
      <VoletAction
        // Deux contacts d'une même entreprise portent la même clé d'action.
        key={i}
        slug={slug}
        action={courante}
        prepare={brouillonPour(courante, brouillons)}
        ecarter={ecarter}
        sequence={{ n: i + 1, total: actions.length, onPasser: () => avancer('passees') }}
        onMasquer={(jours, pourToujours) => {
          onMasquer(courante, jours, pourToujours);
          avancer('reportees');
        }}
        onFait={(jours) => {
          onFait(courante, jours);
          avancer('faites');
        }}
        onFermer={onFermer}
      />
    );
  return (
    <Fenetre
      titre="Séquence terminée"
      onFermer={onFermer}
      pied={
        <button className="btn primary" type="button" onClick={onFermer}>
          Fermer
        </button>
      }
    >
      <p>
        {actions.length} action(s) passées en revue : <b>{bilan.faites}</b> faite(s),{' '}
        <b>{bilan.reportees}</b> reportée(s) ou écartée(s), <b>{bilan.passees}</b> laissée(s) pour
        plus tard.
      </p>
    </Fenetre>
  );
}
