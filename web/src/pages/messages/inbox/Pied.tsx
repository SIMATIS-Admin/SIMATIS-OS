import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { SimulationTache, SujetVue } from '../../../api.js';
import { Icon } from '../../../icons.js';
import { sansDouble } from '../Boutons.js';
import { enTete } from '../textes.js';
import { DemandeEntree, type TexteOuvert } from './Demande.js';
import type { Gestes } from './gestes.js';
import { Claude } from './Rangement.js';
import { nommee, qui, type DecisionRangeable } from './regles.js';
import type { Assistant } from './useAssistant.js';
import type { Entrees } from './useEntrees.js';

export type Decision = Pick<Entrees, 'agir' | 'noter' | 'relire'> & {
  // L'espace ouvert ; celui de l'entrée est `s.instance.slug`.
  slug: string;
  s: SujetVue;
  suivante: SujetVue | undefined;
  // Ce que Claude proposait d'en faire quand elle s'est ouverte.
  offre: DecisionRangeable | null;
  gestes: Gestes;
  assistant: Assistant;
  // Fait le geste et ouvre l'entrée suivante. `attendre` : seulement une fois le serveur d'accord,
  // pour ce qui part au-dehors ou porte un texte.
  decider: (geste: () => Promise<boolean>, attendre?: boolean) => void;
  // Un envoi est en route.
  occupe: boolean;
  maintenant: Date;
};
const Contexte = createContext<Decision | null>(null);
export const Decider = Contexte.Provider;
export function useDecision(): Decision {
  const d = useContext(Contexte);
  if (!d) throw new Error('Aucune entrée ouverte');
  return d;
}

// Ce que le serveur fait d'une entrée ouverte, puis la suivante. Une simulation ne décide rien.
export function useEnvoi() {
  const { s, agir, decider } = useDecision();
  return (faire: () => Promise<object>, texte: string) =>
    decider(
      () =>
        agir({
          faire: async () => {
            const r = (await faire()) as Partial<SimulationTache>;
            return r.simulation
              ? { texte: '', refus: r.message ?? 'Simulation : rien n’a été fait.' }
              : { texte: `${enTete(nommee(s))} : ${texte}` };
          },
        }),
      true,
    );
}

// Le même pied pour toutes les natures : la demande à Claude, puis la décision, toujours au même
// endroit. `texte` : celui que Claude peut réécrire sur place.
export function Pied({
  alerte,
  texte,
  children,
}: {
  alerte?: string | null;
  texte?: TexteOuvert;
  children: ReactNode;
}) {
  const d = useDecision();
  const { slug, suivante, s, assistant } = d;
  // Sur téléphone, la demande est repliée tant qu'il n'y a rien à y lire.
  const [ouverte, setOuverte] = useState(false);
  const champ = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ouverte) champ.current?.focus();
  }, [ouverte]);
  const e = assistant.dernier(s.id);
  const aLire = assistant.enCours(s.id) === 'ici' || Boolean(e?.reponse ?? e?.erreur);
  // Une proposition se valide sur sa page : Claude n'y change rien.
  const demande = s.type !== 'a_valider';
  return (
    <footer className={`inbox-pied${ouverte || aLire ? ' deplie' : ''}`}>
      {demande && <DemandeEntree d={d} texte={texte} champ={champ} />}
      <div role="group" aria-label="Décider" onClickCapture={sansDouble}>
        {alerte && (
          <p role="alert" className="inbox-alerte">
            <Icon name="alerte" />
            {alerte}
          </p>
        )}
        {children}
        {demande && (
          <button
            type="button"
            className="mails-bouton inbox-claude-b"
            aria-label="Demander à Claude"
            aria-expanded={ouverte || aLire}
            onClick={() => setOuverte(!ouverte)}
          >
            <Claude />
          </button>
        )}
        <span className="mails-pousse" />
        {suivante && <span className="inbox-ensuite">Ensuite : {qui(suivante, slug)[0]}</span>}
      </div>
    </footer>
  );
}

export const Principal = ({
  icone,
  disabled = false,
  onClick,
  children,
}: {
  icone?: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) => {
  const { occupe } = useDecision();
  return (
    <button
      type="button"
      className="btn primary"
      disabled={disabled || occupe}
      aria-busy={occupe}
      onClick={onClick}
    >
      {icone && <Icon name={icone} />}
      {children}
    </button>
  );
};

export function DejaFait({ principal = false }: { principal?: boolean }) {
  const { s, gestes, decider, occupe } = useDecision();
  return (
    <button
      type="button"
      className={`btn${principal ? ' primary' : ''}`}
      disabled={occupe}
      onClick={() => decider(() => gestes.fait([s.id]))}
    >
      C’est déjà fait
    </button>
  );
}

// Un lien n'est suivi que vers une page web.
export const lienWeb = (lien: string | null) => (lien && /^https?:\/\//i.test(lien) ? lien : null);
export const Dehors = ({
  href,
  principal = false,
  children,
}: {
  href: string;
  principal?: boolean;
  children: ReactNode;
}) => (
  <a
    className={`btn${principal ? ' primary' : ''}`}
    href={href}
    target="_blank"
    rel="noopener noreferrer"
  >
    {children}
    <Icon name="external" />
    <span className="sr-only">(nouvel onglet)</span>
  </a>
);
