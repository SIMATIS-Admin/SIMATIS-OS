// Les mails qui attendent leur départ. Le compte vit ici, hors des écrans : il continue quand le
// pilote change de page. Fermer l'onglet n'envoie rien, la relance reste à faire.
import { useSyncExternalStore } from 'react';
import {
  cloreRelance,
  decalerRelance,
  envoyerRelance,
  rangerBrouillon,
  type Issue,
  type Relance,
} from './envoiRelance.js';
import type { Saisie } from './pages/AideRelanceVolet.js';

export const DELAI = 30_000;
// Au réveil d'un Mac endormi, un mail si en retard sur son heure mérite d'être relu.
const RETARD_MAX = 5 * 60_000;

export type Depart = {
  id: string;
  nom: string;
  relance: Relance;
  // Page où il a été écrit, pour y rouvrir la feuille.
  adresse: string;
  // Ce que l'écran avait à faire une fois le mail parti, même s'il est fermé depuis.
  apres?: () => void;
  partLe: number;
  etat: 'attente' | 'envoi' | 'endormi' | Issue['etat'];
  motif?: string;
  // Tâches faites dans l'OS seulement, HubSpot n'a pas été modifié.
  simulation?: boolean;
  // Fin de l'envoi.
  finiLe?: number;
};

let liste: Depart[] = [];
// La feuille à rouvrir, et pourquoi elle revient.
let rouverte: { depart: Depart; avis: string } | null = null;
const minuteurs = new Map<string, ReturnType<typeof setTimeout>>();
const abonnes = new Set<() => void>();

const prevenir = (e: BeforeUnloadEvent) => e.preventDefault();
const poser = (suivante: Depart[]) => {
  liste = suivante;
  // Fermer là perdrait un envoi, ou la seule trace d'un mail parti sans sa suite.
  const aGarder = liste.some((d) =>
    ['attente', 'envoi', 'sans_suite', 'incertain'].includes(d.etat),
  );
  window[aGarder ? 'addEventListener' : 'removeEventListener']('beforeunload', prevenir);
  for (const f of abonnes) f();
};
const changer = (id: string, modif: Partial<Depart>) =>
  poser(liste.map((d) => (d.id === id ? { ...d, ...modif } : d)));
const trouver = (id: string) => liste.find((d) => d.id === id);

export const departs = () => liste;

// Une tâche, dans son espace. Une relance se reconnaît à ses tâches : la personne peut en recevoir
// une de plus pendant qu'un mail est en route.
export const cles = ({ espace, tacheIds }: Pick<Relance, 'espace' | 'tacheIds'>) =>
  tacheIds.map((id) => `${espace}:${id}`);
export const concerne = (d: Pick<Depart, 'relance'>, taches: string[]) =>
  cles(d.relance).some((c) => taches.includes(c));

// Textes modifiés et pas encore partis : ils attendent leur personne, d'une feuille et d'un écran à
// l'autre, tant que l'OS reste ouvert.
const saisies = new Map<string, Saisie>();
export const saisieGardee = (taches: string[]) =>
  taches.map((c) => saisies.get(c)).find((x) => x !== undefined);
export const garderSaisie = (taches: string[], saisie: Saisie | null) => {
  for (const c of taches)
    if (saisie) saisies.set(c, saisie);
    else saisies.delete(c);
};

async function partir(id: string) {
  minuteurs.delete(id);
  const d = trouver(id);
  if (d?.etat !== 'attente') return;
  if (Date.now() - d.partLe > RETARD_MAX) return changer(id, { etat: 'endormi' });
  changer(id, { etat: 'envoi' });
  const issue = await envoyerRelance(d.relance);
  if (issue.etat === 'parti' || issue.etat === 'sans_suite') d.apres?.();
  changer(id, { ...issue, finiLe: Date.now() });
}

export function programmer(d: Pick<Depart, 'id' | 'nom' | 'relance' | 'adresse' | 'apres'>): void {
  const memes = liste.filter((x) => x.id === d.id || concerne(x, cles(d.relance)));
  // En route ou déjà parti : le même mail ne part jamais deux fois.
  if (memes.some((x) => ['attente', 'envoi', 'parti', 'sans_suite'].includes(x.etat))) return;
  poser([
    ...liste.filter((x) => !memes.includes(x)),
    { ...d, partLe: Date.now() + DELAI, etat: 'attente' },
  ]);
  minuteurs.set(
    d.id,
    setTimeout(() => void partir(d.id), DELAI),
  );
}

// Une liste relue depuis sait ce qui est parti : une tâche qui y revient peut s'écrire de nouveau.
export const oublierPartis = (luLe: number) =>
  poser(liste.filter((d) => d.etat !== 'parti' || (d.finiLe ?? 0) >= luLe));

export const retirer = (id: string) => poser(liste.filter((d) => d.id !== id));

// La relance vient d'être réglée à la main : ce qui n'est pas déjà parti ne partira plus.
export const abandonner = (taches: string[]) =>
  poser(
    liste.filter((d) => !concerne(d, taches) || ['envoi', 'parti', 'sans_suite'].includes(d.etat)),
  );

// Faux dès que l'envoi a commencé.
export function annuler(id: string): boolean {
  if (trouver(id)?.etat !== 'attente') return false;
  clearTimeout(minuteurs.get(id));
  minuteurs.delete(id);
  retirer(id);
  return true;
}

// Rend la feuille au pilote, avec son texte. Sans effet si le mail part ou est parti.
export function rouvrir(id: string, avis = ''): void {
  const d = trouver(id);
  if (!d || d.etat === 'envoi' || d.etat === 'parti' || d.etat === 'sans_suite') return;
  rouverte = { depart: d, avis };
  // Un refus garde sa ligne tant que la feuille n'est pas retrouvée.
  if (!annuler(id)) poser([...liste]);
  location.hash = d.adresse;
}
export const feuilleRouverte = () => rouverte;
export const reprendreFeuille = () => {
  const id = rouverte?.depart.id;
  rouverte = null;
  // Un envoi incertain garde sa ligne et son avertissement jusqu'à ce que le pilote ait tranché.
  if (id && trouver(id)?.etat !== 'incertain') retirer(id);
};

// Tâches dont le mail part, ou vient de partir : les listes ne les montrent plus. Une liste lue
// après la fin de l'envoi, elle, le sait déjà.
export const enPartance = (tous: Depart[], luLe: number) =>
  new Set(
    tous
      .filter(
        (d) =>
          d.etat === 'attente' ||
          d.etat === 'envoi' ||
          d.etat === 'sans_suite' ||
          (d.etat === 'parti' && (d.finiLe ?? 0) >= luLe),
      )
      .flatMap((d) => cles(d.relance)),
  );

// Le mail est parti, pas ce qui devait suivre : seule la suite se rejoue.
async function finir(id: string, suite: (r: Relance) => Promise<{ simulation: boolean } | void>) {
  const d = trouver(id);
  if (d?.etat !== 'sans_suite' && d?.etat !== 'incertain') return;
  changer(id, { etat: 'envoi' });
  try {
    const recu = await suite(d.relance);
    changer(id, { etat: 'parti', finiLe: Date.now(), ...recu });
  } catch (e) {
    changer(id, { etat: 'sans_suite', motif: e instanceof Error ? e.message : String(e) });
  }
}
export const reessayer = (id: string) => finir(id, (r) => cloreRelance(r, { mailParti: true }));
// Sans nouvelles de l'envoi, c'est au pilote de dire qu'il est bien parti.
export const confirmer = (id: string) => {
  const d = trouver(id);
  if (d?.etat === 'incertain') d.apres?.();
  return finir(id, async (r) => {
    await rangerBrouillon(r);
    return cloreRelance(r, { mailParti: true });
  });
};
export const decaler = (id: string) => finir(id, decalerRelance);

// Pour les tests : les départs vivent le temps de la page.
export function oublierTout() {
  for (const m of minuteurs.values()) clearTimeout(m);
  minuteurs.clear();
  rouverte = null;
  saisies.clear();
  poser([]);
}

const abonner = (f: () => void) => {
  abonnes.add(f);
  return () => abonnes.delete(f);
};
export const useDeparts = () => useSyncExternalStore(abonner, departs);
