import { useCallback, useEffect, useRef, useState } from 'react';
import type { CandidatCockpit, SelectionCockpit } from '../../api.js';
import { enPartance, useDeparts } from '../../departs.js';
import { jourParis } from '../taches/creneaux.js';
import { raisonDe } from './outils.js';

const RELECTURE = 5 * 60_000;
// Claude prépare des relances que le pilote vient de demander : il les attend devant l'écran.
const RELECTURE_PREPARATION = 60_000;
const DUREE_MESSAGE = 8_000;
// Un geste qui touche plusieurs tâches : le temps de lire, et de se raviser.
const DUREE_MESSAGE_LOT = 20_000;

export type Message = { texte: string; annuler?: () => Promise<unknown>; lot?: boolean };
type Options = {
  genre?: 'fait' | 'autre';
  dire?: (reponse: unknown) => Message;
};
export type Agir = (
  cle: string,
  action: () => Promise<unknown>,
  options?: Options,
) => Promise<boolean>;

// Le jour affiché et ce qu'on y écrit. L'écran relit le serveur après chaque geste, réussi ou non :
// il ne montre jamais un état supposé. `lire` ne change pas d'un rendu à l'autre.
export function useJour<T extends { selection: Pick<SelectionCockpit, 'relances'> }>(
  slug: string,
  lire: (slug: string, jour: string) => Promise<T>,
  onDisparu: () => void,
) {
  const [maintenant, setMaintenant] = useState(() => Date.now());
  // Le jour du cockpit est celui de Paris. Il suit l'horloge : un onglet resté ouvert la nuit
  // affiche le bon jour au matin.
  const jour = jourParis(new Date(maintenant).toISOString());
  // Le jour lu reste avec ses données : passé minuit, celles de la veille ne valent plus.
  const [lu, setLu] = useState<{ jour: string; donnees: T; le: number } | null>(null);
  const donnees = lu?.jour === jour ? lu.donnees : null;
  const [erreur, setErreur] = useState<string | null>(null);
  const [erreurAction, setErreurAction] = useState<string | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [messageTenu, setMessageTenu] = useState(false);
  const [attente, setAttente] = useState<Record<string, 'fait' | 'autre'>>({});
  // Les écritures partent l'une après l'autre. Elles n'attendent jamais une lecture : celle-ci est
  // numérotée, et ignorée si une autre lecture ou une écriture a commencé depuis.
  const file = useRef<Promise<unknown>>(Promise.resolve());
  const lecture = useRef(0);
  const occupees = useRef(new Set<string>());

  const enFile = useCallback(<T>(appel: () => Promise<T>): Promise<T> => {
    const suite = file.current.then(appel);
    file.current = suite.catch(() => undefined);
    return suite;
  }, []);
  const relire = useCallback(async () => {
    const numero = ++lecture.current;
    const le = Date.now();
    try {
      const recu = await lire(slug, jour);
      if (numero !== lecture.current) return;
      setLu({ jour, donnees: recu, le });
      setErreur(null);
    } catch (e) {
      if (numero !== lecture.current) return;
      setErreur(raisonDe(e));
      throw e;
    }
  }, [slug, jour, lire]);
  const charger = useCallback(() => {
    setErreur(null);
    relire().catch(() => undefined);
  }, [relire]);
  useEffect(charger, [charger]);

  useEffect(() => {
    const minute = setInterval(() => setMaintenant(Date.now()), 30_000);
    // Une tâche faite ailleurs ou un rendez-vous ajouté : relus au retour sur l'onglet, et de temps
    // en temps. Un échec garde l'écran et se signale, la relecture suivante le rattrape.
    const rafraichir = () => {
      if (document.visibilityState !== 'visible') return;
      setMaintenant(Date.now());
      relire().catch(() => undefined);
    };
    const relecture = setInterval(rafraichir, RELECTURE);
    document.addEventListener('visibilitychange', rafraichir);
    return () => {
      clearInterval(minute);
      clearInterval(relecture);
      document.removeEventListener('visibilitychange', rafraichir);
    };
  }, [relire]);

  const enPreparation = Object.values(donnees?.selection.relances ?? {}).some((r) => r.preparation);
  useEffect(() => {
    if (!enPreparation) return;
    const id = setInterval(() => relire().catch(() => undefined), RELECTURE_PREPARATION);
    return () => clearInterval(id);
  }, [enPreparation, relire]);

  // Un mail qui part n'est plus à faire ; une fois parti, le serveur le sait aussi.
  const departs = useDeparts();
  const partis = departs.filter((x) => x.etat === 'parti').length;
  useEffect(() => {
    if (partis > 0) relire().catch(() => undefined);
  }, [partis]);
  const partent = enPartance(departs, lu?.le ?? 0);
  const enPlace = (c: CandidatCockpit) => !partent.has(`${c.espace}:${c.sourceId}`);

  useEffect(() => {
    if (!message || messageTenu) return;
    const id = setTimeout(() => setMessage(null), message.lot ? DUREE_MESSAGE_LOT : DUREE_MESSAGE);
    return () => clearTimeout(id);
  }, [message, messageTenu]);

  // Une action sur une carte (ou sur `cle`) : un double clic n'en lance qu'une.
  const agir: Agir = async (cle, action, { genre = 'autre', dire } = {}) => {
    if (occupees.current.has(cle)) return false;
    occupees.current.add(cle);
    setAttente((a) => ({ ...a, [cle]: genre }));
    setErreurAction(null);
    setMessage(null);
    lecture.current += 1;
    const origine = document.activeElement;
    let reussi = false;
    try {
      const reponse = await enFile(action);
      reussi = true;
      if (dire) setMessage(dire(reponse));
    } catch (e) {
      setErreurAction(raisonDe(e));
    }
    await relire().catch(() =>
      setErreurAction((e) => e ?? "C'est enregistré, mais l'écran n'a pas pu se recharger."),
    );
    occupees.current.delete(cle);
    setAttente((a) => Object.fromEntries(Object.entries(a).filter(([k]) => k !== cle)));
    // La ligne a quitté la liste : le clavier repart de son titre, pas du haut de la page.
    setTimeout(() => {
      if (origine && !origine.isConnected) onDisparu();
    }, 0);
    return reussi;
  };

  return {
    maintenant,
    jour,
    donnees,
    enPlace,
    erreur,
    erreurAction,
    message,
    setMessageTenu,
    attente,
    charger,
    relire,
    agir,
  };
}
