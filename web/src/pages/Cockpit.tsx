import { useEffect, useState } from 'react';
import { fetchCockpitClient, fetchCompteurRdv, fetchJourCockpit } from '../api.js';
import { Enregistrements } from '../visio/Enregistrements.js';
import { AideRelance } from './AideRelance.js';
import { ActiviteRecente } from './Brief.js';
import { Anciennes } from './cockpit/Anciennes.js';
import { Aujourdhui, type Rubrique } from './cockpit/Aujourdhui.js';
import { Client } from './cockpit/Client.js';
import { Enchainer } from './cockpit/Enchainer.js';
import { Semaine } from './cockpit/Semaine.js';
import { EtatCommercial } from './EtatCommercial.js';
import { PanneauProspection } from './Prospection.js';
import { useLibelles } from '../shell/essentiel.js';

const lireClient = (slug: string) => fetchCockpitClient(slug);

type Props = {
  slug: string;
  // Le nom de l'espace, dit dans le Cockpit d'un client.
  nom?: string;
  // Instance de type `propre` (Mon activité) : l'écran « Aujourd'hui ». Les autres sont des clients.
  propre?: boolean;
  // Lot de relances à dérouler.
  enchainer?: string | undefined;
  // La page qui trie les tâches anciennes (Mon activité).
  trier?: boolean;
  // La semaine (Mon activité) : un lundi, ou « prochaine ».
  semaine?: string | undefined;
};

// Le poste de pilotage : ce qu'il y a à faire maintenant, dans Mon activité ou chez un client.
export function Cockpit({
  slug,
  nom = '',
  propre = false,
  enchainer,
  trier = false,
  semaine,
}: Props) {
  const { dansBoite } = useLibelles();
  // Blocs de l'agenda que l'OS n'a pas su classer.
  const [aConfirmer, setAConfirmer] = useState(0);

  useEffect(() => {
    let actif = true;
    fetchCompteurRdv(slug).then(
      (n) => actif && setAConfirmer(Number.isInteger(n) ? n : 0),
      () => actif && setAConfirmer(0),
    );
    return () => {
      actif = false;
    };
  }, [slug]);

  if (enchainer)
    return (
      <Enchainer
        key={enchainer}
        slug={slug}
        lot={enchainer}
        dansBoite={dansBoite}
        lire={propre ? fetchJourCockpit : lireClient}
      />
    );

  if (trier) return <Anciennes slug={slug} />;

  if (semaine)
    return (
      <Semaine
        key={semaine}
        slug={slug}
        {...(/^\d{4}-\d{2}-\d{2}$/.test(semaine) ? { lundi: semaine } : {})}
      />
    );

  const commercial: Rubrique = {
    id: 'commercial',
    titre: 'État commercial',
    contenu: <EtatCommercial slug={slug} />,
  };
  const autres: Rubrique[] = [
    { id: 'relances', titre: 'Relances', contenu: <AideRelance slug={slug} /> },
    { id: 'activite', titre: 'Activité récente', contenu: <ActiviteRecente slug={slug} /> },
    {
      id: 'prospection',
      titre: 'Prospection du jour',
      contenu: <PanneauProspection slug={slug} />,
    },
    { id: 'enregistrements', titre: 'Enregistrements', contenu: <Enregistrements slug={slug} /> },
  ];
  const props = { slug, dansBoite, aConfirmer, rubriques: [commercial, ...autres] };

  return (
    <div className="cockpit">
      {propre ? <Aujourdhui {...props} /> : <Client nom={nom} {...props} />}
    </div>
  );
}
