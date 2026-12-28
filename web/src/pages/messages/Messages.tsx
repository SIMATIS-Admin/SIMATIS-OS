import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Icon } from '../../icons.js';
import { useLibelles } from '../../shell/essentiel.js';
import type { VueMails } from '../../messages.js';
import {
  CouleurClient,
  couleurDuClient,
  libelleDuClient,
  nomDuClient,
  useClients,
  vuesDuLibelle,
  type Mandat,
} from './clients.js';
import { estCopiee } from './copie.js';
import { Fraicheur } from './Fraicheur.js';
import { Entrees } from './inbox/Entrees.js';
import type { VueInbox } from './inbox/regles.js';
import { Sources } from './inbox/Sources.js';
import { Mails } from './Mails.js';
import {
  adresseInbox,
  adresseMails,
  adresseOnglet,
  retenirOnglet,
  type OngletMessages,
} from './onglets.js';
import { Pont } from './Pont.js';
import { nombre, pluriel } from './textes.js';
import { useBoite } from './useBoite.js';
import './messages.css';

type Props = {
  slug: string;
  onglet: OngletMessages;
  // Entrées de l'Inbox qui attendent une décision.
  aDecider: number;
  // Espace où se lisent les mails (Mon activité) : un mandat n'a pas de boîte à lui.
  espaceMails?: string;
  // Les mandats en cours : chacun est aussi un client de Mon activité.
  mandats?: Mandat[];
  // Dossier ou libellé, recherche et conversation que dit l'adresse.
  mails: { vue: VueMails; q: string; conversation?: string };
  inbox: Pick<Parameters<typeof Entrees>[0], 'vue' | 'entree' | 'onChange'>;
};

// Deux onglets de classeur sur la même feuille. L'adresse dit lequel est ouvert, pour que Retour et
// les liens fonctionnent.
export function Messages({
  slug,
  onglet,
  aDecider,
  espaceMails,
  mandats = [],
  mails,
  inbox,
}: Props) {
  const libelles = useLibelles();
  const boite = useBoite(slug, slug === espaceMails);
  const nonLus = boite.colonne?.nonLus ?? 0;
  const boutons = useRef<Partial<Record<OngletMessages, HTMLButtonElement | null>>>({});
  useEffect(() => retenirOnglet(onglet), [onglet]);

  /* ---------- Le même client dans les deux onglets ---------- */
  // Un mail ou une entrée ouverte garde la liste d'où elle vient, et donc son client.
  const [vues, setVues] = useState<{ mails: VueMails; inbox: VueInbox }>({
    mails: mails.vue,
    inbox: inbox.vue,
  });
  const vueMails = mails.conversation ? vues.mails : mails.q ? 'boite' : mails.vue;
  const vueInbox = inbox.entree ? vues.inbox : inbox.vue;
  if (onglet === 'mails' ? vues.mails !== vueMails : vues.inbox !== vueInbox)
    setVues({ ...vues, [onglet]: onglet === 'mails' ? vueMails : vueInbox });
  const tous = boite.colonne?.libelles ?? [];
  const libelle =
    onglet === 'mails'
      ? tous.find((l) => `l:${l.id}` === vueMails)
      : libelleDuClient(vueInbox, tous, mandats);
  const siennes = libelle ? vuesDuLibelle(libelle, mandats) : [];
  const connus = useClients(slug, onglet === 'mails' && siennes.length > 0, boite.tour);
  // Un client à la fois mandat et entreprise a deux vues : celle où il reste le plus à décider.
  const client = connus.find((c) => siennes.includes(c.cle));
  const enFace: Record<OngletMessages, string | null> = {
    inbox: siennes[0] ? adresseInbox(slug, client?.cle ?? siennes[0]) : null,
    mails: libelle ? adresseMails(slug, { vue: `l:${libelle.id}` }) : null,
  };

  const [releve, setReleve] = useState(0);
  const relever = useCallback(() => setReleve((n) => n + 1), []);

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
    location.hash = (id !== onglet && enFace[id]) || adresseOnglet(slug, id);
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
        {onglet === 'inbox' && (
          <Sources key={slug} slug={slug} propre={slug === espaceMails} onReleve={relever} />
        )}
      </div>
      <div
        className="messages-feuille"
        id="messages-feuille"
        role="tabpanel"
        aria-labelledby={`messages-onglet-${onglet}`}
      >
        {onglet === 'inbox' ? (
          <CouleurClient value={couleurDuClient(tous, mandats)}>
            <Entrees
              slug={slug}
              {...inbox}
              releve={releve}
              nomClient={libelle && nomDuClient(libelle)}
              pont={
                libelle && libelle.conversations > 0 && enFace.mails ? (
                  <Pont href={enFace.mails} icone="mail">
                    {pluriel(libelle.conversations, 'conversation', 'conversations')} avec{' '}
                    {nomDuClient(libelle)} dans vos mails
                  </Pont>
                ) : null
              }
            />
          </CouleurClient>
        ) : slug === espaceMails ? (
          <Mails
            slug={slug}
            boite={boite}
            {...mails}
            pont={
              client && client.n > 0 && enFace.inbox ? (
                <Pont href={enFace.inbox} icone="inbox">
                  {pluriel(client.n, 'décision', 'décisions')} à prendre pour {client.nom}{' '}
                  {libelles.dansBoite}
                </Pont>
              ) : null
            }
          />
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
