import { useCallback, useEffect, useState } from 'react';
import { fetchCompteurInbox } from '../api.js';
import { Icon } from '../icons.js';
import { Enregistrements } from '../visio/Enregistrements.js';
import { AideRelance } from './AideRelance.js';
import { Brief } from './Brief.js';
import { Journee } from './cockpit/Journee.js';
import { PlanifierSemaine } from './cockpit/Semaine.js';
import { EtatCommercial } from './EtatCommercial.js';
import { Fenetre } from './Fenetre.js';
import { Inbox } from './Inbox.js';
import { useLibelles } from '../shell/essentiel.js';

type InboxProps = Parameters<typeof Inbox>[0];
type Props = InboxProps & {
  // Appelé à la fermeture de la fenêtre de l'Inbox : l'écran remet à zéro l'ajout.
  onFerme?: () => void;
  // Instance de type `propre` (Mon activité) : le programme du jour s'affiche en tête. Le cockpit
  // d'un mandat reste sans programme : la journée se pilote depuis Mon activité.
  propre?: boolean;
};

// Le poste de pilotage : une synthèse (le brief du jour), avec l'Inbox repliée en un bandeau.
// L'Inbox complète s'ouvre dans une fenêtre quand on veut agir dessus.
export function Cockpit({ onFerme, propre = false, ...props }: Props) {
  const { slug, onChange, ajoutOuvert } = props;
  const [ouvert, setOuvert] = useState(false);
  const { essentiel, boite } = useLibelles();
  const [aTraiter, setATraiter] = useState<number | null>(null);

  const compter = useCallback(() => {
    fetchCompteurInbox(slug).then(setATraiter, () => setATraiter(null));
  }, [slug]);
  useEffect(compter, [compter]);
  // Le « + » de l'en-tête agit sur l'Inbox : on l'ouvre pour lui.
  useEffect(() => {
    if (ajoutOuvert) setOuvert(true);
  }, [ajoutOuvert]);

  const fermer = () => {
    setOuvert(false);
    onFerme?.();
    compter();
  };

  const raccourcis = (
    <div className={`cockpit-raccourcis${propre ? ' en-rail' : ''}`}>
      <section className={`cockpit-bandeau ${aTraiter === 0 ? 'vide' : ''}`} aria-label={boite}>
        <span className="cockpit-bandeau-icone">
          <Icon name={aTraiter === 0 ? 'check' : 'inbox'} />
        </span>
        {/* Zone « status » atomique : le lecteur d'écran annonce « Inbox, 3 à traiter » d'un bloc, sans déplacer le focus. */}
        <span className="cockpit-bandeau-texte" role="status" aria-atomic="true">
          <strong>{boite}</strong>
          <span>
            {aTraiter === null
              ? 'Chargement en cours'
              : aTraiter === 0
                ? essentiel
                  ? 'Rien en attente'
                  : 'Rien à traiter'
                : `${aTraiter} ${essentiel ? 'en attente' : 'à traiter'}`}
          </span>
        </span>
        <button className="btn sm" onClick={() => setOuvert(true)}>
          Ouvrir
        </button>
      </section>
      {propre && <PlanifierSemaine slug={slug} />}
      <Enregistrements slug={slug} />
    </div>
  );

  return (
    <div className="cockpit">
      {propre ? (
        // La date, le mandat du jour et les raccourcis (Inbox, enregistrements) vivent avec la
        // journée : l'essentiel tient dans le premier écran.
        <Journee slug={slug} rail={raccourcis} />
      ) : (
        <>
          <header className="cockpit-intro">
            <h2 className="cockpit-date">
              {new Date().toLocaleDateString('fr-FR', {
                timeZone: 'Europe/Paris',
                weekday: 'long',
                day: 'numeric',
                month: 'long',
              })}
            </h2>
            <p>Votre activité, vos priorités et vos actions du jour.</p>
          </header>
          {raccourcis}
        </>
      )}
      <section className="cockpit-brief" aria-label="Brief du jour">
        <Brief slug={slug}>
          <EtatCommercial slug={slug} />
          <AideRelance slug={slug} />
        </Brief>
      </section>
      {ouvert && (
        <Fenetre titre={boite} large onFermer={fermer}>
          <Inbox
            {...props}
            onChange={() => {
              compter();
              onChange?.();
            }}
          />
        </Fenetre>
      )}
    </div>
  );
}
