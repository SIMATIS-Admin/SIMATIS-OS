import { Modal } from '../Overlay.js';

// [touches séparées par deux espaces, ce qu'elles font]
export type Raccourci = [touches: string, geste: string];

export const Raccourcis = ({
  touches,
  onFermer,
}: {
  touches: Raccourci[];
  onFermer: () => void;
}) => (
  <Modal title="Raccourcis du clavier" onClose={onFermer}>
    <dl className="inbox-touches">
      {touches.map(([t, geste]) => (
        <div key={t}>
          <dt>{geste}</dt>
          <dd>
            {t.split('  ').map((x) => (
              <kbd key={x}>{x}</kbd>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  </Modal>
);
