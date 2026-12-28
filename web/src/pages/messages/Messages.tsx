import { useEffect, useRef, type KeyboardEvent } from 'react';
import { Icon } from '../../icons.js';
import { useLibelles } from '../../shell/essentiel.js';
import type { VueMails } from '../../messages.js';
import { estCopiee } from './copie.js';
import { Fraicheur } from './Fraicheur.js';
import { Entrees } from './inbox/Entrees.js';
import { Mails } from './Mails.js';
import { adresseOnglet, retenirOnglet, type OngletMessages } from './onglets.js';
import { nombre } from './textes.js';
import { useBoite } from './useBoite.js';
import './messages.css';

type Props = {
  slug: string;
  onglet: OngletMessages;
  // Entrées de l'Inbox qui attendent une décision.
  aDecider: number;
  // Espace où se lisent les mails (Mon activité) : un mandat n'a pas de boîte à lui.
  espaceMails?: string;
  // Dossier ou libellé, recherche et conversation que dit l'adresse.
  mails: { vue: VueMails; q: string; conversation?: string };
  inbox: Omit<Parameters<typeof Entrees>[0], 'slug'>;
};

// Deux onglets de classeur sur la même feuille. L'adresse dit lequel est ouvert, pour que Retour et
// les liens fonctionnent.
export function Messages({ slug, onglet, aDecider, espaceMails, mails, inbox }: Props) {
  const libelles = useLibelles();
  const boite = useBoite(slug, slug === espaceMails);
  const nonLus = boite.colonne?.nonLus ?? 0;
  const boutons = useRef<Partial<Record<OngletMessages, HTMLButtonElement | null>>>({});
  useEffect(() => retenirOnglet(onglet), [onglet]);

  const copiee =
    onglet === 'mails' && slug === espaceMails && estCopiee(boite.etat) ? boite.etat : null;

  const onglets: { id: OngletMessages; nom: string; icone: string; nombre: number; dit: string }[] =
    [
      {
        id: 'mails',
        nom: 'Mails',
        icone: 'mail',
        nombre: nonLus,
        dit: nonLus > 1 ? 'non lus' : 'non lu',
      },
      { id: 'inbox', nom: libelles.boite, icone: 'inbox', nombre: aDecider, dit: 'à décider' },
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
    // Mails et entrées remplissent l'écran et défilent chez eux.
    <div className={`messages${onglet === 'inbox' || copiee ? ' pleine' : ''}`}>
      <div className="messages-tete">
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
                <>
                  {' '}
                  <span className={`messages-nombre${o.id === 'mails' ? ' calme' : ''}`}>
                    {nombre(o.nombre)} <span className="sr-only">{o.dit}</span>
                  </span>
                </>
              )}
            </button>
          ))}
        </div>
        {copiee && <Fraicheur etat={copiee} boite={boite} />}
      </div>
      <div
        className="messages-feuille"
        id="messages-feuille"
        role="tabpanel"
        aria-labelledby={`messages-onglet-${onglet}`}
      >
        {onglet === 'inbox' ? (
          <Entrees slug={slug} {...inbox} />
        ) : slug === espaceMails ? (
          <Mails slug={slug} boite={boite} {...mails} />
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
