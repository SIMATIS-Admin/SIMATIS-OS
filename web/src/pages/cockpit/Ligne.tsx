import type { CandidatCockpit } from '../../api.js';
import { Carte, CarteMails, type Report } from './Carte.js';
import type { LigneCockpit, Mails } from './lots.js';

export type GestesLigne = {
  nomEspace: (espace: string) => string;
  report: Report;
  attente: Record<string, 'fait' | 'autre'>;
  onCommencer: (c: CandidatCockpit) => void;
  // Dérouler les mails d'un espace.
  onLancer: (m: Mails) => void;
  onFait: (c: CandidatCockpit) => void;
  onReporter: (cle: string, cartes: CandidatCockpit[]) => void;
  onDuree: (c: CandidatCockpit, minutes: number) => void;
};

// Une ligne de « À faire vous-même » : une tâche, ou les mails d'un espace avec leur détail.
export function Ligne({
  l,
  secondaire = false,
  ...gestes
}: { l: LigneCockpit; secondaire?: boolean } & GestesLigne) {
  const { nomEspace, report, attente, onLancer, onReporter, onCommencer, onFait, onDuree } = gestes;
  if (l.genre === 'mails')
    return (
      <CarteMails
        mails={l}
        espace={nomEspace(l.espace)}
        report={report}
        attente={!!attente[l.id]}
        onLancer={() => onLancer(l)}
        onReporter={() => onReporter(l.id, l.taches)}
      >
        {l.taches.map((c) => (
          <Ligne key={c.id} l={c} secondaire {...gestes} />
        ))}
      </CarteMails>
    );
  return (
    <Carte
      carte={l}
      espace={nomEspace(l.espace)}
      report={report}
      attente={attente[l.id] ?? null}
      secondaire={secondaire}
      onCommencer={onCommencer}
      onFait={onFait}
      onReporter={(c) => onReporter(c.id, [c])}
      onDuree={onDuree}
    />
  );
}
