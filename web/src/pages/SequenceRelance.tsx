import { useState } from 'react';
import type { PropositionItem } from '../api.js';
import { brouillonPour, tachesReglees, type ActionRelance } from '../aideRelance.js';
import { VoletRelance } from './AideRelanceVolet.js';
import { Fenetre } from './Fenetre.js';

// Les actions une par une, puis le bilan. L'écran qui l'ouvre garde ses propres effets (reports,
// relecture) : ici on ne fait qu'avancer.
export function SequenceRelance({
  slug,
  actions,
  brouillons,
  ecarter = true,
  note = null,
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
  // Ajouté au bilan.
  note?: string | null;
  onFermer: () => void;
}) {
  const [i, setI] = useState(0);
  const [bilan, setBilan] = useState({ faites: 0, reportees: 0, passees: 0, simulees: 0 });
  const [reglees, setReglees] = useState<string[]>([]);
  const avancer = (cle: keyof typeof bilan, tacheIds: string[] = []) => {
    const deja = [...reglees, ...tacheIds];
    // Deux fiches de la même personne partagent un mail : une fois parti, il ne se remontre pas.
    let suivante = i + 1;
    while (
      actions[suivante]?.tacheIds.length &&
      actions[suivante]?.tacheIds.every((id) => deja.includes(id))
    )
      suivante += 1;
    setReglees(deja);
    setBilan((b) => ({ ...b, [cle]: b[cle] + suivante - i }));
    setI(suivante);
  };
  const courante = actions[i];
  const prepare = courante ? brouillonPour(courante, brouillons) : null;
  if (courante)
    return (
      <VoletRelance
        // Deux contacts d'une même entreprise portent la même clé d'action : les tâches les
        // distinguent. Le texte préparé ne passe ainsi jamais d'un contact à l'autre.
        key={`${i}:${courante.id}:${courante.tacheIds.join()}`}
        slug={slug}
        action={courante}
        prepare={prepare}
        ecarter={ecarter}
        sequence={{ n: i + 1, total: actions.length, onPasser: () => avancer('passees') }}
        onMasquer={(jours, pourToujours) => {
          onMasquer(courante, jours, pourToujours);
          avancer('reportees');
        }}
        onFait={(jours, simulation, ecartee) => {
          onFait(courante, jours);
          if (simulation) setBilan((b) => ({ ...b, simulees: b.simulees + 1 }));
          avancer(ecartee ? 'reportees' : 'faites', tachesReglees(courante, prepare));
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
      {bilan.simulees > 0 && (
        <p>{bilan.simulees} faite(s) dans l'OS seulement : HubSpot n'a pas été modifié.</p>
      )}
      {note && <p>{note}</p>}
    </Fenetre>
  );
}
