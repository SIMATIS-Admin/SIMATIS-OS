import { useCallback, useEffect, useState } from 'react';
import { fetchCompteurInbox, fetchCompteurRdv } from '../api.js';
import { Icon } from '../icons.js';
import { Enregistrements } from '../visio/Enregistrements.js';
import { AideRelance } from './AideRelance.js';
import { ActiviteRecente, Brief } from './Brief.js';
import { Aujourdhui } from './cockpit/Aujourdhui.js';
import { Onglets, type Onglet } from './cockpit/Onglets.js';
import { EtatCommercial } from './EtatCommercial.js';
import { Fenetre } from './Fenetre.js';
import { Inbox } from './Inbox.js';
import { PanneauProspection } from './Prospection.js';
import { useLibelles } from '../shell/essentiel.js';

type InboxProps = Parameters<typeof Inbox>[0];
type Props = InboxProps & {
  // Appelé à la fermeture de la fenêtre de l'Inbox : l'écran remet à zéro l'ajout.
  onFerme?: () => void;
  // Instance de type `propre` (Mon activité) : l'écran « Aujourd'hui ». Le cockpit d'un mandat reste
  // sans programme : la journée se pilote depuis Mon activité.
  propre?: boolean;
};

const dateDuJour = () =>
  new Date().toLocaleDateString('fr-FR', {
    timeZone: 'Europe/Paris',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

// Le poste de pilotage. Mon activité : ce qu'il y a à faire maintenant. Un mandat : son brief, son
// état commercial et des onglets. L'Inbox se résume à un nombre et s'ouvre dans une fenêtre.
export function Cockpit({ onFerme, propre = false, ...props }: Props) {
  const { slug, onChange, ajoutOuvert } = props;
  const [ouvert, setOuvert] = useState(false);
  const { essentiel, boite } = useLibelles();
  // Compte les passages par l'Inbox : ce qui y est traité change aussi les cartes du jour.
  const [version, setVersion] = useState(0);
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
    setVersion((v) => v + 1);
  };

  const etatInbox =
    aTraiter === null
      ? 'chargement'
      : aTraiter === 0
        ? essentiel
          ? 'rien en attente'
          : 'rien à traiter'
        : `${aTraiter} ${essentiel ? 'en attente' : 'à traiter'}`;
  const signaux = (
    <button
      type="button"
      className={`cockpit-signal${aTraiter ? ' attention' : ''}`}
      onClick={() => setOuvert(true)}
    >
      <Icon name={aTraiter === 0 ? 'check' : 'inbox'} />
      {/* Zone « status » atomique : le lecteur d'écran annonce « Inbox, 3 à traiter » d'un bloc, sans déplacer le focus. */}
      <span role="status" aria-atomic="true">
        <strong>{boite}</strong> <span>{etatInbox}</span>
      </span>
    </button>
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
        <Aujourdhui
          slug={slug}
          inbox={{ nom: boite, etat: etatInbox }}
          onInbox={() => setOuvert(true)}
          onSujet={compter}
          version={version}
          aConfirmer={aConfirmer}
          rubriques={[
            ...onglets,
            {
              id: 'commercial',
              titre: 'État commercial',
              contenu: <EtatCommercial slug={slug} />,
            },
          ]}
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
