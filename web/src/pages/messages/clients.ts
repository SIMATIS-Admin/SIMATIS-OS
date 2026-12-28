import { createContext, useEffect, useState } from 'react';
import { fetchInbox } from '../../api.js';
import type { LibelleMail } from '../../messages.js';
import { dernierSegment } from './Colonne.js';
import { clients, type Client, type VueInbox } from './inbox/regles.js';
import { teinteLibelle } from './textes.js';

// Un client a un libellé dans les Mails, et une vue dans l'Inbox : celle d'une entreprise, ou celle
// d'un mandat, que rien ne relie au libellé sinon son nom.
export type Mandat = { slug: string; nom: string };

const simple = (nom: string) =>
  nom
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase();

export const nomDuClient = (l: LibelleMail) => l.entreprise?.nom ?? dernierSegment(l.nom);
export function vuesDuLibelle(l: LibelleMail, mandats: Mandat[]): VueInbox[] {
  const nom = simple(nomDuClient(l));
  return [
    ...mandats.filter((m) => simple(m.nom) === nom).map((m): VueInbox => `i:${m.slug}`),
    ...(l.entreprise ? [`e:${l.entreprise.id}` as const] : []),
  ];
}
export const libelleDuClient = (vue: VueInbox, libelles: LibelleMail[], mandats: Mandat[]) =>
  libelles.find((l) => vuesDuLibelle(l, mandats).includes(vue));

// Une couleur, un client : celle que le pilote a choisie pour son libellé, partout où on le voit.
export const CouleurClient = createContext<(client: VueInbox) => string | null>(() => null);
export const couleurDuClient =
  (libelles: LibelleMail[], mandats: Mandat[]) =>
  (client: VueInbox): string | null => {
    const fond = libelleDuClient(client, libelles, mandats)?.fond;
    return fond ? teinteLibelle(fond) : null;
  };

// Les clients de l'Inbox, lus depuis les Mails seulement quand l'un d'eux y est ouvert.
export function useClients(slug: string, actif: boolean, tour: number): Client[] {
  const [lus, setLus] = useState<Client[]>([]);
  useEffect(() => {
    if (!actif) return;
    let actuel = true;
    fetchInbox(slug, 'ouvertes').then(
      (l) => actuel && setLus(clients(l, slug)),
      // Sans réponse, l'écran se passe de ce compte.
      () => undefined,
    );
    return () => {
      actuel = false;
    };
  }, [slug, actif, tour]);
  return lus;
}
