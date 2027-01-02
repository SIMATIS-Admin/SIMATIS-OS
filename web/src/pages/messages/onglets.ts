import type { VueMails } from '../../messages.js';

export type OngletMessages = 'mails' | 'inbox';

const CLE = 'simatis.messages.onglet';
export const estOnglet = (v: string | null | undefined): v is OngletMessages =>
  v === 'mails' || v === 'inbox';

export const adresseOnglet = (slug: string, onglet: OngletMessages) =>
  `#/${slug}/messages/onglet/${onglet}`;

// Dernier onglet ouvert sur ce poste.
export function dernierOnglet(): OngletMessages {
  try {
    const garde = localStorage.getItem(CLE);
    return estOnglet(garde) ? garde : 'inbox';
  } catch {
    return 'inbox';
  }
}

export function retenirOnglet(onglet: OngletMessages): void {
  try {
    localStorage.setItem(CLE, onglet);
  } catch {
    // Fenêtre privée : le choix vaut pour cette visite seulement.
  }
}

// Un dossier, un libellé ou une recherche dans l'onglet Mails, dans une seule boîte ou dans toutes.
export function adresseMails(
  slug: string,
  o: { vue?: string; q?: string; boite?: string | undefined } = {},
): string {
  const params = new URLSearchParams();
  if (o.vue && o.vue !== 'boite') params.set('vue', o.vue);
  if (o.q) params.set('q', o.q);
  if (o.boite) params.set('boite', o.boite);
  const suite = params.toString();
  return adresseOnglet(slug, 'mails') + (suite && `?${suite}`);
}
// Une conversation ouverte. `boite` : l'espace dont la boîte l'a reçue, s'il n'est pas celui affiché.
export const adresseMail = (slug: string, id: string, boite = slug) =>
  `#/${slug}/messages/mail/${id}${boite === slug ? '' : `?boite=${boite}`}`;

const VUES = ['boite', 'suivis', 'attente', 'envoyes', 'brouillons', 'tous', 'spam', 'corbeille'];
// Une adresse abîmée ouvre la boîte de réception plutôt qu'une erreur.
export const lireVue = (v: string | null | undefined): VueMails =>
  v && (VUES.includes(v) || /^l:[\w-]+$/.test(v)) ? (v as VueMails) : 'boite';

export const lireBoite = (v: string | null | undefined): string | undefined =>
  v && /^[\w-]+$/.test(v) ? v : undefined;

// Une vue de l'Inbox, et une entrée ouverte ou à ajouter.
export const adresseInbox = (slug: string, vue: string = 'decider') =>
  adresseOnglet(slug, 'inbox') + (vue === 'decider' ? '' : `?vue=${encodeURIComponent(vue)}`);
export const adresseEntree = (slug: string, id: string) => `#/${slug}/messages/entree/${id}`;
export const NOUVELLE = 'nouvelle';
