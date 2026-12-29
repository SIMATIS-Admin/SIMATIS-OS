import { useEffect, useState } from 'react';
import { fetchCompteurInbox, fetchCompteurRdv } from '../api.js';
import { Icon } from '../icons.js';
import { Enregistrements } from '../visio/Enregistrements.js';
import { AideRelance } from './AideRelance.js';
import { ActiviteRecente, Brief } from './Brief.js';
import { Anciennes } from './cockpit/Anciennes.js';
import { Aujourdhui } from './cockpit/Aujourdhui.js';
import { Enchainer } from './cockpit/Enchainer.js';
import { Onglets, type Onglet } from './cockpit/Onglets.js';
import { Semaine } from './cockpit/Semaine.js';
import { EtatCommercial } from './EtatCommercial.js';
import { PanneauProspection } from './Prospection.js';
import { adresseOnglet } from './messages/onglets.js';
import { useLibelles } from '../shell/essentiel.js';

type Props = {
  slug: string;
  // Instance de type `propre` (Mon activité) : l'écran « Aujourd'hui ». Le cockpit d'un mandat reste
  // sans programme : la journée se pilote depuis Mon activité.
  propre?: boolean;
  // Lot de relances à dérouler (Mon activité).
  enchainer?: string | undefined;
  // La page qui trie les tâches anciennes (Mon activité).
  trier?: boolean;
  // La semaine (Mon activité) : un lundi, ou « prochaine ».
  semaine?: string | undefined;
};

const dateDuJour = () =>
  new Date().toLocaleDateString('fr-FR', {
    timeZone: 'Europe/Paris',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

// Le poste de pilotage. Mon activité : ce qu'il y a à faire maintenant. Un mandat : son brief, son
// état commercial et des onglets, avec le nombre d'entrées de son Inbox.
export function Cockpit({ slug, propre = false, enchainer, trier = false, semaine }: Props) {
  const { essentiel, boite, dansBoite } = useLibelles();
  const [aTraiter, setATraiter] = useState<number | null>(null);
  // Blocs de l'agenda que l'OS n'a pas su classer (Mon activité : le cockpit d'un mandat a sa tuile).
  const [aConfirmer, setAConfirmer] = useState(0);

  useEffect(() => {
    let actif = true;
    // Mon activité lit son Inbox avec le jour.
    if (propre)
      fetchCompteurRdv(slug).then(
        (n) => actif && setAConfirmer(Number.isInteger(n) ? n : 0),
        () => actif && setAConfirmer(0),
      );
    else
      fetchCompteurInbox(slug).then(
        (n) => actif && setATraiter(n),
        () => actif && setATraiter(null),
      );
    return () => {
      actif = false;
    };
  }, [slug, propre]);

  if (enchainer)
    return <Enchainer key={enchainer} slug={slug} lot={enchainer} dansBoite={dansBoite} />;

  if (trier) return <Anciennes slug={slug} />;

  if (semaine)
    return (
      <Semaine
        key={semaine}
        slug={slug}
        {...(/^\d{4}-\d{2}-\d{2}$/.test(semaine) ? { lundi: semaine } : {})}
      />
    );

  const ouvrirInbox = () => {
    location.hash = adresseOnglet(slug, 'inbox');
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
      onClick={ouvrirInbox}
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
          dansBoite={dansBoite}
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
    </div>
  );
}
