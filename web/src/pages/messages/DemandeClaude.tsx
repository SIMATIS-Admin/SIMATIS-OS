import { useState } from 'react';
import {
  demanderClaude,
  fermerClaude,
  fetchClaude,
  revenirAvantClaude,
  type ClaudeMail,
} from '../../messages.js';
import { Icon } from '../../icons.js';
import { Consigne } from './inbox/Consigne.js';
import { Mot } from './inbox/ReponseClaude.js';
import { dire, useArret, useSuivi } from './inbox/useAssistant.js';

// La même ligne que dans l'Inbox, sous la conversation. Claude rédige, il n'envoie rien.
export function DemandeClaude({
  slug,
  id,
  claude,
  ecrit,
  longue,
  garder,
  onChange,
  relire,
}: {
  slug: string;
  id: string;
  claude: ClaudeMail | null;
  // Une réponse a déjà du texte.
  ecrit: boolean;
  longue: boolean;
  // Vrai quand le serveur a le dernier texte écrit.
  garder: () => Promise<boolean>;
  onChange: (claude: ClaudeMail | null) => void;
  // `remplacee` : le texte de la réponse vient de changer sur le serveur.
  relire: (remplacee: boolean) => void;
}) {
  const [refus, setRefus] = useState('');
  const arret = useArret(slug);
  const enCours = claude?.enCours ?? false;
  useSuivi(
    enCours,
    () =>
      void fetchClaude(slug, id).then(
        (x) => !x.claude?.enCours && relire(false),
        () => undefined,
      ),
  );

  const fermer = () => {
    onChange(null);
    fermerClaude(slug, id).catch(() => undefined);
  };
  const renoncer = async () => {
    setRefus('');
    try {
      const { claude: arrivee } = await fermerClaude(slug, id, true);
      if (arrivee) relire(false);
      else onChange(null);
    } catch (e) {
      setRefus(dire(e));
    }
  };
  const revenir = async () => {
    setRefus('');
    try {
      if (!(await garder())) return setRefus(PAS_GARDE);
      onChange((await revenirAvantClaude(slug, id)).claude);
      relire(true);
    } catch (e) {
      setRefus(dire(e));
    }
  };
  const mot = claude?.mot ?? (claude?.avant ? 'Claude a repris votre texte.' : null);
  const alerte = refus || (enCours ? null : claude?.erreur);
  return (
    <div className="inbox-demande">
      {mot && !enCours && (
        <Mot texte={mot} onFermer={fermer}>
          {claude?.avant && (
            <button type="button" className="mails-lien" onClick={() => void revenir()}>
              Revenir au texte d’avant
            </button>
          )}
        </Mot>
      )}
      {alerte && (
        <p role="alert" className="inbox-alerte">
          <Icon name="alerte" />
          {alerte}
        </p>
      )}
      <Consigne
        slug={slug}
        assistant={{
          arret,
          enCours: () => (enCours ? 'ici' : null),
          demander: async (consigne) => {
            setRefus('');
            try {
              if (!(await garder())) return PAS_GARDE;
              onChange((await demanderClaude(slug, id, consigne)).claude);
              return null;
            } catch (e) {
              return dire(e);
            }
          },
          renoncer: () => void renoncer(),
        }}
        portee={{ entree: id }}
        aide="Demander à Claude"
        attente="Claude relit la conversation"
        idees={[
          ...(ecrit ? ['Plus court', 'Plus direct'] : ['Rédige une réponse']),
          ...(longue ? ['Résume cet échange'] : []),
        ]}
        garde={claude?.erreur ? claude.consigne : undefined}
      />
    </div>
  );
}
const PAS_GARDE = 'Votre texte n’est pas encore gardé. Réessayez dans un instant.';
