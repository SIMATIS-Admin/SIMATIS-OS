import { useEffect, useRef, type KeyboardEvent } from 'react';
import { Icon } from '../../icons.js';
import { useLibelles } from '../../shell/essentiel.js';
import { Inbox } from '../Inbox.js';
import { adresseOnglet, retenirOnglet, type OngletMessages } from './onglets.js';
import './messages.css';

type Props = {
  slug: string;
  onglet: OngletMessages;
  // Entrées de l'Inbox qui attendent une décision.
  aDecider: number;
  // Espace où se lisent les mails (Mon activité) : un mandat n'a pas de boîte à lui.
  espaceMails?: string;
  inbox: Omit<Parameters<typeof Inbox>[0], 'slug'>;
};

// Deux onglets de classeur sur la même feuille. L'adresse dit lequel est ouvert, pour que Retour et
// les liens fonctionnent.
export function Messages({ slug, onglet, aDecider, espaceMails, inbox }: Props) {
  const { boite } = useLibelles();
  const boutons = useRef<Partial<Record<OngletMessages, HTMLButtonElement | null>>>({});
  useEffect(() => retenirOnglet(onglet), [onglet]);

  const onglets: { id: OngletMessages; nom: string; icone: string; nombre: number }[] = [
    { id: 'mails', nom: 'Mails', icone: 'mail', nombre: 0 },
    { id: 'inbox', nom: boite, icone: 'inbox', nombre: aDecider },
  ];
  const ouvrir = (id: OngletMessages) => {
    location.hash = adresseOnglet(slug, id);
  };
  const clavier = (ev: KeyboardEvent, id: OngletMessages) => {
    const cibles: Record<string, OngletMessages> = {
      ArrowLeft: id === 'mails' ? 'inbox' : 'mails',
      ArrowRight: id === 'mails' ? 'inbox' : 'mails',
      Home: 'mails',
      End: 'inbox',
    };
    const cible = cibles[ev.key];
    if (!cible) return;
    ev.preventDefault();
    ouvrir(cible);
    boutons.current[cible]?.focus();
  };

  return (
    <div className="messages">
      <div className="messages-onglets" role="tablist" aria-label="Messages">
        {onglets.map((o) => (
          <button
            key={o.id}
            ref={(b) => {
              boutons.current[o.id] = b;
            }}
            type="button"
            role="tab"
            id={`messages-onglet-${o.id}`}
            aria-selected={o.id === onglet}
            aria-controls="messages-feuille"
            tabIndex={o.id === onglet ? 0 : -1}
            onClick={() => ouvrir(o.id)}
            onKeyDown={(ev) => clavier(ev, o.id)}
          >
            <Icon name={o.icone} />
            {o.nom}
            {o.nombre > 0 && (
              <span className="messages-nombre">
                {o.nombre}
                <span className="sr-only"> à décider</span>
              </span>
            )}
          </button>
        ))}
      </div>
      <div
        className="messages-feuille"
        id="messages-feuille"
        role="tabpanel"
        aria-labelledby={`messages-onglet-${onglet}`}
      >
        {onglet === 'inbox' ? (
          <Inbox slug={slug} {...inbox} />
        ) : slug === espaceMails ? (
          <div className="messages-vide">
            <h2>Votre boîte n’est pas encore dans l’OS</h2>
            <p>Vos mails s’afficheront ici dès que la copie de votre boîte sera en service.</p>
          </div>
        ) : (
          <div className="messages-vide">
            <h2>Vos mails sont dans Mon activité</h2>
            <p>Un mandat n’a pas de boîte à lui : tous vos mails se lisent au même endroit.</p>
            {espaceMails && (
              <a className="btn" href={adresseOnglet(espaceMails, 'mails')}>
                Ouvrir vos mails
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
