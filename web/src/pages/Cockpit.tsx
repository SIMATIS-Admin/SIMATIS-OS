import { useCallback, useEffect, useState } from 'react';
import { fetchCompteurInbox, fetchCompteurRdv } from '../api.js';
import { Icon } from '../icons.js';
import { Enregistrements } from '../visio/Enregistrements.js';
import { AideRelance } from './AideRelance.js';
import { ActiviteRecente, Brief } from './Brief.js';
import { Journee } from './cockpit/Journee.js';
import { Onglets, type Onglet } from './cockpit/Onglets.js';
import { PlanifierSemaine } from './cockpit/Semaine.js';
import { EtatCommercial } from './EtatCommercial.js';
import { Fenetre } from './Fenetre.js';
import { Inbox } from './Inbox.js';
import { PanneauProspection } from './Prospection.js';
import { useLibelles } from '../shell/essentiel.js';

type InboxProps = Parameters<typeof Inbox>[0];
type Props = InboxProps & {
  // Appelé à la fermeture de la fenêtre de l'Inbox : l'écran remet à zéro l'ajout.
  onFerme?: () => void;
  // Instance de type `propre` (Mon activité) : la carte « Maintenant » et la journée s'affichent en
  // tête. Le cockpit d'un mandat reste sans programme : la journée se pilote depuis Mon activité.
  propre?: boolean;
};

const dateDuJour = () =>
  new Date().toLocaleDateString('fr-FR', {
    timeZone: 'Europe/Paris',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

// Le poste de pilotage. En tête, ce qui demande d'agir ; à droite, le cap et l'état commercial ; en
// bas, des onglets pour le reste. Chaque information n'y figure qu'une fois. L'Inbox se résume en
// une pastille et s'ouvre dans une fenêtre quand on veut agir dessus.
export function Cockpit({ onFerme, propre = false, ...props }: Props) {
  const { slug, onChange, ajoutOuvert } = props;
  const [ouvert, setOuvert] = useState(false);
  const { essentiel, boite } = useLibelles();
  const [aTraiter, setATraiter] = useState<number | null>(null);
  // Blocs de l'agenda que l'OS n'a pas su classer (Mon activité : le cockpit d'un mandat a sa tuile).
  const [aConfirmer, setAConfirmer] = useState(0);

  const compter = useCallback(() => {
    fetchCompteurInbox(slug).then(setATraiter, () => setATraiter(null));
  }, [slug]);
  useEffect(compter, [compter]);
  useEffect(() => {
    if (!propre) return;
    let actif = true;
    fetchCompteurRdv(slug).then(
      (n) => actif && setAConfirmer(Number.isInteger(n) ? n : 0),
      () => actif && setAConfirmer(0),
    );
    return () => {
      actif = false;
    };
  }, [slug, propre]);
  // Le « + » de l'en-tête agit sur l'Inbox : on l'ouvre pour lui.
  useEffect(() => {
    if (ajoutOuvert) setOuvert(true);
  }, [ajoutOuvert]);

  const fermer = () => {
    setOuvert(false);
    onFerme?.();
    compter();
  };

  const signaux = (
    <>
      <button
        type="button"
        className={`cockpit-signal${aTraiter ? ' attention' : ''}`}
        onClick={() => setOuvert(true)}
      >
        <Icon name={aTraiter === 0 ? 'check' : 'inbox'} />
        {/* Zone « status » atomique : le lecteur d'écran annonce « Inbox, 3 à traiter » d'un bloc, sans déplacer le focus. */}
        <span role="status" aria-atomic="true">
          <strong>{boite}</strong>{' '}
          <span>
            {aTraiter === null
              ? 'chargement'
              : aTraiter === 0
                ? essentiel
                  ? 'rien en attente'
                  : 'rien à traiter'
                : `${aTraiter} ${essentiel ? 'en attente' : 'à traiter'}`}
          </span>
        </span>
      </button>
      {aConfirmer > 0 && (
        <a className="cockpit-signal attention" href={`#/${slug}/rendez-vous`}>
          <Icon name="cal" />
          {aConfirmer} rendez-vous à confirmer
        </a>
      )}
      {propre && <PlanifierSemaine slug={slug} />}
    </>
  );

  const onglets: Onglet[] = [
    { id: 'relances', titre: 'Relances', contenu: <AideRelance slug={slug} /> },
    { id: 'activite', titre: 'Activité récente', contenu: <ActiviteRecente slug={slug} /> },
    {
      id: 'prospection',
      titre: 'Prospection du jour',
      contenu: <PanneauProspection slug={slug} />,
    },
    { id: 'enregistrements', titre: 'Enregistrements', contenu: <Enregistrements slug={slug} /> },
  ];

  return (
    <div className="cockpit">
      {propre ? (
        <Journee
          slug={slug}
          signaux={signaux}
          colonne={<EtatCommercial slug={slug} />}
          onglets={onglets}
        />
      ) : (
        <section className="cockpit-jour" aria-label="Brief du jour">
          <header className="cockpit-jour-entete">
            <div className="cockpit-jour-titre">
              <h2 className="cockpit-date">{dateDuJour()}</h2>
            </div>
            <div className="cockpit-signaux">{signaux}</div>
          </header>
          <Brief slug={slug} />
          <EtatCommercial slug={slug} />
          <Onglets onglets={onglets} label="Suivi" />
        </section>
      )}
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
