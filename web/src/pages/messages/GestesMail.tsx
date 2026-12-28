import type { GesteMail, LibelleMail, LigneMail } from '../../messages.js';
import { Bouton } from './Boutons.js';
import { ChoixLibelles } from './ChoixLibelles.js';
import { actions, gesteDe, type Action } from './gestesMails.js';
import { MenuAttente } from './inbox/MenusInbox.js';
import { Choix, Menu } from './Menu.js';
import type { Raccourci } from './Raccourcis.js';

type Simple = Exclude<Action, 'attente' | 'libeller'>;
const BOUTONS: Record<Simple, { icone: string; nom: string; touche?: string }> = {
  archiver: { icone: 'archive', nom: 'Archiver', touche: 'E' },
  boite: { icone: 'inbox', nom: 'Remettre dans la boîte de réception' },
  corbeille: { icone: 'trash', nom: 'Mettre à la corbeille', touche: '#' },
  restaurer: { icone: 'undo', nom: 'Sortir de la corbeille' },
  spam: { icone: 'indesirable', nom: 'Signaler comme indésirable', touche: '!' },
  pas_spam: { icone: 'inbox', nom: 'Ce n’est pas un indésirable' },
  lu: { icone: 'mailOuvert', nom: 'Marquer comme lu', touche: 'Maj+I' },
  non_lu: { icone: 'mail', nom: 'Marquer comme non lu', touche: 'Maj+U' },
};
const PAR_TOUCHE: Record<string, Simple> = {
  e: 'archiver',
  '#': 'corbeille',
  '!': 'spam',
  I: 'lu',
  U: 'non_lu',
};

export function raccourcis(possible: boolean): Raccourci[] {
  const classer: Raccourci[] = [
    ['E', 'Archiver'],
    ['#', 'Mettre à la corbeille'],
    ['!', 'Signaler comme indésirable'],
    ['Maj+I', 'Marquer comme lu'],
    ['Maj+U', 'Marquer comme non lu'],
    ['L', 'Libellés'],
    ['S', 'Suivre'],
  ];
  return [
    ['J  K', 'Descendre, monter'],
    ['O', 'Ouvrir'],
    ['U', 'Revenir à la liste'],
    ['X', 'Sélectionner'],
    ...(possible ? classer : []),
    ['B', 'Mettre en attente'],
    ['C', 'Nouveau mail'],
    ['R', 'Répondre'],
    ['A', 'Répondre à tous'],
    ['F', 'Transférer'],
    ['Z', 'Annuler la dernière action'],
    ['/', 'Chercher'],
  ];
}

// Ce que la touche demande pour ces conversations, ou null si cela n'a pas de sens ici.
export function gesteDeLaTouche(
  touche: string,
  lignes: LigneMail[],
  possible: boolean,
): GesteMail | null {
  if (!possible || lignes.length === 0) return null;
  if (touche === 's') return { geste: lignes.every((l) => l.suivi) ? 'ne_plus_suivre' : 'suivre' };
  const action = Object.hasOwn(PAR_TOUCHE, touche) ? PAR_TOUCHE[touche]! : null;
  if (!action) return null;
  const permises = actions(lignes, possible, new Date());
  // Le bouton dit « lu » ou « non lu » selon le choix ; les touches font l'un ou l'autre.
  const lecture = action === 'lu' || action === 'non_lu';
  const permise = lecture
    ? permises.includes('lu') || permises.includes('non_lu')
    : permises.includes(action);
  return permise ? { geste: action } : null;
}

type Props = {
  lignes: LigneMail[];
  libelles: LibelleMail[];
  // La boîte se classe d'ici.
  possible: boolean;
  creer: (nom: string, fond: string | null) => Promise<string>;
  faire: (geste: GesteMail) => void;
};

// Les mêmes boutons partout, dans le même ordre : au survol, sur un choix, dans la conversation.
export function GestesMail({
  lignes,
  libelles,
  possible,
  creer,
  faire,
  droite,
}: Props & { droite?: boolean }) {
  return actions(lignes, possible, new Date()).map((a) => {
    if (a === 'spam') return null;
    if (a === 'attente')
      return (
        <MenuAttente
          key={a}
          droite={droite}
          touche="B"
          onChoix={(retour) => faire({ geste: 'attente', jusqua: retour.toISOString() })}
        />
      );
    if (a === 'libeller')
      return (
        <Menu key={a} nom="Libellés" icone="etiquette" touche="L" droite={droite} large>
          {(fermer) => (
            <ChoixLibelles
              lignes={lignes}
              libelles={libelles}
              creer={creer}
              onChoix={(ajouter, retirer) => {
                fermer();
                if (ajouter.length + retirer.length > 0)
                  faire({ geste: 'libeller', ajouter, retirer });
              }}
            />
          )}
        </Menu>
      );
    return <Bouton key={a} {...BOUTONS[a]} onClick={() => faire(gesteDe(a, possible))} />;
  });
}

// Ce qui sert moins souvent.
export function AutresGestes({
  lignes,
  possible,
  faire,
  onAide,
  onTout,
  filtrer,
}: Omit<Props, 'libelles' | 'creer'> & {
  onAide: () => void;
  onTout?: () => void;
  // La personne dont les prochains mails se classeraient tout seuls.
  filtrer?: { nom: string; onClick: () => void } | undefined;
}) {
  const spam = actions(lignes, possible, new Date()).includes('spam');
  return (
    <Menu nom="Autres actions" icone="points" droite>
      {(fermer) => {
        const puis = (f: () => void) => () => {
          fermer();
          f();
        };
        return (
          <>
            {spam && (
              <Choix icone="indesirable" onClick={puis(() => faire({ geste: 'spam' }))}>
                {BOUTONS.spam.nom}
              </Choix>
            )}
            {filtrer && (
              <Choix icone="entonnoir" onClick={puis(filtrer.onClick)}>
                Filtrer les mails de {filtrer.nom}
              </Choix>
            )}
            {onTout && (
              <Choix icone="check" onClick={puis(onTout)}>
                Tout sélectionner
              </Choix>
            )}
            <Choix icone="info" onClick={puis(onAide)}>
              Raccourcis du clavier
            </Choix>
          </>
        );
      }}
    </Menu>
  );
}
