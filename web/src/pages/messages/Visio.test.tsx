// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { banc, CLAIRE, cliquer, installer, laisser, ranger } from '../agenda/banc.js';
import { Visio, type Inviter } from './Visio.js';

const { adresse, nom } = CLAIRE;
const DEPART = {
  invites: [{ adresse, nom }],
  confirme: '2027-01-07T09:00:00.000Z',
  reponse: { messageId: 'm1', objet: 'Re: Étude du site' },
  fiche: null,
};
let adresses: string[] = [];
const ecrites = () => adresses.filter((a) => !a.startsWith('GET'));
const ailleurs = () => adresses.filter((a) => a.includes('/agenda/') && !a.includes('/i/acme/'));

// Les deux boîtes de l'écran ; `lu` : celle du mail ouvert.
function Ecran({ lu }: { lu: 'acme' | 'simatis' }) {
  const inviter = useRef<Inviter>(null);
  const [zone, setZone] = useState<HTMLElement | null>(null);
  return (
    <>
      <button type="button" onClick={() => inviter.current?.({ fil: lu })}>
        Visio
      </button>
      {['simatis', 'acme'].map((b) => (
        <Visio
          key={b}
          slug={b}
          marque={b === 'acme' ? { nom: 'Acme', couleur: '#7a4fbf' } : undefined}
          ici={lu}
          zone={zone}
          poignee={b === lu ? inviter : undefined}
          onFait={() => undefined}
          onEnCours={() => undefined}
        />
      ))}
      <div ref={setZone} className="mails-annonces" />
    </>
  );
}
const ouvrir = async () => {
  cliquer('Visio');
  await screen.findByRole('dialog');
  await laisser(5);
};
const fermee = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

beforeEach(() => {
  installer();
  banc.repondre = (a) => {
    if (a.chemin.startsWith('agenda/depart?')) return { corps: DEPART };
    return a.methode === 'POST' && a.chemin === 'agenda/evenements'
      ? { corps: { id: 'neuf', jeton: 'j1', prevenir: ['Claire Dumont'] } }
      : undefined;
  };
  // Le banc ne connaît qu'un espace : il répond pour les deux, et l'on note à qui l'on parlait.
  adresses = [];
  const appeler = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    adresses.push(`${init?.method ?? 'GET'} ${url}`);
    return appeler(url.replace('/api/i/acme/', '/api/i/simatis/'), init);
  });
});
afterEach(ranger);

it('ouverte, l’invitation part de la boîte de son mail, même si l’on en lit un autre', async () => {
  const { rerender } = render(<Ecran lu="acme" />);
  await ouvrir();
  rerender(<Ecran lu="simatis" />);
  cliquer('Envoyer l’invitation');
  await fermee();
  expect(ecrites().some((a) => a.endsWith('/prevenir'))).toBe(true);
  expect(ailleurs()).toEqual([]);
});

it('dit pour qui l’on invite quand il y a plusieurs boîtes', async () => {
  const { rerender } = render(<Ecran lu="acme" />);
  await ouvrir();
  expect(screen.getByText(/Vous invitez pour/).textContent).toContain('Acme');
  cliquer('Fermer');
  await fermee();
  rerender(<Ecran lu="simatis" />);
  await ouvrir();
  expect(screen.queryByText(/Vous invitez pour/)).toBeNull();
});

it('annulée depuis un mail d’une autre boîte, elle revient et repart de la sienne', async () => {
  const { rerender } = render(<Ecran lu="acme" />);
  await ouvrir();
  cliquer('Envoyer l’invitation');
  await fermee();
  rerender(<Ecran lu="simatis" />);
  cliquer('Annuler');
  await screen.findByRole('dialog');
  await laisser(5);
  cliquer('Envoyer l’invitation');
  await fermee();
  expect(ecrites().filter((a) => a.endsWith('/prevenir'))).toHaveLength(2);
  expect(ailleurs()).toEqual([]);
});

it('fermée sans partir, elle se reprend dans la sienne', async () => {
  const { rerender } = render(<Ecran lu="acme" />);
  await ouvrir();
  cliquer('Fermer');
  await fermee();
  rerender(<Ecran lu="simatis" />);
  cliquer('La reprendre');
  await screen.findByRole('dialog');
  await laisser(5);
  cliquer('Envoyer l’invitation');
  await fermee();
  expect(ailleurs()).toEqual([]);
});

it('la suivante part de la boîte du mail qu’on lit alors', async () => {
  const { rerender } = render(<Ecran lu="acme" />);
  await ouvrir();
  cliquer('Envoyer l’invitation');
  await fermee();
  rerender(<Ecran lu="simatis" />);
  adresses = [];
  await ouvrir();
  expect(adresses.some((a) => a.includes('/i/simatis/agenda/depart'))).toBe(true);
  expect(adresses.filter((a) => a.includes('/i/acme/agenda/depart'))).toEqual([]);
});
